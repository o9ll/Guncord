/*
 * Guncord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./checkNodeVersion.js";

import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from "fs";
import { join } from "path";
import { createInterface } from "readline";

function compareAppVersionsDesc(a, b) {
    const pa = a.replace(/^app-/, "").split(".").map(n => parseInt(n, 10) || 0);
    const pb = b.replace(/^app-/, "").split(".").map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const diff = (pb[i] || 0) - (pa[i] || 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

const CHANNELS = [
    { id: "stable", key: "Discord", label: "Discord Stable" },
    { id: "ptb", key: "DiscordPTB", label: "Discord PTB" },
    { id: "canary", key: "DiscordCanary", label: "Discord Canary" },
    { id: "dev", key: "DiscordDevelopment", label: "Discord Development" }
];

function classifyChannelFromPath(p) {
    const lower = p.toLowerCase();
    if (lower.includes("canary")) return "canary";
    if (lower.includes("ptb")) return "ptb";
    if (lower.includes("development")) return "dev";
    return "stable";
}

function isPatchedResourcesDir(p) {
    if (!existsSync(p)) return false;
    return existsSync(join(p, "app")) || existsSync(join(p, "_app.asar")) || existsSync(join(p, "discord_app.asar"));
}

// ── Locate Discord installations ─────────────────────────────────────────────
function detectPatchedBranches() {
    const platform = process.platform;
    const branchMap = new Map(CHANNELS.map(ch => [ch.id, { ...ch, resourcesDirs: [], latestVersion: null }]));

    if (platform === "win32") {
        const localAppData = process.env.LOCALAPPDATA || "";
        for (const ch of CHANNELS) {
            const base = join(localAppData, ch.key);
            if (!existsSync(base)) continue;
            try {
                const versions = readdirSync(base)
                    .filter(d => /^app-\d+\.\d+\.\d+$/.test(d))
                    .sort(compareAppVersionsDesc);
                const validDirs = [];
                for (const ver of versions) {
                    const res = join(base, ver, "resources");
                    if (isPatchedResourcesDir(res)) validDirs.push({ ver, res });
                }
                if (validDirs.length > 0) {
                    const entry = branchMap.get(ch.id);
                    entry.latestVersion = validDirs[0].ver.replace(/^app-/, "");
                    entry.resourcesDirs = validDirs.map(v => v.res);
                }
            } catch {}
        }
    } else if (platform === "darwin") {
        const home = process.env.HOME || "";
        const appBases = ["/Applications", join(home, "Applications")];
        const macApps = [
            { id: "stable", name: "Discord.app" },
            { id: "ptb", name: "Discord PTB.app" },
            { id: "canary", name: "Discord Canary.app" },
            { id: "dev", name: "Discord Development.app" }
        ];
        for (const base of appBases) {
            for (const app of macApps) {
                const res = join(base, app.name, "Contents", "Resources");
                if (isPatchedResourcesDir(res)) {
                    branchMap.get(app.id).resourcesDirs.push(res);
                }
            }
        }
    } else {
        const home = process.env.HOME || "";
        const candidates = [];
        const channels = ["discord", "discord-ptb", "discord-canary", "discord-development", "Discord", "DiscordPTB", "DiscordCanary", "DiscordDevelopment"];
        for (const prefix of ["/usr/share", "/usr/lib", "/usr/lib64", "/opt"]) {
            for (const ch of channels) candidates.push(join(prefix, ch, "resources"));
        }
        for (const ch of channels) {
            candidates.push(join(home, ".local/share", ch, "resources"));
            candidates.push(join(home, ".local/bin", ch, "resources"));
        }
        const flatpakAppIds = [
            "com.discordapp.Discord",
            "com.discordapp.DiscordCanary",
            "com.discordapp.DiscordPTB",
            "com.discordapp.DiscordDevelopment"
        ];
        for (const appId of flatpakAppIds) {
            const discordFolder = appId.replace("com.discordapp.", "").toLowerCase();
            candidates.push(join(home, ".local/share/flatpak/app", appId, "current/active/files", discordFolder, "resources"));
            candidates.push(join("/var/lib/flatpak/app", appId, "current/active/files", discordFolder, "resources"));
            candidates.push(join(home, ".var/app", appId, "data", discordFolder, "resources"));
        }
        for (const ch of ["discord", "discord-canary", "discord-ptb"]) {
            candidates.push(join("/snap", ch, "current/usr/share", ch, "resources"));
        }
        for (const base of ["/opt/discord", "/opt/Discord", join(home, ".local/share/discord"), join(home, ".dvm")]) {
            if (existsSync(base)) {
                try {
                    for (const entry of readdirSync(base)) {
                        if (entry.startsWith("app-")) candidates.push(join(base, entry, "resources"));
                    }
                } catch {}
            }
        }
        for (const res of [...new Set(candidates)]) {
            if (isPatchedResourcesDir(res)) {
                const id = classifyChannelFromPath(res);
                branchMap.get(id).resourcesDirs.push(res);
            }
        }
    }

    return Array.from(branchMap.values());
}

// ── Uninject ─────────────────────────────────────────────────────────────────
function uninject(resourcesDir) {
    const appDirPath = join(resourcesDir, "app");
    const backupPath = join(resourcesDir, "_app.asar");
    const discordAppPath = join(resourcesDir, "discord_app.asar");
    const appAsarPath = join(resourcesDir, "app.asar");

    // 1. Remove app/ folder
    if (existsSync(appDirPath)) {
        try {
            rmSync(appDirPath, { recursive: true, force: true });
            console.log(`[Guncord] Removed app/ directory in: ${resourcesDir}`);
        } catch (e) {
            console.warn(`[Guncord] Failed to remove app/: ${e.message}`);
        }
    }

    // 2. Restore original _app.asar (or discord_app.asar) -> app.asar
    const validBackup = (existsSync(backupPath) && statSync(backupPath).size > 1000000)
        ? backupPath
        : (existsSync(discordAppPath) && statSync(discordAppPath).size > 1000000)
            ? discordAppPath
            : null;

    if (validBackup) {
        try {
            if (existsSync(appAsarPath)) {
                rmSync(appAsarPath, { recursive: true, force: true });
            }
            console.log("[Guncord] Restoring original _app.asar -> app.asar...");
            copyFileSync(validBackup, appAsarPath);
            try { if (existsSync(backupPath)) rmSync(backupPath, { force: true }); } catch {}
            try { if (existsSync(discordAppPath)) rmSync(discordAppPath, { force: true }); } catch {}
        } catch (e) {
            console.warn(`[Guncord] Failed to restore app.asar: ${e.message}`);
            return false;
        }
    } else if (existsSync(backupPath)) {
        try {
            if (existsSync(appAsarPath)) {
                rmSync(appAsarPath, { recursive: true, force: true });
            }
            console.log("[Guncord] Restoring _app.asar -> app.asar...");
            renameSync(backupPath, appAsarPath);
        } catch (e) {
            console.warn(`[Guncord] Failed to restore app.asar: ${e.message}`);
            return false;
        }
    }

    console.log(`\x1b[32m[Guncord] Successfully uninjected from: ${resourcesDir}\x1b[0m`);
    return true;
}

// ── Interactive CLI selector ─────────────────────────────────────────────────
function askQuestion(query) {
    const rl = createInterface({
        input: process.stdin,
        output: process.stdout
    });
    return new Promise(resolve => {
        rl.question(query, answer => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

async function selectBranchesToUninject(branches) {
    const patchedBranches = branches.filter(b => b.resourcesDirs.length > 0);
    if (patchedBranches.length === 0) {
        console.log("\x1b[33m[Guncord] No active Guncord injection found to uninject.\x1b[0m");
        process.exit(0);
    }

    const args = process.argv.slice(2).map(a => a.toLowerCase());
    if (args.includes("--all") || args.includes("-a")) {
        return patchedBranches;
    }

    const explicitSelections = [];
    for (const b of patchedBranches) {
        if (args.includes(`--${b.id}`) || args.includes(b.id) || args.includes(b.key.toLowerCase())) {
            explicitSelections.push(b);
        }
    }
    if (explicitSelections.length > 0) {
        return explicitSelections;
    }

    if (!process.stdin.isTTY) {
        return patchedBranches;
    }

    console.log("\n\x1b[36m========================================================\x1b[0m");
    console.log("\x1b[1m\x1b[36m          GUNCORD — UNINJECT DISCORD CLIENT           \x1b[0m");
    console.log("\x1b[36m========================================================\x1b[0m\n");

    branches.forEach((b, idx) => {
        const num = idx + 1;
        if (b.resourcesDirs.length > 0) {
            const verInfo = b.latestVersion ? ` (v${b.latestVersion})` : "";
            const pathInfo = b.resourcesDirs[0];
            console.log(`  \x1b[32m[${num}]\x1b[0m \x1b[1m${b.label}\x1b[0m${verInfo} — \x1b[32mInjected\x1b[0m`);
            console.log(`      \x1b[90m${pathInfo}\x1b[0m`);
        } else {
            console.log(`  \x1b[90m[${num}] ${b.label} — Not injected / Not installed\x1b[0m`);
        }
    });

    console.log(`\n  \x1b[36m[A]\x1b[0m \x1b[1mAll injected Discord clients (${patchedBranches.length})\x1b[0m`);
    console.log(`  \x1b[31m[Q]\x1b[0m Cancel\n`);

    while (true) {
        const answer = (await askQuestion("\x1b[33mSelect which Discord client to uninject (e.g. 1, 2, A) [default: A]: \x1b[0m")).toLowerCase();

        if (answer === "q" || answer === "quit" || answer === "exit") {
            console.log("\x1b[33m[Guncord] Uninjection cancelled.\x1b[0m");
            process.exit(0);
        }

        if (answer === "" || answer === "a" || answer === "all") {
            return patchedBranches;
        }

        const tokens = answer.split(/[\s,]+/).filter(Boolean);
        const chosen = [];
        let invalid = false;

        for (const token of tokens) {
            const num = parseInt(token, 10);
            if (!isNaN(num) && num >= 1 && num <= branches.length) {
                const candidate = branches[num - 1];
                if (candidate.resourcesDirs.length === 0) {
                    console.log(`\x1b[31m[Guncord] ${candidate.label} is not currently injected.\x1b[0m`);
                    invalid = true;
                    break;
                }
                if (!chosen.includes(candidate)) chosen.push(candidate);
            } else {
                const byName = branches.find(b => b.id === token || b.key.toLowerCase() === token || b.label.toLowerCase() === token);
                if (byName) {
                    if (byName.resourcesDirs.length === 0) {
                        console.log(`\x1b[31m[Guncord] ${byName.label} is not currently injected.\x1b[0m`);
                        invalid = true;
                        break;
                    }
                    if (!chosen.includes(byName)) chosen.push(byName);
                } else {
                    console.log(`\x1b[31m[Guncord] Invalid choice: "${token}". Enter a number between 1 and ${branches.length}, or A for all.\x1b[0m`);
                    invalid = true;
                    break;
                }
            }
        }

        if (!invalid && chosen.length > 0) {
            return chosen;
        }
    }
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    const branches = detectPatchedBranches();
    const selectedBranches = await selectBranchesToUninject(branches);

    const targets = [];
    for (const b of selectedBranches) {
        for (const res of b.resourcesDirs) {
            targets.push({ branch: b, res });
        }
    }

    let uninjectCount = 0;
    for (const { branch, res } of targets) {
        console.log(`\n[Guncord] Uninjecting [${branch.label}]: ${res}`);
        if (uninject(res)) uninjectCount++;
    }

    console.log(`\n\x1b[32m[Guncord] ${uninjectCount}/${targets.length} installation(s) uninjected successfully.\x1b[0m`);
    console.log("\x1b[36m[Guncord] Restart Discord to apply changes.\x1b[0m");
}

main().catch(err => {
    console.error("\x1b[31m[Guncord] Uninjection failed:\x1b[0m", err);
    process.exit(1);
});

