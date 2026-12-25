export type Link = {
    site: "spotify";
    item: string;
} | {
    site: "youtube";
    url: string;
    playlist?: string;
} | {
    site: "netflix" | "hotstar";
    url: string;
    resume?: boolean;
} | {
    site: "other";
    name: string;
    url: string;
};
/** Links are often pasted inside a sentence, or without https://. */
export declare function linkIn(text: string): string;
export declare function readLink(text: string): Link;
/** Spotify's short share links only redirect; follow them and nothing else. */
export declare function expandLink(text: string, signal?: AbortSignal): Promise<string>;
