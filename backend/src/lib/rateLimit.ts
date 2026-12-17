import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";

// Render sits behind Cloudflare, which puts the visitor's real address here.
export const CLIENT_IP_HEADERS = ["cf-connecting-ip", "x-forwarded-for"];

const clientIp = (req: Request) => {
  for (const name of CLIENT_IP_HEADERS) {
    const ip = req.get(name)?.split(",")[0].trim();
    if (ip) return ip;
  }
  return req.ip || "unknown";
};

/** For the forms anyone can send. Generous, because mobile networks share addresses. */
export const publicFormLimit = (limit = 30) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(clientIp(req)),
    // clientIp already reads the forwarded headers.
    validate: { xForwardedForHeader: false, forwardedHeader: false },
    message: { success: false, message: "Too many attempts. Please wait 15 minutes and try again." },
  });

/**
 * Registration has its own, higher limit: at a launch or an event many phones share one address.
 */
export const registrationLimit = () => publicFormLimit(Number(process.env.REGISTRATION_LIMIT_PER_IP) || 100);

/** Counts only failed attempts, so a busy gate is not slowed but guessing PINs is. */
export const failedAttemptLimit = (limit = 30, minutes = 5) =>
  rateLimit({
    windowMs: minutes * 60 * 1000,
    limit,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(clientIp(req)),
    validate: { xForwardedForHeader: false, forwardedHeader: false },
    message: { success: false, message: "Too many failed attempts. Please wait a few minutes." },
  });
