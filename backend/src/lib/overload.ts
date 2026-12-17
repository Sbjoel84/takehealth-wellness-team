import type { NextFunction, Request, Response } from "express";

/**
 * When more requests arrive than one server can finish, turn the extra ones away at once with
 * "try again shortly". Accepting them all would make every one of them slow and then fail.
 */
export function limitInFlight(max = Number(process.env.MAX_IN_FLIGHT) || 200) {
  let busy = 0;
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith("/health") || req.path === "/api/health") return next();
    if (busy >= max) {
      // Spread the retries, or they all come back in the same second.
      res.set("Retry-After", String(2 + Math.floor(Math.random() * 8)));
      res.status(503).json({ success: false, code: "BUSY", message: "We're very busy. Your request will be tried again shortly." });
      return;
    }
    busy++;
    res.once("close", () => busy--);
    next();
  };
}
