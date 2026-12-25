export declare const KINDS: readonly ["song", "artist", "album", "playlist"];
export type Kind = (typeof KINDS)[number];
type Item = {
    uri: string;
    name: string;
    artists?: string[];
    is_playable?: boolean;
    owner?: string;
};
type Device = {
    id: string;
    name: string;
    type: string;
};
/** The result that covers most of the requested words; Spotify's own order decides ties. */
export declare function bestItem(query: string, items: Item[]): Item | undefined;
export declare function findMusic(query: string, kind?: Kind): Promise<{
    item: Item;
    kind: Kind;
}>;
/** Starts the Spotify app if needed and waits until Spotify can play on this computer. */
export declare function readyDevice(signal?: AbortSignal): Promise<Device>;
export declare function nowOnSpotify(): Promise<string>;
/** item: a Spotify link or URI. */
export declare function playSpotifyItem(item: string, signal?: AbortSignal): Promise<string>;
export declare function playMusic(query: string, kind: Kind | undefined, queue: boolean, signal?: AbortSignal): Promise<string>;
export {};
