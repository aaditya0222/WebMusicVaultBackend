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

const router = Router();

//Get user profile and details
router.get("/me", authMiddleware, getUserProfile);
//Update user profile details (displayName, username, avatar)
router.put(
  "/update",
  authMiddleware,
  uploadAvatar.single("avatar"),
  validate(updateUserSchema),
  updateUser,
);
//Change password (requires current password + OTP verification)
router.put(
  "/change-password",
  authMiddleware,
  validate(changePasswordSchema),
  changePassword,
);
//Check password
router.post(
  "/check-password",
  authMiddleware,
  validate(checkPasswordSchema),
  checkPassword,
);
//Change email (requires OTP verification)
router.put(
  "/change-email",
  authMiddleware,
  validate(changeEmailSchema),
  changeEmail,
);

export default router;
