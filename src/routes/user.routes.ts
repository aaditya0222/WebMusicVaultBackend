import { Router } from "express";
import { authMiddleware } from "../middlewares/auth.middleware";
import { validate } from "../middlewares/validate.middleware";
import { getUserProfile, updateUser } from "../controllers/user.controller";
import {
  changePassword,
  checkPassword,
  changeEmail,
} from "../controllers/auth.controller";
import { updateUserSchema } from "../schemas/user.schema";
import {
  checkPasswordSchema,
  changePasswordSchema,
  changeEmailSchema,
} from "../schemas/user.schema";
import { uploadAvatar } from "../middlewares/avatar.middleware";
import { rateLimiter } from "../middlewares/ratelimiter.middleware";

const router = Router();

//Get user profile and details
router.get(
  "/me",
  rateLimiter({ max: 60, windowMs: 60 * 1000 }),
  authMiddleware,
  getUserProfile,
);
//Update user profile details (displayName, username, avatar)
router.put(
  "/update",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  uploadAvatar.single("avatar"),
  validate(updateUserSchema),
  updateUser,
);
//Change password (requires current password + OTP verification)
router.put(
  "/change-password",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(changePasswordSchema),
  changePassword,
);
//Check password
router.post(
  "/check-password",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(checkPasswordSchema),
  checkPassword,
);
//Change email (requires OTP verification)
router.put(
  "/change-email",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  authMiddleware,
  validate(changeEmailSchema),
  changeEmail,
);

export default router;
