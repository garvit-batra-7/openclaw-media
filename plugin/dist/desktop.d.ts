export declare const PLAYERCTL = "playerctl";
/** Full path of the first of these programs that is installed. */
export declare function program(...names: string[]): string;
export declare const sleep: (ms: number) => Promise<unknown>;
export declare function desktopEnv(): NodeJS.ProcessEnv;
export declare function sh(file: string, args: string[], timeoutMs: number): Promise<string>;
export declare function openInBrave(url: string): Promise<void>;
export declare function clean(text: string, max?: number): string;
export declare function pauseAllMedia(): Promise<void>;
/** Title of the video Brave played last, also while it is paused. */
export declare function braveMediaTitle(): Promise<string>;
export declare function bravePlaying(): Promise<string | undefined>;
/** Everything was paused before opening, so a playing Brave session means the new video started. */
export declare function waitForBravePlaying(signal: AbortSignal | undefined, timeoutMs: number): Promise<boolean>;
/** Presses f in the Brave window whose title matches, unless it is already full screen. Without a pattern, uses the Brave window in front. */
export declare function fullscreenBrave(title?: string, attempts?: number): Promise<boolean>;
