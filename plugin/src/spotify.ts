// Finds music on Spotify and plays it on this computer, starting the Spotify app when it is closed.
import { spawn } from "node:child_process";
import { hostname } from "node:os";
import { clean, desktopEnv, pauseAllMedia, PLAYERCTL, program, sh, sleep } from "./desktop.js";

export const KINDS = ["song", "artist", "album", "playlist"] as const;
export type Kind = (typeof KINDS)[number];

type Item = { uri: string; name: string; artists?: string[]; is_playable?: boolean; owner?: string };
type Device = { id: string; name: string; type: string };

const spogo = (args: string[]) => sh("spogo", ["--engine", "web", "--auth", "oauth", "--no-input", ...args], 20_000);

async function spogoItems(args: string[]): Promise<Item[]> {
  const parsed = JSON.parse(await spogo([...args, "--json"])) as { items?: Item[] } | Item[];
  return Array.isArray(parsed) ? parsed : parsed.items ?? [];
}

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
const same = (a: string, b: string) => words(a).join("") === words(b).join("");

/** The result that covers most of the requested words; Spotify's own order decides ties. */
export function bestItem(query: string, items: Item[]): Item | undefined {
  const wanted = words(query).filter((w) => !["by", "the", "song", "from"].includes(w));
  const scored = items
    .filter((i) => i.is_playable !== false)
    .map((item, rank) => {
      const have = new Set(words(`${item.name} ${(item.artists ?? []).join(" ")} ${item.owner ?? ""}`));
      return { item, rank, score: wanted.filter((w) => have.has(w)).length };
    })
    .sort((a, b) => b.score - a.score || a.rank - b.rank);
  // Spotify always returns something, so a result that shares no word with the request is not a match.
  return scored[0]?.score ? scored[0].item : undefined;
}

export async function findMusic(query: string, kind?: Kind): Promise<{ item: Item; kind: Kind }> {
  const q = query.replace(/\s+on\s+spotify\s*$/i, "").trim();
  const search = (type: string) => spogoItems(["search", type, q.replace(/\s+by\s+/i, " "), "--limit", "10"]);
  if (kind === "playlist") {
    const mine = await spogoItems(["library", "playlists", "list"]).catch(() => []);
    const own = mine.find((p) => same(p.name, q)) ?? mine.find((p) => same(p.name, q.replace(/\bplaylist\b/i, "")));
    const item = own ?? bestItem(q, await search("playlist"));
    if (item) return { item, kind };
  } else if (kind === "album" || kind === "artist") {
    const found = await search(kind);
    const item = found.find((i) => same(i.name, q)) ?? bestItem(q, found);
    if (item) return { item, kind };
  } else {
    // "Play Arijit Singh" means the artist, not a song that happens to match.
    const [tracks, artists] = await Promise.all([search("track"), kind ? [] : search("artist").catch(() => [])]);
    // Many song titles are also the name of some unknown artist, so the top songs must be by them.
    const artist = artists.find((a) => same(a.name, q));
    const theirs = tracks.slice(0, 5).filter((t) => t.artists?.some((n) => same(n, q))).length;
    if (artist && theirs >= 3) return { item: artist, kind: "artist" };
    const item = bestItem(q, tracks);
    if (item) return { item, kind: "song" };
  }
  throw new Error(`Nothing on Spotify matched "${q}".`);
}

async function thisDevice(): Promise<Device | undefined> {
  const parsed = JSON.parse(await spogo(["device", "list", "--json"])) as Device[] | { devices?: Device[] };
  const devices = Array.isArray(parsed) ? parsed : parsed.devices ?? [];
  return devices.find((d) => d.name.toLowerCase() === hostname().toLowerCase()) ?? devices.find((d) => /computer/i.test(d.type));
}

/** Starts the Spotify app if needed and waits until Spotify can play on this computer. */
export async function readyDevice(signal?: AbortSignal): Promise<Device> {
  let device = await thisDevice().catch(() => undefined);
  if (device) return device;
  const running = (await sh(PLAYERCTL, ["-l"], 5_000).catch(() => "")).split("\n").includes("spotify");
  if (!running) {
    const child = spawn(program("spotify"), [], { env: desktopEnv(), detached: true, stdio: "ignore" });
    child.once("error", () => undefined);
    child.unref();
  }
  for (let i = 0; i < 15; i++) {
    await sleep(2_000);
    signal?.throwIfAborted();
    device = await thisDevice().catch(() => undefined);
    if (device) return device;
  }
  throw new Error("Spotify did not become ready on this computer. It may need a sign-in there.");
}

export async function nowOnSpotify(): Promise<string> {
  return sh(PLAYERCTL, ["-p", "spotify", "metadata", "--format", "{{title}} by {{artist}}"], 5_000).catch(() => "");
}

/** item: a Spotify link or URI. */
export async function playSpotifyItem(item: string, signal?: AbortSignal): Promise<string> {
  const device = await readyDevice(signal);
  signal?.throwIfAborted();
  await pauseAllMedia();
  const before = await nowOnSpotify();
  await spogo(["--device", device.id, "play", item]);
  // Report what the app really plays, once it has changed over.
  for (let i = 0; i < 8; i++) {
    await sleep(1_000);
    const status = await sh(PLAYERCTL, ["-p", "spotify", "status"], 5_000).catch(() => "");
    const now = await nowOnSpotify();
    if (status === "Playing" && now && (now !== before || i >= 4)) return clean(now, 160);
  }
  throw new Error("Spotify accepted the request but did not start playing.");
}

export async function playMusic(query: string, kind: Kind | undefined, queue: boolean, signal?: AbortSignal): Promise<string> {
  const found = await findMusic(query, kind);
  const by = found.item.artists?.length ? ` by ${found.item.artists.join(", ")}` : "";
  const label = clean(`${found.item.name}${by}`, 160);
  if (queue) {
    if (found.kind !== "song") throw new Error("Only songs can be added to the queue.");
    const device = await readyDevice(signal);
    await spogo(["--device", device.id, "queue", "add", found.item.uri]);
    return `Added to the Spotify queue: ${label}.`;
  }
  const now = await playSpotifyItem(found.item.uri, signal);
  return found.kind === "song" ? `Playing on Spotify: ${now}.` : `Playing the ${found.kind} ${label} on Spotify, starting with ${now}.`;
}
