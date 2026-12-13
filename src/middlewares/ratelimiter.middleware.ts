import { Request, Response, NextFunction } from "express";
import { redis } from "../config/config";
import { HttpStatus } from "../utils/HttpStatus";

interface RateLimiterOptions {
  windowMs?: number;
  max?: number;
  keyGenerator?: (req: Request) => string;
  message?: string;
}

const defaultOptions: Required<RateLimiterOptions> = {
  windowMs: 60 * 1000, //1min
  max: 60,
  // The bucket must include the route. These limiters run before the auth
  // middleware, so `req.user` is normally empty and the key falls back to the
  // IP; without the method + route in it, every limiter shared a single
  // counter per user/IP and traffic on one route consumed (and 429'd) the
  // budget of the others — e.g. browsing playlists blocked bulk add/remove.
  keyGenerator: (req) => {
    const userId = (req as any).user?._id?.toString();
    const who = userId ? `user:${userId}` : `ip:${req.ip ?? "unknown"}`;
    const route = req.route?.path ?? req.path;
    return `rate_limit:${who}:${req.method} ${req.baseUrl}${route}`;
  },
  message: "Too many requests, please try again later",
};

export const rateLimiter = (options: RateLimiterOptions = {}) => {
  const opts = { ...defaultOptions, ...options };

  return async (req: Request, res: Response, next: NextFunction) => {
    const key = opts.keyGenerator(req);
    const now = Date.now();
    const windowStart = now - (now % opts.windowMs);
    const windowKey = `${key}:${windowStart}`;

    let current: number;
    try {
      current = await redis.incr(windowKey);
      if (current === 1) {
        await redis.pexpireat(windowKey, windowStart + opts.windowMs);
      }
    } catch (err) {
      return next();
    }

    const remaining = Math.max(0, opts.max - current);
    const resetTime = windowStart + opts.windowMs;

    res.set({
      "X-RateLimit-Limit": String(opts.max),
      "X-RateLimit-Remaining": String(remaining),
      "X-RateLimit-Reset": String(Math.ceil(resetTime / 1000)),
    });

    if (current > opts.max) {
      res.set("Retry-After", String(Math.ceil((resetTime - now) / 1000)));
      return res.status(HttpStatus.TooManyRequests).json({
        status: HttpStatus.TooManyRequests,
        message: opts.message,
        retryAfter: Math.ceil((resetTime - now) / 1000),
      });
    }

    next();
  };
};

export { redis };
