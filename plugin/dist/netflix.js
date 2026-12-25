// Reads the episode list from a show's public Netflix page (no sign-in involved).
import { countryCode } from "./streaming.js";
export function episodesIn(html) {
    const text = html.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => /^(22|5c)$/i.test(h) ? `\\u00${h}` : String.fromCharCode(parseInt(h, 16)));
    return text
        .split('"__typename":"Season","episodes"')
        .slice(1)
        .flatMap((block, i) => [...block.matchAll(/"__typename":"Episode","videoId":(\d+),"number":(\d+),.*?"title":("(?:[^"\\]|\\.)*")/g)].map(([, id, n, title]) => ({ season: i + 1, episode: +n, id, title: safeParse(title) })));
}
function safeParse(s) {
    try {
        return JSON.parse(s);
    }
    catch {
        return s.slice(1, -1);
    }
}
/** id may be a show or one of its episodes. */
export async function netflixEpisodes(id, signal) {
    const timeout = AbortSignal.timeout(20_000);
    const res = await fetch(`https://www.netflix.com/${countryCode().toLowerCase()}/title/${id}`, {
        headers: {
            "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
            "accept-language": "en",
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok)
        throw new Error(`Netflix's episode list did not load (HTTP ${res.status}).`);
    return episodesIn(await res.text());
}
