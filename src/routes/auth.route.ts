import { Router } from "express";
import { env } from "../config/env";
import {
  register,
  login,
  logout,
  suggestUsername,
  verifyUsername,
  setPassword,
  refreshAccessToken,
  oauthLogin,
  sendOtp,
  verifyEmail,
  exchangeOauthCode,
} from "../controllers/auth.controller";
import {
  registerSchema,
  loginSchema,
  suggestUsernameSchema,
  setPasswordSchema,
  sendOtpSchema,
  verifyEmailSchema,
} from "../schemas/user.schema";
import { validate } from "../middlewares/validate.middleware";
import { rateLimiter } from "../middlewares/ratelimiter.middleware";
import { authMiddleware } from "../middlewares/auth.middleware";
import passport from "passport";

const router = Router();

//Register
router.post(
  "/signup",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  validate(registerSchema),
  register,
);
router.post(
  "/username-suggestions",
  rateLimiter({ max: 60, windowMs: 60 * 1000 }),
  validate(suggestUsernameSchema),
  suggestUsername,
);
router.post(
  "/verify-username",
  rateLimiter({ max: 60, windowMs: 60 * 1000 }),
  verifyUsername,
);
router.post(
  "/set-password",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  validate(setPasswordSchema),
  setPassword,
);
//Login
router.post(
  "/login",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  validate(loginSchema),
  login,
);

//Oauth login

router.get(
  "/google",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  passport.authenticate("google", { scope: ["profile", "email"] }),
);
router.get(
  "/google/callback",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  passport.authenticate("google", {
    session: false,
    failureRedirect: `${env.FRONTEND_URL}?auth=error`,
  }),
  oauthLogin,
);
router.get(
  "/exchange-code",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  exchangeOauthCode,
);

//Email verification
router.post(
  "/request-otp",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  validate(sendOtpSchema),
  sendOtp,
);
router.post(
  "/verify-email",
  rateLimiter({ max: 10, windowMs: 60 * 1000 }),
  validate(verifyEmailSchema),
  verifyEmail,
);
// router.post("/resend-otp", validate(sendOtpSchema), sendOtp);

//Refresh token
router.get(
  "/refresh-token",
  rateLimiter({ max: 30, windowMs: 60 * 1000 }),
  refreshAccessToken,
);

//logout
router.get(
  "/logout",
  rateLimiter({ max: 20, windowMs: 60 * 1000 }),
  authMiddleware,
  logout,
);

export default router;
