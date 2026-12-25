// Reads JioHotstar's public search and sports pages. They are built by JavaScript,
// so they are read with an invisible browser window that uses an empty, throwaway profile.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { program } from "./desktop.js";
import { matchScore, type Match } from "./streaming.js";

const run = promisify(execFile);
const BROWSERS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "brave"];
const SPORTS_PAGE = "https://www.hotstar.com/in/sports";
const SEARCH_PAGE = "https://www.hotstar.com/in/explore?search_query=";
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

const TEAMS: Record<string, string> = {
  ind: "india", sl: "sri lanka", aus: "australia", eng: "england", pak: "pakistan", nz: "new zealand",
  sa: "south africa", rsa: "south africa", wi: "west indies", ban: "bangladesh", afg: "afghanistan",
  zim: "zimbabwe", ire: "ireland", csk: "chennai super kings", mi: "mumbai indians",
  rcb: "royal challengers", kkr: "kolkata knight riders", srh: "sunrisers hyderabad", dc: "delhi capitals",
  pbks: "punjab kings", rr: "rajasthan royals", gt: "gujarat titans", lsg: "lucknow super giants",
};
const FILLER = new Set(["live", "match", "game", "the", "a", "today", "todays", "s", "vs", "v", "versus", "stream", "streaming", "play", "on", "of", "and", "hotstar", "jiohotstar"]);

export type LiveMatch = { url: string; label: string; words: string[] };

export function looksLikeMatch(query: string): boolean {
  return /\b(vs?|versus|live|match|game)\b/i.test(query);
}

export function liveMatchesIn(html: string): LiveMatch[] {
  const found = new Map<string, LiveMatch>();
  for (const m of html.matchAll(/\/in\/sports\/([a-z0-9-]+)\/([a-z0-9-]+)\/(\d{6,})\/video\/live\/watch/g)) {
    const [path, sport, slug, id] = m;
    const label = slug.split("-").map((w) => (w === "vs" ? w : w[0].toUpperCase() + w.slice(1))).join(" ");
    found.set(id, { url: `https://www.hotstar.com${path}`, label, words: [sport, ...slug.split("-")] });
  }
  return [...found.values()];
}

export function pickLiveMatch(query: string, matches: LiveMatch[]): LiveMatch | undefined {
  const wanted = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))
    .flatMap((w) => (TEAMS[w] ?? w).split(" "));
  return matches.find((m) => wanted.every((w) => m.words.includes(w)));
}

async function readPage(url: string, signal?: AbortSignal): Promise<string> {
  const profile = await mkdtemp(join(tmpdir(), "openclaw-live-"));
  try {
    const { stdout } = await run(
      program(...BROWSERS),
      ["--headless=new", "--disable-gpu", "--no-first-run", "--window-size=1400,3000", `--user-data-dir=${profile}`,
        `--user-agent=${USER_AGENT}`, "--timeout=12000", "--dump-dom", url],
      { timeout: 30_000, maxBuffer: 20_000_000, signal },
    );
    return stdout;
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
}

export async function findLiveMatch(query: string, signal?: AbortSignal): Promise<Match | undefined> {
  const hit = pickLiveMatch(query, liveMatchesIn(await readPage(SPORTS_PAGE, signal)));
  return hit && { url: hit.url, label: `${hit.label} (live)`, note: "" };
}

export type HotstarTitle = { kind: "shows" | "movies"; name: string; url: string };

export function titlesIn(html: string): HotstarTitle[] {
  const found = new Map<string, HotstarTitle>();
  for (const [path, kind, slug] of html.matchAll(/\/in\/(shows|movies)\/([a-z0-9-]+)\/\d+(?=["?])/g)) {
    found.set(path, { kind: kind as HotstarTitle["kind"], name: slug.replace(/-/g, " "), url: `https://www.hotstar.com${path}` });
  }
  return [...found.values()];
}

/** Hotstar's own search. Returns the best matching show or movie page, or undefined. */
export async function searchHotstar(title: string, signal?: AbortSignal, kind?: HotstarTitle["kind"]): Promise<HotstarTitle | undefined> {
  // The results sometimes finish loading late, so look twice.
  for (let attempt = 0; attempt < 2; attempt++) {
    const best = titlesIn(await readPage(SEARCH_PAGE + encodeURIComponent(title), signal))
      .filter((t) => !kind || t.kind === kind)
      .map((t, rank) => ({ t, rank, score: matchScore(title, t.name) }))
      .filter((c) => c.score >= 2)
      .sort((a, b) => b.score - a.score || a.rank - b.rank)[0];
    if (best) return best.t;
  }
  return undefined;
}
