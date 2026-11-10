import { Router } from "express";
import { getAboutDetails } from "../controllers/index.controller";
import { rateLimiter } from "../middlewares/ratelimiter.middleware";

const router = Router();

router.get("/about", rateLimiter({ max: 60, windowMs: 60 * 1000 }), getAboutDetails);

export default router;
