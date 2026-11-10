import { Router } from "express";
import { toggleSongLike, getLikedSongs } from "../controllers/like.controller";
import { validate } from "../middlewares/validate.middleware";
import { likeSongSchema, getLikedSongsSchema } from "../schemas/like.schema";
import { authMiddleware, authMiddlewareNotStrict } from "../middlewares/auth.middleware";
import { rateLimiter } from "../middlewares/ratelimiter.middleware";

const router = Router();

router.post(
  "/:id/toggle",
  rateLimiter({ max: 20, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(likeSongSchema),
  toggleSongLike,
);

router.get(
  "/:userId",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  authMiddlewareNotStrict,
  validate(getLikedSongsSchema),
  getLikedSongs,
);

export default router;
