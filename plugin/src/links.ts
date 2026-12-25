// Turns a pasted link into something Openclaw can play. Only the sites listed here are opened.
export type Link =
  | { site: "spotify"; item: string }
  | { site: "youtube"; url: string; playlist?: string }
  | { site: "netflix" | "hotstar"; url: string; resume?: boolean }
  | { site: "other"; name: string; url: string };

const OTHER_SITES: Record<string, string> = {
  "fancode.com": "FanCode",
  "primevideo.com": "Prime Video",
  "sonyliv.com": "SonyLIV",
  "zee5.com": "ZEE5",
};
const onSite = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

/** Links are often pasted inside a sentence, or without https://. */
export function linkIn(text: string): string {
  const uri = text.match(/\bspotify:(track|album|artist|playlist|episode|show):[A-Za-z0-9]+/);
  if (uri) return uri[0];
  const url = text.match(/https?:\/\/[^\s<>"']+/i)?.[0] ?? text.match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"']+/i)?.[0];
  if (!url) throw new Error("There is no link in that message.");
  return url.replace(/[).,!?\]]+$/, "").replace(/^(?!https?:)/i, "https://").replace(/^http:/i, "https:");
}

export function readLink(text: string): Link {
  const link = linkIn(text);
  if (link.startsWith("spotify:")) return { site: "spotify", item: link };
  const url = new URL(link);
  if (url.username || url.password || url.port) throw new Error("That link has an unusual address, so it was not opened.");
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (host === "open.spotify.com") {
    const m = path.match(/^\/(?:intl-[a-z-]+\/)?(track|album|artist|playlist|episode|show)\/([A-Za-z0-9]+)/);
    if (!m) throw new Error("That Spotify link is not a song, album, artist, playlist or podcast.");
    return { site: "spotify", item: `spotify:${m[1]}:${m[2]}` };
  }
  if (host === "youtu.be" || onSite(host, "youtube.com")) {
    const id = host === "youtu.be" ? path.slice(1).split("/")[0] : url.searchParams.get("v") ?? path.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
    const list = url.searchParams.get("list")?.match(/^[A-Za-z0-9_-]+$/)?.[0];
    if (!id && list) return { site: "youtube", url: "", playlist: list };
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("That YouTube link is not a video or a playlist.");
    const out = new URL(`https://www.youtube.com/watch?v=${id}&autoplay=1`);
    if (list) out.searchParams.set("list", list);
    const t = (url.searchParams.get("t") ?? url.searchParams.get("start"))?.match(/^(\d+[hms]?)+$/)?.[0];
    if (t) out.searchParams.set("t", t);
    return { site: "youtube", url: out.toString() };
  }
  if (onSite(host, "netflix.com")) {
    const id = path.match(/\/(?:title|watch)\/(\d+)/)?.[1] ?? url.searchParams.get("jbv")?.match(/^\d+$/)?.[0];
    if (!id) throw new Error("That Netflix link is not a movie or show.");
    const t = url.searchParams.get("t")?.match(/^\d+$/)?.[0];
    return { site: "netflix", url: `https://www.netflix.com/watch/${id}${t ? `?t=${t}` : ""}` };
  }
  if (onSite(host, "hotstar.com") || onSite(host, "jiohotstar.com")) {
    const clean = path.replace(/\/+$/, "").replace(/^\/(?!in\/)/, "/in/");
    const show = /^\/in\/shows\/[^/]+\/\d+$/.test(clean);
    if (!show && !/\/\d+(\/|$)/.test(clean)) throw new Error("That Hotstar link is not a video, match or show.");
    return { site: "hotstar", url: `https://www.hotstar.com${clean}${show || clean.endsWith("/watch") ? "" : "/watch"}`, ...(show && { resume: true }) };
  }
  const other = Object.keys(OTHER_SITES).find((s) => onSite(host, s));
  if (other) return { site: "other", name: OTHER_SITES[other], url: url.toString() };
  throw new Error(`Links to ${host} are not on the list of sites Openclaw plays.`);
}

/** Spotify's short share links only redirect; follow them and nothing else. */
export async function expandLink(text: string, signal?: AbortSignal): Promise<string> {
  const link = linkIn(text);
  if (link.startsWith("spotify:") || new URL(link).hostname !== "spotify.link") return link;
  const res = await fetch(link, { redirect: "manual", signal: signal ?? AbortSignal.timeout(10_000) });
  return res.headers.get("location") ?? link;
}
