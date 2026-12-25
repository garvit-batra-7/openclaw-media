export type Service = "netflix" | "hotstar";
export declare const SERVICE_NAMES: Record<Service, string>;
/** Two-letter country whose catalogue is searched. */
export declare function useCountry(code: string | undefined): void;
export declare const countryCode: () => string;
/** resume: the link is a show page, and the Brave extension continues from there. firstId: its first episode.
    lateEpisode: Netflix's public list stops at 10 a season, so the open tab must look this one up. */
export type Match = {
    url: string;
    label: string;
    note: string;
    resume?: boolean;
    show?: string;
    firstId?: string;
    lateEpisode?: {
        season?: number;
        episode?: number;
    };
};
export declare class NotOnService extends Error {
}
/** Pulls "season 2 episode 3" / "S2E3" and "on Netflix" out of the text the model passed as the title. */
export declare function parseQuery(text: string): {
    title: string;
    season?: number;
    episode?: number;
};
/** 3 = same title, 2 = title starts with the request, 1 = close spelling or partial, 0 = a different title. */
export declare function matchScore(query: string, title: string): number;
/** Turns a catalogue link into a watch link, or null when it is not a link for that service. */
export declare function watchUrl(service: Service, link: string): string | null;
export declare function findTitle(service: Service, title: string, season?: number, episode?: number, signal?: AbortSignal): Promise<Match>;
