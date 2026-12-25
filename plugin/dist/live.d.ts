import { type Match } from "./streaming.js";
export type LiveMatch = {
    url: string;
    label: string;
    words: string[];
};
export declare function looksLikeMatch(query: string): boolean;
export declare function liveMatchesIn(html: string): LiveMatch[];
export declare function pickLiveMatch(query: string, matches: LiveMatch[]): LiveMatch | undefined;
export declare function findLiveMatch(query: string, signal?: AbortSignal): Promise<Match | undefined>;
export type HotstarTitle = {
    kind: "shows" | "movies";
    name: string;
    url: string;
};
export declare function titlesIn(html: string): HotstarTitle[];
/** Hotstar's own search. Returns the best matching show or movie page, or undefined. */
export declare function searchHotstar(title: string, signal?: AbortSignal, kind?: HotstarTitle["kind"]): Promise<HotstarTitle | undefined>;
