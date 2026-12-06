/*
 * Guncord, a Discord client mod
 * Copyright (c) 2026 o9
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ApplicationCommandInputType, sendBotMessage } from "@api/Commands";
import { definePluginSettings } from "@api/Settings";
import { UserAreaButton, UserAreaRenderProps } from "@api/UserArea";
import { findByProps } from "@webpack";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore,
    ContextMenuApi,
    FluxDispatcher,
    GatewayConnectionStore,
    MediaEngineStore,
    Menu,
    React,
    SelectedChannelStore
} from "@webpack/common";
import { t } from "../autoTranslateGuncord";

export const settings = definePluginSettings({
    fakeMute: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Appears as muted to others when fake voice is enabled",
    },
    fakeDeafen: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Appears as deafened to others when fake voice is enabled",
    },
    enableKeybind: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Enable the keybind (Ctrl+Shift+Q) to toggle fake voice",
    }
});

let enabled = false;

function getGatewaySocket() {
    try {
        if (GatewayConnectionStore?.getSocket) {
            const s = GatewayConnectionStore.getSocket();
            if (s) return s;
        }
    } catch {}

    try {
        const wsModule = findByProps("getSocket");
        if (wsModule?.getSocket) {
            const s = wsModule.getSocket();
            if (s) return s;
        }
    } catch {}

    return null;
}

function patchSend(target: any) {
    if (!target || typeof target.send !== "function" || target.send._fvPatched) return;
    const orig = target.send;
    target.send = function (op: number, data: any, ...args: any[]) {
        // Opcode 4 = VOICE_STATE_UPDATE
        if (op === 4 && enabled && data) {
            if (settings.store.fakeMute) data.self_mute = true;
            if (settings.store.fakeDeafen) data.self_deaf = true;
        }
        return orig.apply(this, [op, data, ...args]);
    };
    target.send._fvPatched = true;
    target.send._fvOrig = orig;
}

function patchVoiceStateUpdate(target: any) {
    if (!target || typeof target.voiceStateUpdate !== "function" || target.voiceStateUpdate._fvPatched) return;
    const orig = target.voiceStateUpdate;
    target.voiceStateUpdate = function (data: any, ...args: any[]) {
        if (enabled && data) {
            if (settings.store.fakeMute) data.selfMute = true;
            if (settings.store.fakeDeafen) data.selfDeaf = true;
        }
        return orig.apply(this, [data, ...args]);
    };
    target.voiceStateUpdate._fvPatched = true;
    target.voiceStateUpdate._fvOrig = orig;
}

function unpatch(target: any, prop: string) {
    if (target && target[prop]?._fvPatched && target[prop]?._fvOrig) {
        target[prop] = target[prop]._fvOrig;
    }
}

function hookSocket() {
    const socket = getGatewaySocket();
    if (!socket) return null;

    patchSend(socket);
    patchVoiceStateUpdate(socket);

    const proto = Object.getPrototypeOf(socket);
    if (proto) {
        patchSend(proto);
        patchVoiceStateUpdate(proto);
    }

    return socket;
}

function unhookSocket() {
    const socket = getGatewaySocket();
    if (socket) {
        unpatch(socket, "send");
        unpatch(socket, "voiceStateUpdate");
        const proto = Object.getPrototypeOf(socket);
        if (proto) {
            unpatch(proto, "send");
            unpatch(proto, "voiceStateUpdate");
        }
    }
}

function refreshVoiceState(isActive: boolean) {
    const socket = hookSocket() ?? getGatewaySocket();
    const channelId = SelectedChannelStore?.getVoiceChannelId?.();
    const channel = channelId ? ChannelStore?.getChannel?.(channelId) : null;

    if (socket && channelId) {
        const guildId = channel?.guild_id ?? null;
        const selfMute = (isActive && settings.store.fakeMute) || (MediaEngineStore?.isSelfMute?.() ?? MediaEngineStore?.isMute?.() ?? false);
        const selfDeaf = (isActive && settings.store.fakeDeafen) || (MediaEngineStore?.isSelfDeaf?.() ?? MediaEngineStore?.isDeaf?.() ?? false);

        // 1. Native Discord voiceStateUpdate method if available
        try {
            if (typeof socket.voiceStateUpdate === "function") {
                socket.voiceStateUpdate({
                    guildId,
                    channelId,
                    selfMute,
                    selfDeaf,
                    selfVideo: false,
                    preferredRegion: null
                });
            }
        } catch {}

        // 2. Gateway Opcode 4 (VOICE_STATE_UPDATE)
        try {
            socket.send(4, {
                guild_id: guildId,
                channel_id: channelId,
                self_mute: selfMute,
                self_deaf: selfDeaf,
                self_video: false
            });
            console.log("[FakeVoice] voice state updated to", isActive ? "fake voice" : "normal");
        } catch (error) {
            console.error("[FakeVoice] failed to update voice state:", error);
        }
    }
}

function toggleEnabled() {
    enabled = !enabled;
    hookSocket();
    refreshVoiceState(enabled);
}

function handleKeyDown(event: KeyboardEvent) {
    if (settings.store.enableKeybind && event.ctrlKey && event.shiftKey && event.code === "KeyQ") {
        event.preventDefault();
        toggleEnabled();
    }
}

function onVoiceChange() {
    hookSocket();
    if (enabled) {
        setTimeout(() => refreshVoiceState(true), 80);
    }
}

function FakeDeafenIcon({ className, active }: { className?: string; active?: boolean }) {
    return (
        <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 2C7.58 2 4 5.58 4 10V19C4 20.66 5.34 22 7 22C8.66 22 10 20.66 10 19C10 20.66 11.34 22 13 22C14.66 22 16 20.66 16 19C16 20.66 17.34 22 19 22C20.66 22 22 20.66 22 19V10C22 5.58 18.42 2 14 2H10H12Z" fill="currentColor" />
            <circle cx="8.5" cy="10" r="1.5" fill={active ? "#121212" : "black"} fillOpacity="0.6" />
            <circle cx="15.5" cy="10" r="1.5" fill={active ? "#121212" : "black"} fillOpacity="0.6" />
            {active && (
                <path d="M2 2L22 22" stroke="#ed4245" strokeWidth="2.5" strokeLinecap="round" />
            )}
        </svg>
    );
}

function GhostContextMenu({ onUpdate }: { onUpdate: () => void }) {
    const [, forceUpdate] = React.useReducer((x: number) => x + 1, 0);

    return (
        <Menu.Menu navId="fake-voice-menu" aria-label="Fake Voice Configuration" onClose={ContextMenuApi.closeContextMenu}>
            <Menu.MenuGroup label={t("Ghost Options")}>
                <Menu.MenuCheckboxItem
                    id="opt-both"
                    label={t("Fake Mute & Deafen")}
                    checked={settings.store.fakeMute && settings.store.fakeDeafen}
                    action={() => {
                        const nextState = !(settings.store.fakeMute && settings.store.fakeDeafen);
                        settings.store.fakeMute = nextState;
                        settings.store.fakeDeafen = nextState;
                        forceUpdate();
                        onUpdate();
                        if (enabled) refreshVoiceState(true);
                    }}
                />
                <Menu.MenuSeparator />
                <Menu.MenuCheckboxItem
                    id="opt-mute"
                    label={t("Fake Mute")}
                    checked={settings.store.fakeMute}
                    action={() => {
                        settings.store.fakeMute = !settings.store.fakeMute;
                        forceUpdate();
                        onUpdate();
                        if (enabled) refreshVoiceState(true);
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="opt-deafen"
                    label={t("Fake Deafen")}
                    checked={settings.store.fakeDeafen}
                    action={() => {
                        settings.store.fakeDeafen = !settings.store.fakeDeafen;
                        forceUpdate();
                        onUpdate();
                        if (enabled) refreshVoiceState(true);
                    }}
                />
            </Menu.MenuGroup>
        </Menu.Menu>
    );
}

function FakeDeafenUserButton({ iconForeground, hideTooltips, nameplate }: UserAreaRenderProps & { hideTooltips?: boolean }) {
    const [, forceUpdate] = React.useReducer((x: number) => x + 1, 0);

    return (
        <UserAreaButton
            onClick={() => {
                toggleEnabled();
                forceUpdate();
            }}
            onContextMenu={(e: React.MouseEvent) => ContextMenuApi.openContextMenu(e, () => <GhostContextMenu onUpdate={forceUpdate} />)}
            tooltipText={hideTooltips ? undefined : enabled ? t("Disable Fake Voice") : t("Enable Fake Voice (Right: Config)")}
            icon={<FakeDeafenIcon className={iconForeground} active={enabled} />}
            role="switch"
            aria-checked={enabled}
            redGlow={enabled}
            plated={nameplate != null}
        />
    );
}

export default definePlugin({
    name: "FakeVoice",
    enabledByDefault: true,
    description: "Appear muted or deaf while listening. By mushzi.",
    authors: [{ name: "mushzi", id: 449282863582412850n }],
    dependencies: ["CommandsAPI", "UserAreaAPI"],
    settings,

    start() {
        hookSocket();
        window.addEventListener("keydown", handleKeyDown);
        FluxDispatcher.subscribe("VOICE_CHANNEL_SELECT", onVoiceChange);
        FluxDispatcher.subscribe("RTC_CONNECTION_STATE", onVoiceChange);

        if (enabled && SelectedChannelStore?.getVoiceChannelId?.()) {
            refreshVoiceState(true);
        }
    },

    stop() {
        window.removeEventListener("keydown", handleKeyDown);
        FluxDispatcher.unsubscribe("VOICE_CHANNEL_SELECT", onVoiceChange);
        FluxDispatcher.unsubscribe("RTC_CONNECTION_STATE", onVoiceChange);

        if (enabled) {
            enabled = false;
            refreshVoiceState(false);
        }
        unhookSocket();
    },

    userAreaButton: {
        icon: FakeDeafenIcon,
        render: FakeDeafenUserButton
    },

    commands: [
        {
            inputType: ApplicationCommandInputType.BUILT_IN,
            name: "fakemute",
            description: "Toggle Fake Mute",
            execute: async (_, ctx) => {
                settings.store.fakeMute = !settings.store.fakeMute;
                enabled = settings.store.fakeMute;
                hookSocket();
                refreshVoiceState(enabled);
                sendBotMessage(ctx.channel.id, { content: `**Fake Mute** is ${enabled ? t("enabled") : t("disabled")}.` });
            },
        },
        {
            inputType: ApplicationCommandInputType.BUILT_IN,
            name: "fakedeafen",
            description: "Toggle Fake Deafen",
            execute: async (_, ctx) => {
                settings.store.fakeDeafen = !settings.store.fakeDeafen;
                enabled = settings.store.fakeDeafen;
                hookSocket();
                refreshVoiceState(enabled);
                sendBotMessage(ctx.channel.id, { content: `**Fake Deafen** is ${enabled ? t("enabled") : t("disabled")}.` });
            },
        },
        {
            inputType: ApplicationCommandInputType.BUILT_IN,
            name: "fakedeafen_mute",
            description: "Toggle Fake Deafen & Mute simultaneously",
            execute: async (_, ctx) => {
                const next = !(settings.store.fakeMute && settings.store.fakeDeafen);
                settings.store.fakeMute = next;
                settings.store.fakeDeafen = next;
                enabled = next;
                hookSocket();
                refreshVoiceState(enabled);
                sendBotMessage(ctx.channel.id, { content: `**Fake Deafen & Mute** are ${enabled ? t("enabled") : t("disabled")}.` });
            },
        },
    ]
});
