// Finds a movie or show on Netflix / JioHotstar and returns a direct watch link.
// Titles come from JustWatch's public catalogue; no streaming account details are used here.

import { netflixEpisodes } from "./netflix.js";

export type Service = "netflix" | "hotstar";
export const SERVICE_NAMES: Record<Service, string> = { netflix: "Netflix", hotstar: "JioHotstar" };

const JUSTWATCH = "https://apis.justwatch.com/graphql";
const OFFERS = `offers(country: $country, platform: WEB) { standardWebURL package { clearName } }`;
const SEARCH = `query S($q: String!, $country: Country!) { popularTitles(country: $country, first: 10, filter: {searchQuery: $q}) { edges { node {
  id objectType content(country: $country, language: "en") { title originalReleaseYear } ${OFFERS} } } } }`;
const EPISODES = `query E($id: ID!, $country: Country!) { node(id: $id) { ... on Show { seasons { episodes {
  content(country: $country, language: "en") { seasonNumber episodeNumber title } ${OFFERS} } } } } }`;

let country = "IN";
/** Two-letter country whose catalogue is searched. */
export function useCountry(code: string | undefined): void {
  country = /^[a-z]{2}$/i.test(code ?? "") ? code!.toUpperCase() : "IN";
}
export const countryCode = () => country;

type Offer = { standardWebURL: string; package: { clearName: string } };
type Title = {
  id: string;
  objectType: string;
  content: { title: string; originalReleaseYear: number | null };
  offers: Offer[];
};
type Episode = { content: { seasonNumber: number; episodeNumber: number; title: string }; offers: Offer[] };

/** resume: the link is a show page, and the Brave extension continues from there. firstId: its first episode.
    lateEpisode: Netflix's public list stops at 10 a season, so the open tab must look this one up. */
export type Match = { url: string; label: string; note: string; resume?: boolean; show?: string; firstId?: string; lateEpisode?: { season?: number; episode?: number } };
export class NotOnService extends Error {}

async function gql<T>(query: string, variables: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const res = await fetch(JUSTWATCH, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0" },
    body: JSON.stringify({ query, variables: { ...variables, country } }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`Title lookup failed (HTTP ${res.status}).`);
  const body = (await res.json()) as { data?: T; errors?: unknown };
  if (!body.data) throw new Error("Title lookup failed.");
  return body.data;
}

/** Pulls "season 2 episode 3" / "S2E3" and "on Netflix" out of the text the model passed as the title. */
export function parseQuery(text: string): { title: string; season?: number; episode?: number } {
  let title = text;
  let season: number | undefined;
  let episode: number | undefined;
  const take = (re: RegExp, set: (m: RegExpMatchArray) => void) => {
    const m = title.match(re);
    if (m) {
      set(m);
      title = title.replace(re, " ");
    }
  };
  take(/\bs(\d{1,2})\s*e(\d{1,3})\b/i, (m) => { season = +m[1]; episode = +m[2]; });
  take(/\bseason\s*(\d{1,2})\b/i, (m) => { season = +m[1]; });
  take(/\bepisode\s*(\d{1,3})\b/i, (m) => { episode = +m[1]; });
  title = title
    .replace(/\s+on\s+(netflix|jio\s?hotstar|hotstar|disney\+?\s?hotstar)\s*$/i, " ")
    .replace(/[\s,:-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return { title, season, episode };
}

const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** 3 = same title, 2 = title starts with the request, 1 = close spelling or partial, 0 = a different title. */
export function matchScore(query: string, title: string): number {
  const q = squash(query);
  const t = squash(title);
  if (!q || !t) return 0;
  if (q === t) return 3;
  if (q.length >= 4 && t.startsWith(q)) return 2;
  if (q.length >= 4 && t.includes(q)) return 1;
  return 1 - distance(q, t) / Math.max(q.length, t.length) >= 0.75 ? 1 : 0;
}

/** Turns a catalogue link into a watch link, or null when it is not a link for that service. */
export function watchUrl(service: Service, link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (service === "netflix") {
    const id = /(^|\.)netflix\.com$/.test(url.hostname) && url.pathname.match(/\/(?:title|watch)\/(\d+)/)?.[1];
    return id ? `https://www.netflix.com/watch/${id}` : null;
  }
  const id = /(^|\.)(jio)?hotstar\.com$/.test(url.hostname) && url.pathname.match(/\/(\d{6,})(?:\/watch)?\/?$/)?.[1];
  // hotstar.com redirects this short form to the full movie or episode page.
  return id ? `https://www.hotstar.com/in/${id}/watch` : null;
}

function links(service: Service, offers: Offer[] | undefined): string[] {
  return (offers ?? []).map((o) => watchUrl(service, o.standardWebURL)).filter((u): u is string => u !== null);
}

export async function findTitle(
  service: Service,
  title: string,
  season?: number,
  episode?: number,
  signal?: AbortSignal,
): Promise<Match> {
  const name = SERVICE_NAMES[service];
  const data = await gql<{ popularTitles: { edges: { node: Title }[] } }>(SEARCH, { q: title }, signal);
  const candidates = data.popularTitles.edges
    .map(({ node }, rank) => ({ node, rank, score: matchScore(title, node.content.title) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.rank - b.rank);
  const hit = candidates.find((c) => links(service, c.node.offers).length > 0)?.node;
  if (!hit) {
    const other: Service = service === "netflix" ? "hotstar" : "netflix";
    const elsewhere = candidates.find((c) => links(other, c.node.offers).length > 0)?.node;
    throw new NotOnService(
      `"${title}" was not found on ${name} (${country}).` +
        (elsewhere ? ` "${elsewhere.content.title}" is on ${SERVICE_NAMES[other]}.` : ""),
    );
  }

  const year = hit.content.originalReleaseYear;
  const label = `${hit.content.title}${year ? ` (${year})` : ""}`;
  if (hit.objectType !== "SHOW") return { url: links(service, hit.offers)[0], label, note: "" };

  const show = await gql<{ node: { seasons?: { episodes: Episode[] }[] } }>(EPISODES, { id: hit.id }, signal);
  const episodes = (show.node.seasons ?? [])
    .flatMap((s) => s.episodes)
    .filter((e) => links(service, e.offers).length > 0)
    .sort((a, b) => a.content.seasonNumber - b.content.seasonNumber || a.content.episodeNumber - b.content.episodeNumber);

  if (service === "netflix") {
    // Netflix links are per show, and Netflix resumes where the profile left off.
    // A show can have several ids; the one covering the most episodes is the main one.
    const count = new Map<string, number>();
    for (const u of episodes.flatMap((e) => links(service, e.offers))) count.set(u, (count.get(u) ?? 0) + 1);
    const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? links(service, hit.offers)[0];
    if (season === undefined && episode === undefined) {
      return { url: best, label, note: "Netflix continues from where the profile left off." };
    }
    const list = await netflixEpisodes(best.split("/").pop()!, signal);
    const pick = list.find((e) => (season === undefined || e.season === season) && (episode === undefined || e.episode === episode));
    if (pick) {
      return {
        url: `https://www.netflix.com/watch/${pick.id}`,
        label: `${label}, season ${pick.season} episode ${pick.episode}: ${pick.title.trim()}`,
        note: "",
      };
    }
    const listed = list.filter((e) => e.season === (season ?? 1)).length;
    if (listed === 10 && (episode ?? 0) > 10) return { url: best, label, note: "", lateEpisode: { season: season ?? 1, episode } };
    throw new NotOnService(`That episode of "${hit.content.title}" was not found on ${name}.`);
  }

  if (episodes.length === 0) return { url: links(service, hit.offers)[0], label, note: "" };
  const wanted = episodes.find(
    (e) =>
      (season === undefined || e.content.seasonNumber === season) &&
      (episode === undefined || e.content.episodeNumber === episode),
  );
  if (!wanted) throw new NotOnService(`That episode of "${hit.content.title}" was not found on ${name}.`);
  const { seasonNumber: s, episodeNumber: n, title: epTitle } = wanted.content;
  return { url: links(service, wanted.offers)[0], label: `${label}, season ${s} episode ${n}: ${epTitle}`, note: "", show: hit.content.title };
}
