import { Router } from "express";
import { validate } from "../middlewares/validate.middleware";
import {
  authMiddleware,
  authMiddlewareNotStrict,
} from "../middlewares/auth.middleware";
import {
  addSongs,
  createPlaylist,
  deletePlaylist,
  getMoreDefaultPlaylists,
  getPlaylistIds,
  getPlaylistSongs,
  getPlaylists,
  removeSongs,
  updatePlaylist,
} from "../controllers/playlist.controller";
import {
  createPlaylistSchema,
  modifyPlaylistSongSchema,
  removePlaylistSongSchema,
  getPlaylistSongsSchema,
  getPlaylistIdsSchema,
  updatePlaylistSchema,
  deletePlaylistSchema,
} from "../schemas/playlist.schema";
import { rateLimiter } from "../middlewares/ratelimiter.middleware";

const router = Router();

router.get(
  "/more",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  getMoreDefaultPlaylists,
);

router.get(
  "/:playlistId/ids",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  validate(getPlaylistIdsSchema),
  getPlaylistIds,
);
router.get(
  "/:playlistId",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  validate(getPlaylistSongsSchema),
  getPlaylistSongs,
);
router
  .route("/")
  .get(
    rateLimiter({ max: 30, windowMs: 60 * 1000 }),
    authMiddlewareNotStrict,
    getPlaylists,
  )
  .post(
    rateLimiter({ max: 10, windowMs: 60 * 1000 }),
    authMiddleware,
    validate(createPlaylistSchema),
    createPlaylist,
  );

router.patch(
  "/:playlistId/add",
  rateLimiter({ max: 20, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(modifyPlaylistSongSchema),
  addSongs,
);

router.patch(
  "/:playlistId/remove",
  rateLimiter({ max: 20, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(removePlaylistSongSchema),
  removeSongs,
);

router.put(
  "/:playlistId",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(updatePlaylistSchema),
  updatePlaylist,
);

router.delete(
  "/:playlistId",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(deletePlaylistSchema),
  deletePlaylist,
);

export default router;
