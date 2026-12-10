import { env } from "./env";

/** Cap for a normal user's playlist. */
export const PLAYLIST_SONG_LIMIT = 50;

/** Cap for playlists owned by the site owner (curated playlists). */
export const OWNER_PLAYLIST_SONG_LIMIT = 200;

/**
 * Max song ids accepted in one add/remove request. Matches the UI selection
 * cap (25 per selection) — it is an input limit, not a playlist size limit.
 */
export const MAX_PLAYLIST_BATCH_SIZE = 25;

/** Owner-owned playlists are allowed to grow larger than user playlists. */
export const getPlaylistSongLimit = (ownerId: string): number =>
  ownerId.toLowerCase() === env.OWNER_MONGOOSE_ID.toLowerCase()
    ? OWNER_PLAYLIST_SONG_LIMIT
    : PLAYLIST_SONG_LIMIT;
