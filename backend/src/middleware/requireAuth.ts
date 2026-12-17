import { Request, Response, NextFunction } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../auth.js";
import { lacksRequiredMfa, MFA_MESSAGE } from "../lib/staffMfa.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- how Express types are extended
  namespace Express {
    interface Request {
      user?: { id: string; name: string; email: string; role: string };
    }
  }
}

export const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session?.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    if (await lacksRequiredMfa(session.user as Parameters<typeof lacksRequiredMfa>[0])) {
      res.status(403).json({ message: MFA_MESSAGE, code: "MFA_REQUIRED" });
      return;
    }
    req.user = session.user as Request["user"];
    next();
  } catch (err) {
    // Not a 401: the website would sign the person out over a brief database problem.
    console.error("Session check failed:", (err as Error).message);
    res.status(503).json({ message: "The service is briefly unavailable. Please try again." });
  }
};

export const requireAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session?.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const role = (session.user as { role?: string }).role;
    if (role !== "ADMIN" && role !== "STAFF_ADMIN") {
      res.status(403).json({ message: "Forbidden: admin access required" });
      return;
    }
    if (await lacksRequiredMfa(session.user as Parameters<typeof lacksRequiredMfa>[0])) {
      res.status(403).json({ message: MFA_MESSAGE, code: "MFA_REQUIRED" });
      return;
    }
    req.user = session.user as Request["user"];
    next();
  } catch (err) {
    // Not a 401: the website would sign the person out over a brief database problem.
    console.error("Session check failed:", (err as Error).message);
    res.status(503).json({ message: "The service is briefly unavailable. Please try again." });
  }
};
