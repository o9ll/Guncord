/*
 * Guncord, a Discord client mod
 * Copyright (c) 2026 o9
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { definePluginSettings } from "@api/Settings";
import { openPluginModal } from "@components/settings/tabs/plugins/PluginModal";
import { showApiKeyWarning } from "@utils/apiKeyWarning";
import definePlugin, { OptionType } from "@utils/types";
import { React } from "@webpack/common";
import plugins from "~plugins";

import { t } from "../autoTranslateGuncord";
import { getGroqKey, groqChat, registerSettingsFallback, setGroqKey } from "../guncordAI/groqManager";

// ── In-Memory Fast Cache ────────────────────────────────────────────────────────

const correctionCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 120;

function getCachedCorrection(key: string): string | undefined {
    return correctionCache.get(key);
}

function setCachedCorrection(key: string, value: string): void {
    if (correctionCache.size >= MAX_CACHE_ENTRIES) {
        const first = correctionCache.keys().next().value;
        if (first) correctionCache.delete(first);
    }
    correctionCache.set(key, value);
}

// ── Settings ───────────────────────────────────────────────────────────────────

export const settings = definePluginSettings({
    isActive: {
        type: OptionType.BOOLEAN,
        description: "Enable automatic correction",
        default: false,
    },
    language: {
        type: OptionType.SELECT,
        description: "Correction language",
        options: [
            { label: "Auto-detect language", value: "auto", default: true },
            { label: "French", value: "fr" },
            { label: "English", value: "en" },
            { label: "Spanish", value: "es" },
            { label: "German", value: "de" },
            { label: "Italian", value: "it" },
            { label: "Portuguese", value: "pt" },
            { label: "Russian", value: "ru" },
        ],
        default: "auto",
    },
    aggressiveness: {
        type: OptionType.SELECT,
        description: "Correction level",
        options: [
            { label: "Soft — obvious mistakes only", value: "low", default: true },
            { label: "Normal — mistakes & style", value: "medium" },
            { label: "Aggressive — full rewrite & polish", value: "high" },
        ],
        default: "low",
    },
    blacklistedWords: {
        type: OptionType.STRING,
        description: "Blacklisted words that will never be corrected (comma separated)",
        placeholder: "mdr, wsh, frr, guncord",
        default: "",
    },
    customApiKey: {
        type: OptionType.STRING,
        description: "Groq API Key (console.groq.com/keys) — shared with GuncordAI & VoiceDictation",
        placeholder: "gsk_...",
        default: "",
        onChange(val: string) {
            if (typeof val === "string" && val.trim()) {
                setGroqKey(val.trim()).catch(() => { });
            }
        },
    }
});

registerSettingsFallback(() => settings.store.customApiKey ?? "");

// ── Prompt Engineering & LLM Orchestration ────────────────────────────────────

const LANG_PROMPTS: Record<string, string> = {
    auto: "You are an ultra-fast, high-accuracy spelling, accent, plural, and grammar corrector. Automatically detect the language of the user text and correct typos, misspellings, missing accents, missing plurals ('s'/'x'), verb conjugation endings, and grammar errors in that exact language (e.g. in French: 'planet' -> 'planète', 'des faute' -> 'des fautes', 'je fait' -> 'je fais'). DO NOT translate to another language. Strict rules: 1) Preserve Discord mentions (<@id>, <#id>, <@&id>), custom emojis (<:name:id>, <a:name:id>), standard emojis, URLs, formatting, and common chat slang (e.g. mdr, lol, idk, gg, tkt, jsp, wesh, brb). 2) Do NOT replace valid words with synonyms. 3) Return ONLY the raw corrected text with zero explanation, zero preamble, and zero quotes.",
    fr: "Tu es un correcteur orthographique et grammatical français ultra-rapide et rigoureux. Corrige systématiquement : 1) L'orthographe et les accents manquants (ex: 'planet' -> 'planète', 'problem' -> 'problème', 'deja' -> 'déjà'). 2) Les pluriels manquants avec 's' ou 'x' (ex: 'des faute' -> 'des fautes', 'les planet' -> 'les planètes', 'tous les jour' -> 'tous les jours', 'mes ami' -> 'mes amis'). 3) Les accords sujet-verbe et terminaisons verbales (ex: 'je fait' -> 'je fais', 'tu peu' -> 'tu peux', 'ils mange' -> 'ils mangent', 'j'ai manger' -> 'j'ai mangé', 'il faut mangé' -> 'il faut manger'). 4) Les élisions et apostrophes (ex: 'j ai' -> 'j'ai', 'c est' -> 'c'est'). Règles strictes : 1) Conserve impérativement les mentions Discord (<@id>, <#id>), les émojis (<:nom:id>, <a:nom:id>), les liens URL, le formatage markdown, et l'argot courant (ex : mdr, ptdr, tkt, jsp, slt, cv, frr, wesh). 2) Ne remplace JAMAIS un mot correct par un synonyme. 3) Ne retourne AUCUNE explication ni guillemets : retourne uniquement le texte corrigé brut.",
    en: "You are an ultra-fast spell-checker and grammar corrector. Correct spelling, punctuation, capitalization, plurals, and grammatical mistakes in English. Strict rules: 1) Preserve Discord mentions (<@id>, <#id>), custom emojis (<:name:id>, <a:name:id>), standard emojis, URLs, code blocks, and casual gaming/internet slang (e.g. lol, idk, tbh, imo, rn, gg, brb). 2) Do NOT replace valid words with synonyms. 3) Return ONLY the raw corrected text without explanation or quotes.",
    es: "Eres un corrector ortográfico y gramatical ultra rápido. Corrige los errores ortográficos, tildes, plurales y gramaticales en español. Conserva menciones de Discord, emojis, URLs, código y jerga común. Devuelve ÚNICAMENTE el texto corregido sin explicaciones ni comillas.",
    de: "Du bist ein ultraschneller Rechtschreib- und Grammatikprüfer. Korrigiere Rechtschreib-, Plural- und Grammatikfehler auf Deutsch. Behalte Discord-Erwähnungen, Emojis, URLs und Chat-Slang bei. Gib NUR den korrigierten Text ohne Erklärungen oder Anführungszeichen zurück.",
    it: "Sei un correttore ortografico e grammaticale ultra rapido. Correggi errori di ortografia, plurali, accenti e grammatica in italiano. Mantieni menzioni Discord, emoji, URL e gergo comune. Restituisci SOLO il testo corretto senza spiegazioni o virgolette.",
    pt: "Você é um corretor ortográfico e gramatical ultra rápido. Corrija erros ortográficos, plurais, acentuação e gramaticais em português. Mantenha menções do Discord, emojis, URLs e gírias comuns. Retorne APENAS o texto corrigido sem explicações ou aspas.",
    ru: "Ты сверхбыстрый корректор орфографии и грамматики. Исправляй орфографические, пунктуационные и грамматические ошибки на русском языке. Сохраняй упоминания Discord, эмодзи, URL-адреса и сленг. Возвращай ТОЛЬКО исправленный текст без пояснений и кавычек.",
};

const AGGR_SUFFIX: Record<string, string> = {
    low: " STRICT MODE (Soft — obvious mistakes only): Fix all typos, misspellings, missing accents (e.g. 'planet' -> 'planète'), missing plural 's'/'x' (e.g. 'des faute' -> 'des fautes'), and verb conjugation/ending errors (e.g. 'je fait' -> 'je fais'). DO NOT replace valid words with synonyms (keep original vocabulary), DO NOT rephrase, and DO NOT alter the sentence structure. Punctuation rules for this mode: NEVER add hyphens (-), semicolons (;) or colons (:), NEVER capitalize the first letter of the message, and NEVER add a period (.) at the end or between sentences. Keep the user's original casing and punctuation style.",
    medium: " MODE (Normal — mistakes & style): Fix spelling, plural, accent, and grammar mistakes and slightly refine the phrasing and style for better clarity and natural flow, while staying faithful to the user's intent.",
    high: " MODE (Aggressive — full rewrite & polish): Fully rewrite, polish, and optimize the sentence structure, vocabulary, and style for maximum clarity, eloquence, and fluency.",
};

function shouldSkipCorrection(text: string): boolean {
    const trimmed = text.trim();
    if (trimmed.length < 3) return true;

    // Skip bot commands and command prefixes
    if (/^[!/.?$#%^&*~+->;]/.test(trimmed) && !trimmed.startsWith("...")) {
        return true;
    }

    // Skip messages that are pure URLs or code
    if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
    if (trimmed.startsWith("```") && trimmed.endsWith("```")) return true;

    return false;
}

// ── Soft Mode Post-Processing ──────────────────────────────────────────────────

// Segments that must never be touched (mentions, custom emojis, URLs, inline code, :shortcodes:)
const PROTECTED_RE = /<[^>\s]+>|https?:\/\/\S+|`[^`]*`|:[a-zA-Z0-9_~]+:/g;

function mapUnprotected(text: string, fn: (segment: string) => string): string {
    let out = "";
    let last = 0;
    for (const m of text.matchAll(PROTECTED_RE)) {
        const idx = m.index ?? 0;
        out += fn(text.slice(last, idx));
        out += m[0];
        last = idx + m[0].length;
    }
    out += fn(text.slice(last));
    return out;
}

function unprotectedText(text: string): string {
    return text.replace(PROTECTED_RE, " ");
}

function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Soft mode guarantees: no added "-", ";", ":", no capital letter added at the
 * very beginning, and no "." added by the corrector.
 */
function applySoftRules(original: string, corrected: string): string {
    const origPlain = unprotectedText(original);
    let out = corrected;

    if (!origPlain.includes("-")) {
        out = mapUnprotected(out, s => s
            .replace(/(\p{L})-(?=\p{L})/gu, "$1 ")
            .replace(/\s*-\s*/g, " "));
    }

    if (!origPlain.includes(";")) {
        out = mapUnprotected(out, s => s.replace(/\s*;\s*/g, " "));
    }

    if (!origPlain.includes(":")) {
        out = mapUnprotected(out, s => s.replace(/\s*:(?!\d)\s*/g, " "));
    }

    if (!origPlain.includes(".")) {
        // Remove every single "." added by the corrector (keep "..." ellipses).
        // A capital letter introduced right after a removed period is lowered,
        // unless the user already wrote that word capitalized.
        out = mapUnprotected(out, s => s.replace(
            /(?<!\.)\.(?!\.)(\s+|$)(\p{Lu}[\p{L}'\u2019]*)?/gu,
            (_m, space: string, word?: string) => {
                if (!word) return space;
                const keepCase = new RegExp(`(^|[^\\p{L}])${escapeRegex(word)}(?![\\p{L}])`, "u").test(original);
                return space + (keepCase ? word : word.charAt(0).toLowerCase() + word.slice(1));
            }
        ));
    } else if (!original.trimEnd().endsWith(".")) {
        const trimmed = out.trimEnd();
        if (trimmed.endsWith(".") && !trimmed.endsWith("..")) {
            out = trimmed.slice(0, -1);
        }
    }

    // Collapse duplicated spaces inside unprotected segments
    out = mapUnprotected(out, s => s.replace(/[ \t]{2,}/g, " ")).trim();

    // Never capitalize the first letter if the user wrote it in lowercase
    const origFirst = original.trimStart().charAt(0);
    const outFirst = out.charAt(0);
    if (origFirst && /\p{Ll}/u.test(origFirst) && /\p{Lu}/u.test(outFirst)) {
        out = outFirst.toLowerCase() + out.slice(1);
    }

    return out;
}

// ── Blacklisted Words ──────────────────────────────────────────────────────────

function getBlacklist(): string[] {
    return (settings.store.blacklistedWords ?? "")
        .split(/[,\n]/)
        .map(w => w.trim())
        .filter(Boolean);
}

function normalizeWord(word: string): string {
    return word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

function isOnlyBlacklisted(text: string, blacklist: string[]): boolean {
    if (!blacklist.length) return false;
    const set = new Set(blacklist.map(normalizeWord));
    const words = text.trim().split(/\s+/).map(normalizeWord).filter(Boolean);
    return words.length > 0 && words.every(w => set.has(w));
}

/**
 * Ensures every blacklisted word written by the user is kept exactly as typed.
 * Returns null when the words cannot be safely restored (caller keeps the original).
 */
function restoreBlacklisted(original: string, corrected: string, blacklist: string[]): string | null {
    if (!blacklist.length) return corrected;

    const singleWords = new Set(blacklist.filter(w => !/\s/.test(w)).map(normalizeWord).filter(Boolean));
    const phrases = blacklist.filter(w => /\s/.test(w));

    // Multi-word entries: must survive verbatim
    for (const phrase of phrases) {
        const idx = original.toLowerCase().indexOf(phrase.toLowerCase());
        if (idx === -1) continue;
        const exact = original.slice(idx, idx + phrase.length);
        if (!corrected.includes(exact)) return null;
    }

    if (!singleWords.size) return corrected;

    const origWords = original.trim().split(/\s+/);
    const protectedOrig = origWords.filter(w => singleWords.has(normalizeWord(w)));
    if (!protectedOrig.length) return corrected;

    const parts = corrected.split(/(\s+)/);
    const outWordIdx = parts.map((p, i) => (/^\s+$/.test(p) || p === "" ? -1 : i)).filter(i => i !== -1);

    // Same word count: align positionally and put back the user's exact spelling
    if (outWordIdx.length === origWords.length) {
        origWords.forEach((w, i) => {
            if (singleWords.has(normalizeWord(w))) {
                const core = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
                const target = parts[outWordIdx[i]];
                const lead = target.match(/^[^\p{L}\p{N}]*/u)?.[0] ?? "";
                const trail = target.match(/[^\p{L}\p{N}]*$/u)?.[0] ?? "";
                parts[outWordIdx[i]] = `${lead}${core}${trail}`;
            }
        });
        return parts.join("");
    }

    // Different word count: only accept if every blacklisted word is still intact
    const outCores = new Set(outWordIdx.map(i => parts[i].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")));
    for (const w of protectedOrig) {
        const core = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
        if (!outCores.has(core)) return null;
    }
    return corrected;
}

export async function correctText(text: string): Promise<string> {
    if (shouldSkipCorrection(text)) return text;

    const trimmedInput = text.trimEnd();
    const hasTrailingAsterisk = /(?<!\*)\*$/.test(trimmedInput) && !/^\*(?!\*).+\*$/.test(trimmedInput.trimStart());
    const trailingAsteriskSuffix = hasTrailingAsterisk ? (trimmedInput.match(/(\s*\*)$/)?.[1] ?? "*") : "";
    const coreText = hasTrailingAsterisk ? trimmedInput.slice(0, -trailingAsteriskSuffix.length) : text;

    if (shouldSkipCorrection(coreText)) return text;

    const lang = settings.store.language ?? "auto";
    const aggr = settings.store.aggressiveness ?? "low";
    const blacklist = getBlacklist();
    if (isOnlyBlacklisted(coreText, blacklist)) return text;

    const cacheKey = `${lang}:${aggr}:${blacklist.join(",")}:${text}`;

    const cached = getCachedCorrection(cacheKey);
    if (cached !== undefined) return cached;

    const basePrompt = LANG_PROMPTS[lang] ?? LANG_PROMPTS.auto;
    const aggrPrompt = AGGR_SUFFIX[aggr] ?? AGGR_SUFFIX.low;
    const blacklistPrompt = blacklist.length
        ? ` NEVER modify, correct, translate or re-case these blacklisted words, keep them exactly as written: ${blacklist.map(w => `"${w}"`).join(", ")}.`
        : "";
    const systemPrompt = `${basePrompt} ${aggrPrompt}${blacklistPrompt}`;

    try {
        const rawResult = await groqChat({
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: coreText },
            ],
            temperature: 0.1,
            maxTokens: Math.max(256, Math.min(1024, coreText.length * 2)),
            timeoutMs: 4000,
            immediate: true,
        });

        if (!rawResult || typeof rawResult !== "string") {
            setCachedCorrection(cacheKey, text);
            return text;
        }

        let clean = rawResult.trim();

        // Strip markdown code blocks if the LLM wrapped output in them
        if (clean.startsWith("```") && clean.endsWith("```")) {
            clean = clean.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();
        }

        // Strip surrounding quotes
        if (
            (clean.startsWith('"') && clean.endsWith('"')) ||
            (clean.startsWith("«") && clean.endsWith("»")) ||
            (clean.startsWith("“") && clean.endsWith("”")) ||
            (clean.startsWith("”") && clean.endsWith("”")) ||
            (clean.startsWith("'") && clean.endsWith("'"))
        ) {
            clean = clean.slice(1, -1).trim();
        }

        // Strip conversational prefixes that some LLMs might output
        const prefixes = [
            /^(?:Here is the corrected text|Corrected text|Correction|Texte corrigé|Voici le texte corrigé)\s*:\s*/i,
            /^(?:Output|Result|Texte)\s*:\s*/i
        ];
        for (const p of prefixes) {
            clean = clean.replace(p, "").trim();
        }

        if (hasTrailingAsterisk) {
            clean = clean.replace(/\*+$/, "").trimEnd();
        }

        // Soft mode: no added "-", ";", ":", no leading capital, no added "."
        if (aggr === "low") {
            clean = applySoftRules(coreText, clean);
        }

        // Keep blacklisted words exactly as the user typed them
        const restored = restoreBlacklisted(coreText, clean, blacklist);
        if (restored === null) {
            setCachedCorrection(cacheKey, text);
            return text;
        }
        clean = restored;

        if (hasTrailingAsterisk) {
            if (!coreText.trimEnd().endsWith(".") && clean.endsWith(".") && !clean.endsWith("...")) {
                clean = clean.slice(0, -1).trimEnd();
            }
            clean = `${clean}${trailingAsteriskSuffix}`;
        }

        // Safety check: identical or empty
        if (!clean || clean === text) {
            setCachedCorrection(cacheKey, text);
            return text;
        }

        // Safety check: length explosion or collapse
        if (clean.length > text.length * 2.5 || clean.length < text.length * 0.35) {
            setCachedCorrection(cacheKey, text);
            return text;
        }

        // In soft mode: strict word count check to prevent unwanted expansions
        if (aggr === "low") {
            const srcWords = text.trim().split(/\s+/).filter(w => w.length > 0).length;
            const corrWords = clean.trim().split(/\s+/).filter(w => w.length > 0).length;
            if (Math.abs(corrWords - srcWords) > Math.max(1, Math.floor(srcWords * 0.2))) {
                setCachedCorrection(cacheKey, text);
                return text;
            }
        }

        setCachedCorrection(cacheKey, clean);
        return clean;
    } catch (e: any) {
        console.warn("[AutoCorrect] Fast correction fallback:", e?.message || e);
        return text;
    }
}

// ── Chat Bar Button Component ──────────────────────────────────────────────────

function AutoCorrectIcon({ enabled }: { enabled: boolean; }) {
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path
                fill="currentColor"
                d="M8.87 2.31A.5.5 0 0 1 9.34 2h10.92c.36 0 .6.36.47.69l-.6 1.5a.5.5 0 0 1-.47.31h-4.28l-4.17 15h4.05c.36 0 .6.36.47.69l-.6 1.5a.5.5 0 0 1-.47.31H3.74a.5.5 0 0 1-.47-.69l.6-1.5a.5.5 0 0 1 .47-.31h4.28l4.17-15H8.74a.5.5 0 0 1-.47-.69l.6-1.5Z"
            />
            {!enabled && (
                <line
                    x1="22"
                    y1="2"
                    x2="2"
                    y2="22"
                    stroke="var(--status-danger, #ed4245)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                />
            )}
        </svg>
    );
}

const AutoCorrectChatBarButton: ChatBarButtonFactory = ({ type }) => {
    const { isActive } = settings.use(["isActive"]);
    const validChat = ["normal", "sidebar"].some(x => type.analyticsName === x);
    if (!validChat) return null;

    const toggle = async () => {
        if (!isActive) {
            const key = await getGroqKey();
            if (!key) {
                showApiKeyWarning("AutoCorrect");
                return;
            }
        }
        settings.store.isActive = !settings.store.isActive;
    };

    const tooltip = isActive
        ? t("AutoCorrect: enabled — click to disable")
        : t("AutoCorrect: disabled — click to enable");

    return (
        <ChatBarButton
            tooltip={tooltip}
            onClick={toggle}
            onContextMenu={e => {
                e.preventDefault();
                openPluginModal(plugins["AutoCorrect"] ?? plugins["autoCorrect"]);
            }}
        >
            <AutoCorrectIcon enabled={isActive} />
        </ChatBarButton>
    );
};

// ── Plugin Definition ──────────────────────────────────────────────────────────

export default definePlugin({
    name: "AutoCorrect",
    enabledByDefault: false,
    description: "Automatically corrects spelling and grammar before sending messages with ultra-low latency.",
    authors: [{ name: ".zp", id: 1020801845490356245n }],
    dependencies: ["MessageEventsAPI", "ChatInputButtonAPI"],
    settings,

    start() {
        if (settings.store.customApiKey?.trim()) {
            setGroqKey(settings.store.customApiKey.trim()).catch(() => { });
        } else {
            getGroqKey().then(k => {
                if (k && !settings.store.customApiKey) {
                    settings.store.customApiKey = k;
                }
            }).catch(() => { });
        }
    },

    chatBarButton: {
        icon: () => <AutoCorrectIcon enabled={settings.store.isActive} />,
        render: AutoCorrectChatBarButton,
    },

    async onBeforeMessageSend(_channelId: string, message: { content: string; }, options?: any) {
        if (!settings.store.isActive) return;
        if (!message?.content || message.content.trim().length < 3) return;

        const corrected = await correctText(message.content);
        if (corrected && corrected !== message.content) {
            message.content = corrected;
            if (options && typeof options.content === "string") {
                options.content = corrected;
            }
        }
    },
});
