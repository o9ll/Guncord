/*
 * Guncord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "fs";
import { dirname, join } from "path";

const localAppData = process.env.LOCALAPPDATA || "";

export function recoverOriginalAsar(resourcesDir) {
    const discordAppPath = join(resourcesDir, "discord_app.asar");
    const backupPath = join(resourcesDir, "_app.asar");
    const appAsarPath = join(resourcesDir, "app.asar");

    // 1. If app.asar is currently the original unpatched Discord archive (> 1 MB),
    // always back it up to discord_app.asar and _app.asar first!
    if (existsSync(appAsarPath)) {
        try {
            const stat = statSync(appAsarPath);
            if (!stat.isDirectory() && stat.size > 1000000) {
                copyFileSync(appAsarPath, discordAppPath);
                copyFileSync(appAsarPath, backupPath);
                return true;
            }
        } catch {}
    }

    // 2. If discord_app.asar exists and is valid (> 1 MB), ensure _app.asar is synced
    if (existsSync(discordAppPath)) {
        try {
            const stat = statSync(discordAppPath);
            if (!stat.isDirectory() && stat.size > 1000000) {
                try { copyFileSync(discordAppPath, backupPath); } catch {}
                return true;
            }
        } catch {}
    }

    // 3. If _app.asar exists and is valid (> 1 MB), ensure discord_app.asar is synced
    if (existsSync(backupPath)) {
        try {
            const stat = statSync(backupPath);
            if (!stat.isDirectory() && stat.size > 1000000) {
                try { copyFileSync(backupPath, discordAppPath); } catch {}
                return true;
            }
        } catch {}
    }

    // 4. Fallback: extract from Squirrel packages/*.nupkg for this channel
    // resourcesDir is typically <LOCALAPPDATA>/<DiscordChannel>/app-X.Y.Z/resources
    const channelRoot = dirname(dirname(resourcesDir));
    const candidatePackageDirs = [
        join(channelRoot, "packages"),
        join(localAppData, "Discord", "packages"),
        join(localAppData, "DiscordPTB", "packages"),
        join(localAppData, "DiscordCanary", "packages"),
        join(localAppData, "DiscordDevelopment", "packages")
    ];

    for (const packagesDir of [...new Set(candidatePackageDirs)]) {
        if (!existsSync(packagesDir)) continue;
        const pkgs = readdirSync(packagesDir).filter(f => f.endsWith(".nupkg")).sort().reverse();
        for (const pkg of pkgs) {
            const pkgPath = join(packagesDir, pkg);
            const tempExtractDir = join(localAppData, "Temp", "discord_nupkg_extract");
            try {
                if (existsSync(tempExtractDir)) rmSync(tempExtractDir, { recursive: true, force: true });
                mkdirSync(tempExtractDir, { recursive: true });

                const normalizedPkg = pkgPath.replace(/\\/g, "/");
                const normalizedTemp = tempExtractDir.replace(/\\/g, "/");
                execSync(`tar -xf "${normalizedPkg}" -C "${normalizedTemp}" lib/net45/resources/app.asar`);

                const extracted = join(tempExtractDir, "lib", "net45", "resources", "app.asar");
                if (existsSync(extracted) && statSync(extracted).size > 1000000) {
                    copyFileSync(extracted, discordAppPath);
                    copyFileSync(extracted, backupPath);
                    rmSync(tempExtractDir, { recursive: true, force: true });
                    console.log(`[Guncord] Successfully extracted discord_app.asar from ${pkg} (Size: ${statSync(discordAppPath).size} bytes)`);
                    return true;
                }
            } catch (err) {
                console.warn("[Guncord] Failed to extract nupkg:", err.message);
            }
        }
    }

    return false;
}

