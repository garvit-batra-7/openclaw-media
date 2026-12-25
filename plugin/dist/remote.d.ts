export declare const PORT = 18797;
export type PlayerState = {
    tab: number;
    url: string;
    title: string;
    playing: boolean;
    visible: boolean;
    busy: boolean;
    position: number;
    duration: number | null;
    live: boolean;
};
export type Command = {
    action: "status" | "skip";
} | {
    action: "seek_by" | "seek_to";
    seconds: number;
} | {
    action: "open";
    url: string;
} | {
    action: "netflix_episode";
    season?: number;
    episode?: number;
    offset?: number;
};
export type Reply = {
    ok: boolean;
    error?: string;
    label?: string;
    state?: PlayerState;
};
export declare class NoPlayer extends Error {
}
/** Commands run one at a time, because they share the port. */
export declare function sendToPlayer(command: Command, signal?: AbortSignal, accept?: (s: PlayerState) => boolean, waitMs?: number): Promise<Reply>;
/** "10 min", "1h 5m", "90 sec", "1:02:30" or "12:30" in seconds. A bare number is refused because its unit is unclear. */
export declare function parseTime(text: string): number;
export declare function clock(seconds: number): string;
