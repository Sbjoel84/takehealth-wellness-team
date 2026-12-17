/**
 * Logs and error tracking. One JSON line per request, so the host's log search can filter them.
 * Never log bodies, query strings or headers: they carry health data, names and passwords.
 */
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

type Sentry = typeof import("@sentry/node");
let sentry: Sentry | null = null;

export const log = (level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown> = {}) =>
  (level === "error" ? console.error : console.log)(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));

export const reportError = (err: unknown, fields: Record<string, string | number | undefined> = {}) => {
  const error = err instanceof Error ? err : new Error(String(err));
  log("error", error.message, { ...fields, stack: error.stack });
  sentry?.captureException(error, { extra: fields });
};

/** Error tracking is off until SENTRY_DSN is set. */
export async function startErrorTracking() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  sentry = await import("@sentry/node");
  sentry.init({
    dsn,
    environment: process.env.APP_ENV || process.env.NODE_ENV || "development",
    // Only the error and where it happened may leave this server.
    defaultIntegrations: false,
    beforeSend: (event) => {
      delete event.request;
      delete event.user;
      delete event.breadcrumbs;
      return event;
    },
  });
}

export const flushErrors = async () => {
  await sentry?.flush(2000);
};

/** Gives every request an id, which the person can quote and which finds it in the logs. */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const given = req.get("x-request-id");
  const id = given && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
  const started = process.hrtime.bigint();
  res.setHeader("X-Request-Id", id);
  res.locals.requestId = id;
  res.on("finish", () => {
    // Health checks arrive every few seconds and would bury everything else.
    if (req.path.startsWith("/health") || req.path === "/api/health") return;
    const fields = {
      requestId: id,
      method: req.method,
      // The route pattern, not the address: addresses can hold references to people.
      route: req.route ? `${req.baseUrl}${req.route.path}` : "unmatched",
      status: res.statusCode,
      ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
      userId: req.user?.id,
    };
    if (process.env.REQUEST_LOG !== "off") log(res.statusCode >= 500 ? "error" : "info", "request", fields);
    // Routes that answer 500 themselves never reach the error handler. 503 is deliberate load shedding.
    if (res.statusCode >= 500 && res.statusCode !== 503 && !res.locals.reported) {
      sentry?.captureMessage(`${res.statusCode} ${fields.method} ${fields.route}`, { level: "error", extra: fields });
    }
  });
  next();
}
