export type NetflixEpisode = {
    season: number;
    episode: number;
    id: string;
    title: string;
};
export declare function episodesIn(html: string): NetflixEpisode[];
/** id may be a show or one of its episodes. */
export declare function netflixEpisodes(id: string, signal?: AbortSignal): Promise<NetflixEpisode[]>;
