import { env } from "./env";

/** Cap for a normal user's playlist. */
export const PLAYLIST_SONG_LIMIT = 50;

/** Cap for playlists owned by the site owner (curated playlists). */
export const OWNER_PLAYLIST_SONG_LIMIT = 200;

/**
 * Max song ids accepted in one add request for the site owner. The request is
 * also hard-capped by the zod schema (MAX_PLAYLIST_BATCH_SIZE).
 */
export const MAX_PLAYLIST_BATCH_SIZE = 25;

/** Max song ids a normal user may add in one request (UI selection cap). */
export const USER_PLAYLIST_BATCH_SIZE = 10;

/** True when the given user id belongs to the site owner. */
export const isOwnerId = (userId: string): boolean =>
  userId.toLowerCase() === env.OWNER_MONGOOSE_ID.toLowerCase();

/** Owner-owned playlists are allowed to grow larger than user playlists. */
export const getPlaylistSongLimit = (ownerId: string): number =>
  isOwnerId(ownerId) ? OWNER_PLAYLIST_SONG_LIMIT : PLAYLIST_SONG_LIMIT;

/** Max songs one requester may add at once: 25 for the owner, 10 otherwise. */
export const getPlaylistBatchLimit = (userId: string): number =>
  isOwnerId(userId) ? MAX_PLAYLIST_BATCH_SIZE : USER_PLAYLIST_BATCH_SIZE;

/** Max number of playlists a normal user may create. */
export const PLAYLIST_COUNT_LIMIT = 10;

/** Cap for the site owner's own playlists (curated sets). */
export const OWNER_PLAYLIST_COUNT_LIMIT = 25;

/** Max playlists one user may create: 25 for the owner, 10 otherwise. */
export const getPlaylistCountLimit = (userId: string): number =>
  isOwnerId(userId) ? OWNER_PLAYLIST_COUNT_LIMIT : PLAYLIST_COUNT_LIMIT;
