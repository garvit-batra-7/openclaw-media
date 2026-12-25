import { defineToolPlugin } from "openclaw/plugin-sdk/tool-plugin";
import { Type } from "typebox";
import { bravePlaying, clean, fullscreenBrave, openInBrave, pauseAllMedia, PLAYERCTL, sh, sleep, waitForBravePlaying } from "./desktop.js";
import { expandLink, readLink } from "./links.js";
import { findLiveMatch, looksLikeMatch, searchHotstar } from "./live.js";
import { netflixEpisodes } from "./netflix.js";
import { clock, NoPlayer, parseTime, sendToPlayer } from "./remote.js";
import { KINDS, playMusic, playSpotifyItem, readyDevice } from "./spotify.js";
import { findTitle, NotOnService, parseQuery, SERVICE_NAMES, useCountry } from "./streaming.js";
const YTDLP = "yt-dlp";
const HOTSTAR_SEARCH = "https://www.hotstar.com/in/explore?search_query={q}";
async function fullscreenStreamingWindow(service, label) {
    if (label === LINK_LABEL)
        return fullscreenBrave();
    // Match pages are titled with the teams, not with the service name.
    const start = label.split(/[(,]/)[0].trim().split(/\s+/).slice(0, 3).join(" ").replace(/[^\p{L}\p{N} ]/gu, ".");
    return fullscreenBrave([service === "netflix" ? "Netflix" : "Hotstar", start].filter(Boolean).join("|"));
}
const LINK_LABEL = "the link";
const ACTIONS = ["play", "pause", "next", "previous", "status", "volume_up", "volume_down", "volume_set", "mute", "rewind", "forward", "seek_to", "restart", "skip_intro", "shuffle_on", "shuffle_off", "repeat_on", "repeat_off"];
const TARGETS = ["spotify", "browser", "system"];
const SERVICES = ["netflix", "hotstar"];
const bravePlayer = async () => (await sh(PLAYERCTL, ["-l"], 5_000).catch(() => "")).split("\n").find((l) => l.startsWith("brave.instance"));
async function systemVolume() {
    const level = (await sh("pactl", ["get-sink-volume", "@DEFAULT_SINK@"], 5_000)).match(/(\d+)%/)?.[1];
    const muted = /yes/.test(await sh("pactl", ["get-sink-mute", "@DEFAULT_SINK@"], 5_000));
    return `System volume is ${level ?? "unknown"}%${muted ? ", muted" : ""}.`;
}
async function nowPlaying(target) {
    try {
        let player = "spotify";
        if (target === "browser") {
            const found = await bravePlayer();
            if (!found)
                return "";
            player = found;
        }
        return await sh(PLAYERCTL, ["-p", player, "metadata", "--format", "{{artist}} - {{title}}"], 5_000);
    }
    catch {
        return "";
    }
}
function hotstarUrl(template, q) {
    const url = new URL((template?.includes("{q}") ? template : HOTSTAR_SEARCH).replace("{q}", encodeURIComponent(q)));
    const okHost = ["www.hotstar.com", "hotstar.com", "www.jiohotstar.com", "jiohotstar.com"].includes(url.hostname);
    if (url.protocol !== "https:" || !okHost) {
        throw new Error("hotstarSearchUrl must be an https URL on hotstar.com or jiohotstar.com.");
    }
    return url.toString();
}
const serviceOf = (url) => /^https:\/\/www\.netflix\.com\//.test(url) ? "netflix" : /^https:\/\/www\.(jio)?hotstar\.com\//.test(url) ? "hotstar" : undefined;
/** The Netflix or Hotstar video in use, or undefined when Brave is playing another site or nothing answers. */
async function currentVideo(signal) {
    try {
        const { state } = await sendToPlayer({ action: "status" }, signal);
        if (!state || (!state.playing && (await bravePlaying())))
            return undefined;
        return state;
    }
    catch (err) {
        if (err instanceof NoPlayer)
            return undefined;
        throw err;
    }
}
async function moveVideo(target, action, seconds, signal) {
    if (target === "browser" && (await currentVideo(signal))) {
        const reply = await sendToPlayer(action === "rewind" || action === "forward"
            ? { action: "seek_by", seconds: action === "rewind" ? -seconds : seconds }
            : { action: "seek_to", seconds }, signal);
        if (!reply.ok)
            throw new Error(reply.error ?? "The video did not move.");
        const video = clean(reply.state?.title ?? "", 80);
        return reply.state?.live ? "Moved the live stream." : `Now at ${clock(reply.state?.position ?? seconds)}${video ? ` in "${video}"` : ""}.`;
    }
    const player = target === "spotify" ? "spotify" : await bravePlaying();
    if (!player)
        throw new Error("No video is playing, or the Openclaw extension in Brave needs a reload.");
    const at = async () => +(await sh(PLAYERCTL, ["-p", player, "position"], 5_000));
    const goal = action === "rewind" ? Math.max(0, (await at()) - seconds) : action === "forward" ? (await at()) + seconds : seconds;
    await sh(PLAYERCTL, ["-p", player, "position", String(goal)], 5_000);
    await sleep(1_500);
    const now = await at();
    if (Math.abs(now - goal) > 15)
        throw new Error("This player did not accept the jump.");
    const playing = clean(await sh(PLAYERCTL, ["-p", player, "metadata", "title"], 5_000).catch(() => ""), 80);
    return `Now at ${clock(now)}${playing ? ` in "${playing}"` : ""}.`;
}
/** Waits until the opened video (not a trailer or the page before it) is playing. */
async function waitForVideo(service, signal, timeoutMs, notUrl) {
    const deadline = Date.now() + timeoutMs;
    let answered = false;
    while (Date.now() < deadline) {
        signal?.throwIfAborted();
        try {
            const { state } = await sendToPlayer({ action: "status" }, signal, (s) => {
                answered ||= serviceOf(s.url) === service;
                return serviceOf(s.url) === service && s.visible && !s.busy && s.url !== notUrl;
            });
            if (state?.playing)
                return true;
        }
        catch (err) {
            if (!(err instanceof NoPlayer))
                throw err;
            // Without the extension there is only Brave's own playing signal.
            if (!answered && !notUrl && (await waitForBravePlaying(signal, 1_000)))
                return true;
        }
    }
    return false;
}
async function changeEpisode(offset, signal) {
    const video = await currentVideo(signal);
    const service = video && serviceOf(video.url);
    if (!video || !service)
        return undefined;
    let label;
    if (service === "netflix") {
        const reply = await sendToPlayer({ action: "netflix_episode", offset }, signal);
        label = reply.label;
        if (!reply.ok) {
            const id = video.url.split("/").pop();
            const list = await netflixEpisodes(id, signal);
            const here = list.findIndex((e) => e.id === id);
            const next = here < 0 ? undefined : list[here + offset];
            // The public list stops at 10 a season, so a jump across seasons from there could miss episodes.
            if (!next || (next.season !== list[here].season && Math.max(next.episode, list[here].episode) >= 10)) {
                throw new Error(reply.error ?? "The episode was not found.");
            }
            const opened = await sendToPlayer({ action: "open", url: `https://www.netflix.com/watch/${next.id}` }, signal);
            if (!opened.ok)
                throw new Error(opened.error);
            label = `season ${next.season} episode ${next.episode}: ${next.title}`;
        }
    }
    else {
        const m = video.title.match(/^Watch (.+) S(\d+) Episode (\d+) on JioHotstar/);
        if (!m)
            throw new Error("This is not an episode of a show.");
        const [season, episode] = [+m[2], +m[3]];
        if (offset < 0 && episode === 1)
            throw new Error("This is the first episode of the season.");
        const match = await findTitle("hotstar", m[1], season, episode + offset, signal).catch((err) => {
            if (offset > 0 && err instanceof NotOnService)
                return findTitle("hotstar", m[1], season + 1, 1, signal);
            throw err;
        });
        const opened = await sendToPlayer({ action: "open", url: match.url }, signal);
        if (!opened.ok)
            throw new Error(opened.error);
        label = match.label;
    }
    if (!(await waitForVideo(service, signal, 40_000, video.url)))
        return `Opened ${label}, but it has not started playing.`;
    const fullscreen = await fullscreenStreamingWindow(service, service === "hotstar" ? label ?? "" : "Netflix");
    return `Playing ${label}${fullscreen ? " in full screen" : ""}.`;
}
/** Hotstar: live match first, then the catalogue, then Hotstar's own search. */
async function findOnHotstar(title, season, episode, signal) {
    if (looksLikeMatch(title)) {
        const live = await findLiveMatch(title, signal).catch(() => undefined);
        if (live)
            return live;
    }
    signal?.throwIfAborted();
    const chosenEpisode = season !== undefined || episode !== undefined;
    let match;
    try {
        match = await findTitle("hotstar", title, season, episode, signal);
    }
    catch (err) {
        signal?.throwIfAborted();
        const hit = chosenEpisode ? undefined : await searchHotstar(title, signal).catch(() => undefined);
        if (!hit && looksLikeMatch(title))
            throw new NotOnService(`No live match for "${title}" is on Hotstar right now.`);
        if (!hit)
            throw err;
        const label = hit.name.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
        return hit.kind === "shows"
            ? { url: hit.url, label, note: "", resume: true }
            : { url: `${hit.url}/watch`, label, note: "" };
    }
    if (chosenEpisode || !match.show)
        return match;
    // Episode links always start that episode, so use the show page, which knows where the profile left off.
    const page = await searchHotstar(match.show, signal, "shows").catch(() => undefined);
    signal?.throwIfAborted();
    return page
        ? { url: page.url, label: match.show, note: "", resume: true, firstId: match.url.match(/\/(\d+)\/watch$/)?.[1] }
        : { ...match, note: "Could not find where you left off, so this is the first episode." };
}
async function playStreaming(service, found, startAt, signal) {
    let match = found;
    const name = SERVICE_NAMES[service];
    await pauseAllMedia();
    const link = `${match.url}#openclaw${match.resume ? `-resume${match.firstId ? `=${match.firstId}` : ""}` : ""}`;
    // Reuse a tab that already has this service open; otherwise open a new one.
    const reused = await sendToPlayer({ action: "open", url: link }, signal, (s) => serviceOf(s.url) === service, 3_000)
        .then((r) => r.ok, () => false);
    signal?.throwIfAborted();
    if (reused)
        await sleep(3_000); // Let the old video go before looking for the new one.
    else
        await openInBrave(link);
    if (!(await waitForVideo(service, signal, 45_000))) {
        const wrong = match.lateEpisode ? " The chosen episode is not open yet." : "";
        return `Opened ${match.label} on ${name}, but it has not started playing.${wrong} ${name} may still be loading, or asking for a sign-in, a profile or a plan on the PC.`;
    }
    if (match.lateEpisode) {
        const before = (await sendToPlayer({ action: "status" }, signal)).state?.url;
        const reply = await sendToPlayer({ action: "netflix_episode", ...match.lateEpisode }, signal);
        if (reply.ok) {
            match = { ...match, label: reply.label ?? match.label };
            await waitForVideo(service, signal, 30_000, before);
        }
        else {
            match = { ...match, note: `Could not open that episode (${reply.error}), so this is where the profile left off.` };
        }
    }
    const fullscreen = await fullscreenStreamingWindow(service, match.label);
    if (startAt !== undefined) {
        const moved = await sendToPlayer({ action: "seek_to", seconds: startAt }, signal).catch(() => undefined);
        match = { ...match, note: moved?.ok ? `Started at ${clock(moved.state?.position ?? startAt)}.` : "It could not jump to the start time." };
    }
    return [
        `Playing ${match.label} on ${name}${fullscreen ? " in full screen" : ", but it could not be made full screen"}.`,
        match.note,
    ].filter(Boolean).join(" ");
}
async function playYoutube(url, signal) {
    await pauseAllMedia();
    await openInBrave(url);
    if (!(await waitForBravePlaying(signal, 30_000)))
        return "It has not started playing.";
    return (await fullscreenBrave(" - YouTube")) ? "It is playing in full screen." : "It is playing, but not in full screen.";
}
async function firstOfPlaylist(list) {
    const id = await sh(YTDLP, [`https://www.youtube.com/playlist?list=${list}`, "--flat-playlist", "--playlist-items", "1", "--print", "%(id)s", "--no-warnings"], 30_000);
    if (!/^[A-Za-z0-9_-]{11}$/.test(id))
        throw new Error("That YouTube playlist could not be read.");
    return `https://www.youtube.com/watch?v=${id}&list=${list}&autoplay=1`;
}
async function playLink(text, signal) {
    const link = readLink(await expandLink(text, signal));
    if (link.site === "spotify")
        return `Playing on Spotify: ${await playSpotifyItem(link.item, signal)}.`;
    if (link.site === "youtube") {
        return `Opened the YouTube link. ${await playYoutube(link.playlist ? await firstOfPlaylist(link.playlist) : link.url, signal)}`;
    }
    if (link.site !== "other") {
        return playStreaming(link.site, { url: link.url, label: LINK_LABEL, note: "", resume: link.resume }, undefined, signal);
    }
    await pauseAllMedia();
    await openInBrave(link.url);
    if (!(await waitForBravePlaying(signal, 40_000))) {
        return `Opened the ${link.name} link, but no video has started. It may need a click on play, a sign-in or a plan on the PC.`;
    }
    return `Playing the ${link.name} link${(await fullscreenBrave(undefined, 3)) ? " in full screen" : ", but it could not be made full screen"}.`;
}
export default defineToolPlugin({
    id: "media-control",
    name: "Media Control",
    description: "Control Spotify and browser playback, set volume, play YouTube videos, play Netflix and JioHotstar titles.",
    configSchema: Type.Object({
        country: Type.Optional(Type.String({ description: "Two-letter country for the Netflix and JioHotstar catalogue. Default: IN." })),
        hotstarSearchUrl: Type.Optional(Type.String({ description: "JioHotstar search URL with {q} where the title goes." })),
    }),
    tools: (tool) => [
        tool({
            name: "media_control",
            label: "Media Control",
            description: "Control what is ALREADY playing on the PC, and the system volume: pause, resume, skip, go back, volume, mute. Never use it when the message names a song, show, movie or match to play; it cannot open anything.",
            optional: true,
            parameters: Type.Object({
                action: Type.Unsafe({
                    type: "string",
                    enum: [...ACTIONS],
                    description: "play=start or resume; pause=pause or stop; next=skip to the next song or track (skip means next); previous=go back to the previous song; with target browser, next and previous change the episode; rewind=go back by time; forward=jump ahead by time; seek_to=jump to an exact time, or time '0 sec' if the user says start over; restart=do not use; skip_intro=press Skip Intro; shuffle_on, shuffle_off, repeat_on and repeat_off=Spotify only, repeat repeats the current song; status=what is playing or is it playing, or with target system the current volume; volume_up=louder; volume_down=quieter; volume_set=set exact system volume percentage; mute=toggle mute (use for both mute and unmute)",
                }),
                target: Type.Unsafe({
                    type: "string",
                    enum: [...TARGETS],
                    description: "spotify=music; browser=YouTube, Netflix, Hotstar or any video in the browser; system=volume and mute only",
                }),
                time: Type.Optional(Type.String({ maxLength: 40, description: "Required for rewind, forward and seek_to, always with a unit: '10 min', '30 sec', '1 hour 5 min' or '1:05:00'." })),
                volume: Type.Optional(Type.Integer({ minimum: 0, maximum: 100, description: "Required for volume_set: desired system volume from 0 to 100." })),
            }),
            async execute({ action, target, volume, time }, config, context) {
                useCountry(config.country);
                context.signal?.throwIfAborted();
                // The local model picks "restart" for "play <show> on Hotstar" and would rewind an unrelated video, so point it to the right tool.
                if (action === "restart") {
                    throw new Error("Nothing was changed. If the user named a show, movie or match, call open_streaming now with service and title. If the user asked to start the open video over, call media_control with action seek_to and time '0 sec'.");
                }
                if (action === "volume_set") {
                    if (typeof volume !== "number" || volume < 0 || volume > 100) {
                        throw new Error("volume_set requires a percentage from 0 to 100.");
                    }
                    await sh("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${volume}%`], 10_000);
                    return `System volume set to ${volume}%.`;
                }
                if (action === "volume_up" || action === "volume_down" || action === "mute") {
                    await sh("pactl", action === "mute"
                        ? ["set-sink-mute", "@DEFAULT_SINK@", "toggle"]
                        : ["set-sink-volume", "@DEFAULT_SINK@", action === "volume_up" ? "+5%" : "-5%"], 10_000);
                    return systemVolume();
                }
                if (action === "rewind" || action === "forward" || action === "seek_to") {
                    if (!time)
                        throw new Error(`${action} needs a time, such as "10 min".`);
                    const seconds = parseTime(time);
                    return moveVideo(target === "spotify" ? "spotify" : "browser", action, seconds, context.signal);
                }
                if (action === "shuffle_on" || action === "shuffle_off") {
                    await sh(PLAYERCTL, ["-p", "spotify", "shuffle", action === "shuffle_on" ? "On" : "Off"], 5_000);
                    return `Shuffle is ${await sh(PLAYERCTL, ["-p", "spotify", "shuffle"], 5_000)}.`;
                }
                if (action === "repeat_on" || action === "repeat_off") {
                    await sh(PLAYERCTL, ["-p", "spotify", "loop", action === "repeat_on" ? "Track" : "None"], 5_000);
                    return `Repeat is ${(await sh(PLAYERCTL, ["-p", "spotify", "loop"], 5_000)) === "Track" ? "on for this song" : "off"}.`;
                }
                if (action === "skip_intro") {
                    const reply = await sendToPlayer({ action: "skip" }, context.signal);
                    if (!reply.ok)
                        throw new Error(reply.error);
                    return "Skipped.";
                }
                if (target === "browser" && (action === "next" || action === "previous")) {
                    const changed = await changeEpisode(action === "next" ? 1 : -1, context.signal);
                    if (changed)
                        return changed;
                }
                if (target === "system" && action === "status")
                    return systemVolume();
                if (target !== "spotify" && target !== "browser") {
                    throw new Error("play, pause, next, previous and status need target spotify or browser.");
                }
                // Resuming with the app closed: start Spotify first.
                if (target === "spotify" && action === "play")
                    await readyDevice(context.signal);
                const player = target === "spotify" ? "spotify" : await bravePlayer();
                if (!player)
                    throw new Error("Nothing is open in Brave.");
                const out = await sh(PLAYERCTL, ["-p", player, action], 10_000);
                if (action === "status") {
                    const meta = await nowPlaying(target);
                    return meta ? `${target}: ${out} - ${meta}` : `${target}: ${out}`;
                }
                return `Done: ${action} ${target}.`;
            },
        }),
        tool({
            name: "play_youtube",
            label: "Play YouTube",
            description: "Search YouTube for a specific song or video and start playing it in the browser. Use for requests like 'play <song or video> on YouTube'.",
            optional: true,
            parameters: Type.Object({
                query: Type.String({ description: "Song or video to search for, e.g. 'Blinding Lights official video'.", maxLength: 120 }),
            }),
            async execute({ query }, _config, context) {
                context.signal?.throwIfAborted();
                const q = clean(query);
                if (q.length < 2)
                    throw new Error("Search text is too short.");
                const out = await sh(YTDLP, [`ytsearch1:${q}`, "--flat-playlist", "--print", "%(id)s\t%(title)s", "--no-warnings"], 30_000);
                const [id, ...rest] = (out.split("\n")[0] ?? "").split("\t");
                if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id))
                    throw new Error("No YouTube result found.");
                context.signal?.throwIfAborted();
                const result = await playYoutube(`https://www.youtube.com/watch?v=${id}&autoplay=1`, context.signal);
                return `Opened on YouTube: ${clean(rest.join(" "), 100)}. ${result}`;
            },
        }),
        tool({
            name: "open_streaming",
            label: "Play Netflix or JioHotstar",
            description: "Find a movie or show on Netflix or JioHotstar and play it full screen in the browser. Use every time the user names a show or movie with Netflix or Hotstar, such as 'play Modern Family on Hotstar', even if something else is playing or it was played before, and for live matches on Hotstar such as 'India vs Sri Lanka'.",
            optional: true,
            parameters: Type.Object({
                service: Type.Unsafe({ type: "string", enum: [...SERVICES], description: "netflix or hotstar (JioHotstar)" }),
                title: Type.String({ description: "Movie or show title only, e.g. 'Special Ops', or the teams for a live match, e.g. 'India vs Sri Lanka'.", maxLength: 120 }),
                season: Type.Optional(Type.Integer({ minimum: 1, maximum: 99, description: "Season number, only if the user gave one." })),
                episode: Type.Optional(Type.Integer({ minimum: 1, maximum: 999, description: "Episode number, only if the user gave one." })),
                start_at: Type.Optional(Type.String({ maxLength: 40, description: "Only if the user asked for a start time: '10 min' or '1:05:00'. Use '0 sec' for from the beginning." })),
            }),
            async execute({ service, title, season, episode, start_at }, config, context) {
                useCountry(config.country);
                context.signal?.throwIfAborted();
                const parsed = parseQuery(clean(title));
                if (parsed.title.length < 2)
                    throw new Error("Title is too short.");
                const startAt = start_at ? parseTime(start_at) : undefined;
                const name = SERVICE_NAMES[service];
                let match;
                try {
                    const find = service === "hotstar" ? findOnHotstar : findTitle.bind(null, "netflix");
                    match = await find(parsed.title, season ?? parsed.season, episode ?? parsed.episode, context.signal);
                }
                catch (err) {
                    context.signal?.throwIfAborted();
                    const search = service === "netflix"
                        ? `https://www.netflix.com/search?q=${encodeURIComponent(parsed.title)}`
                        : hotstarUrl(config.hotstarSearchUrl, parsed.title);
                    await openInBrave(search);
                    const why = err instanceof NotOnService ? err.message : "The title lookup did not work.";
                    return `Nothing is playing. ${why} Opened the ${name} search page on the PC instead.`;
                }
                context.signal?.throwIfAborted();
                return playStreaming(service, match, startAt, context.signal);
            },
        }),
        tool({
            name: "play_spotify",
            label: "Play on Spotify",
            description: "Find a song, artist, album or playlist on Spotify and play it. Use for every request that names music, such as 'play Ashke by Karan Aujla' or 'play some Arijit Singh'. Not for resuming or pausing.",
            optional: true,
            parameters: Type.Object({
                query: Type.String({ description: "The song and artist, or the artist, album or playlist name, e.g. 'Ashke Karan Aujla'.", maxLength: 120 }),
                kind: Type.Optional(Type.Unsafe({ type: "string", enum: [...KINDS], description: "Only if the user said song, album or playlist, or asked for an artist's music." })),
                queue: Type.Optional(Type.Boolean({ description: "true only if the user asked to add the song to the queue or play it next." })),
            }),
            async execute({ query, kind, queue }, _config, context) {
                context.signal?.throwIfAborted();
                const q = clean(query);
                if (q.length < 2)
                    throw new Error("Search text is too short.");
                return playMusic(q, kind, queue === true, context.signal);
            },
        }),
        tool({
            name: "play_link",
            label: "Play a Link",
            description: "Play a link the user sent, from Spotify, YouTube, Netflix, JioHotstar, FanCode, Prime Video, SonyLIV or ZEE5. Videos open in Brave in full screen. Use whenever the message contains a link.",
            optional: true,
            parameters: Type.Object({
                url: Type.String({ description: "The link exactly as the user sent it.", maxLength: 2000 }),
            }),
            async execute({ url }, _config, context) {
                context.signal?.throwIfAborted();
                return playLink(url, context.signal);
            },
        }),
    ],
});
