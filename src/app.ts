import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import errorMiddleware from "./middlewares/error.middleware";
import invalidRouteMiddleware from "./middlewares/invalidRoute.middleware";
import indexRouter from "./routes/index.route";
import { env } from "./config/env";
import rateLimit from "express-rate-limit";
import maintenanceMiddleware from "./middlewares/maintenance.middleware";
import { HttpStatus } from "./utils/HttpStatus";
import { ErrorCode } from "./utils/ErrorCode";

const app = express();

const allowedOrigins =
  env.NODE_ENV === "production"
    ? [env.FRONTEND_URL]
    : [
        "http://localhost:5173",
        "http://localhost:5174",
        "https://webmusicvault.vercel.app",
        "http://localhost:3000",
      ];

// Rate-limit responses use the same JSON shape as ApiError so the frontend can
// detect them reliably (plain-text responses used to be unparseable / unstyled).
const rateLimitResponse = (message: string) => ({
  status: HttpStatus.TooManyRequests,
  message,
  code: ErrorCode.RATE_LIMITED,
});

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000,
  message: rateLimitResponse(
    "Too many requests from this IP, please try again after 15 minutes",
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === "production" ? 20 : 1000,
  message: rateLimitResponse(
    "Too many authentication attempts, please try again after 15 minutes",
  ),
  standardHeaders: true,
  legacyHeaders: false,
  // The 20-request budget is reserved for security-sensitive auth calls
  // (login/signup, request-otp, verify-email, set-password, oauth). Cheap
  // session-maintenance routes skip it — refresh happens ~daily per device
  // but logout/username checks are churn that would lock legit users out of
  // *logging in* for 15 min. They still pass through the global limiter.
  skip: (req) =>
    [
      "/refresh-token",
      "/logout",
      "/verify-username",
      "/username-suggestions",
      "/exchange-code",
    ].includes(req.path),
});

// Dedicated limiter for the account-security endpoints (check-password,
// change-password, change-email). These live under /api/v1/user, so without
// this they'd only face the broad global limiter (1000/15min) — enough to
// brute-force current-password checks and 6-digit OTP guesses. A full flow
// costs ~2-3 requests (verify current password + commit), so 10/15min in
// production leaves normal users plenty of headroom.
const securityLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === "production" ? 10 : 2000,
  message: rateLimitResponse(
    "Too many security attempts, please try again after 15 minutes",
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

// 'trust proxy' is essential when deployed behind a reverse proxy (Vercel, Render, Nginx, etc.)
// It allows the rate limiter to see the real user's IP instead of the proxy's IP.
app.set("trust proxy", 1);
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Cors blocked for origin ${origin}`));
      }
    },
    credentials: true,
  }),
);
app.use(maintenanceMiddleware);
app.use(helmet());
app.use(limiter);
app.use("/api/v1/auth", strictLimiter);
app.use("/api/v1/user/check-password", securityLimiter);
app.use("/api/v1/user/change-password", securityLimiter);
app.use("/api/v1/user/change-email", securityLimiter);

app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));
app.use(cookieParser());

app.use("/api/v1/", indexRouter);

//*Global error handler
app.use(errorMiddleware);
app.use(invalidRouteMiddleware);
export default app;
