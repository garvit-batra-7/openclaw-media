// Shared helpers for running programs, Brave windows and media players on this desktop.
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
export const PLAYERCTL = "playerctl";
const BRAVE = ["brave-browser", "brave", "brave-browser-stable"];
const XDOTool = "xdotool";
const XPROP = "xprop";
// The gateway runs as a service, whose PATH is often shorter than the one in a terminal.
const FOLDERS = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(homedir(), ".local/bin"),
    "/usr/local/bin", "/usr/bin", "/bin", "/snap/bin",
    "/home/linuxbrew/.linuxbrew/bin", join(homedir(), ".linuxbrew/bin"),
].filter(Boolean);
/** Full path of the first of these programs that is installed. */
export function program(...names) {
    for (const name of names) {
        for (const folder of FOLDERS) {
            const path = join(folder, name);
            try {
                accessSync(path, constants.X_OK);
                return path;
            }
            catch {
                // Not here.
            }
        }
    }
    throw new Error(`${names[0]} is not installed on this computer.`);
}
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function desktopEnv() {
    const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
    const gdm = `/run/user/${uid}/gdm/Xauthority`;
    return {
        ...process.env,
        DISPLAY: process.env.DISPLAY ?? ":0",
        XAUTHORITY: process.env.XAUTHORITY ?? (existsSync(gdm) ? gdm : join(homedir(), ".Xauthority")),
        XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${uid}`,
        DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? `unix:path=/run/user/${uid}/bus`,
    };
}
export async function sh(file, args, timeoutMs) {
    try {
        const { stdout } = await execFileAsync(file.includes("/") ? file : program(file), args, { env: desktopEnv(), timeout: timeoutMs, maxBuffer: 1_000_000 });
        return stdout.trim();
    }
    catch (err) {
        const e = err;
        const detail = String(e.stdout || e.stderr || e.message || "failed").trim().slice(0, 300);
        throw new Error(`${file.split("/").pop()} failed: ${detail}`);
    }
}
export function openInBrave(url) {
    return new Promise((resolve, reject) => {
        const child = spawn(program(...BRAVE), [url], { env: desktopEnv(), detached: true, stdio: "ignore" });
        child.once("error", reject);
        child.once("spawn", () => {
            child.unref();
            resolve();
        });
    });
}
export function clean(text, max = 120) {
    return text.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
export async function pauseAllMedia() {
    try {
        await sh(PLAYERCTL, ["-a", "pause"], 10_000);
    }
    catch {
        // No active media player; continue.
    }
}
/** Title of the video Brave played last, also while it is paused. */
export async function braveMediaTitle() {
    const players = await sh(PLAYERCTL, ["-l"], 3_000).catch(() => "");
    const brave = players.split("\n").find((l) => l.startsWith("brave"));
    return brave ? sh(PLAYERCTL, ["-p", brave, "metadata", "title"], 3_000).catch(() => "") : "";
}
export async function bravePlaying() {
    const out = await sh(PLAYERCTL, ["-a", "status", "--format", "{{playerInstance}} {{status}}"], 5_000).catch(() => "");
    return out.split("\n").find((l) => l.startsWith("brave.instance") && l.endsWith(" Playing"))?.split(" ")[0];
}
/** Everything was paused before opening, so a playing Brave session means the new video started. */
export async function waitForBravePlaying(signal, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        try {
            const out = await sh(PLAYERCTL, ["-a", "status", "--format", "{{playerInstance}} {{status}}"], 5_000);
            if (out.split("\n").some((l) => l.startsWith("brave.instance") && l.endsWith(" Playing")))
                return true;
        }
        catch {
            // No media session yet.
        }
        try {
            // Some live players have no media session, so sound from Brave counts too.
            const inputs = (await sh("pactl", ["list", "sink-inputs"], 5_000)).split("Sink Input #");
            if (inputs.some((i) => /application\.name = "Brave/.test(i) && /Corked: no/.test(i)))
                return true;
        }
        catch {
            // No sound yet.
        }
        await sleep(1_000);
    }
    return false;
}
async function isFullscreen(windowId) {
    return (await sh(XPROP, ["-id", windowId, "_NET_WM_STATE"], 3_000)).includes("_NET_WM_STATE_FULLSCREEN");
}
const activeWindow = async () => {
    const id = await sh(XDOTool, ["getactivewindow"], 3_000);
    return { id, name: await sh(XDOTool, ["getwindowname", id], 3_000) };
};
/** Presses f in the Brave window whose title matches, unless it is already full screen. Without a pattern, uses the Brave window in front. */
export async function fullscreenBrave(title, attempts = 5) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        try {
            let id = "";
            if (title) {
                id = (await sh(XDOTool, ["search", "--onlyvisible", "--name", `(${title}).* - Brave$`], 3_000)).split("\n")[0];
            }
            else {
                const front = await activeWindow();
                if (front.name.endsWith(" - Brave"))
                    id = front.id;
            }
            if (/^\d+$/.test(id)) {
                if (await isFullscreen(id))
                    return true;
                await sh(XDOTool, ["windowactivate", "--sync", id], 5_000);
                await sleep(1_000);
                await sh(XDOTool, ["key", "--clearmodifiers", "f"], 5_000);
                await sleep(1_500);
                if (await isFullscreen(id))
                    return true;
            }
        }
        catch {
            // The window may still be loading.
        }
        await sleep(1_000);
    }
    return false;
}
