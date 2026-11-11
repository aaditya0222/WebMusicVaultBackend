import { Router } from "express";
const router = Router();
import { upload, uploadCoverImage } from "../middlewares/multer.middleware";

import {
  uploadSong,
  getSongById,
  deleteSongById,
  getRandomSong,
  updateRequiredFieldsOfSong,
  getSongsOrSearchSongs,
  getSongsByIds,
  getAllSongIds,
  getPinnedSongs,
  setPinSong,
} from "../controllers/song.controller";
import {
  idParamSchema,
  updateSongSchema,
  uploadSongSchema,
  getSongsByIdsSchema,
} from "../schemas/song.schema";
import { validate } from "../middlewares/validate.middleware";
import {
  authMiddleware,
  authMiddlewareNotStrict,
} from "../middlewares/auth.middleware";
import { uploadLimiter } from "../services/song.services";
import { rateLimiter } from "../middlewares/ratelimiter.middleware";

//Upload song
router.post(
  "/",
  uploadLimiter,
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  // upload.array("songs", 3),
  upload.fields([
    { name: "song", maxCount: 1 },
    { name: "coverImage", maxCount: 1 },
  ]),
  validate(uploadSongSchema),
  uploadSong,
);
//Get songs for main page and for searching songs
router.get(
  "/",
  rateLimiter({ max: 60, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  getSongsOrSearchSongs,
);
//Get random songs for shuffle play
router.get(
  "/random/:count",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  getRandomSong,
);

//Get pinned songs for the current user
router.get(
  "/pinned",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  getPinnedSongs,
);
router.put(
  "/:id/pin",
  rateLimiter({ max: 20, windowMs: 60 * 1000 }),
  authMiddleware,
  setPinSong(true),
);
router.delete(
  "/:id/pin",
  rateLimiter({ max: 20, windowMs: 60 * 1000 }),
  authMiddleware,
  setPinSong(false),
);
router.post(
  "/by-ids",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  validate(getSongsByIdsSchema),
  getSongsByIds,
);

router.get(
  "/ids",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  getAllSongIds,
);

//Get song by id
router.get(
  "/:id",
  rateLimiter({ max: 60, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  validate(idParamSchema),
  getSongById,
);
//Delete song by id
router.delete(
  "/:id",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(idParamSchema),
  deleteSongById,
);
//Update song by id
router.patch(
  "/:id",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  uploadCoverImage.single("coverImage"),
  validate(updateSongSchema),
  updateRequiredFieldsOfSong,
);

export default router;
