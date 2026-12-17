import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireAdmin, requireAuth } from "../middleware/requireAuth.js";
import { reportError } from "./observability.js";

/** An error whose message is safe and useful to show to the person. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** Return this from a handler that has already written its own response. */
export const SENT = Symbol("sent");

/** `money-admin` is TakeHealth's ADMIN role only; STAFF_ADMIN can review but not change money. */
export type Access = "public" | "user" | "admin" | "money-admin";
type Method = "get" | "post" | "patch" | "put" | "delete";

interface Documented {
  method: Method;
  path: string;
  tag: string;
  summary: string;
  access: Access;
  body?: z.ZodType;
  query?: z.ZodType;
}
export const documented: Documented[] = [];

export interface Actor {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface Context<B, Q> {
  req: Request;
  res: Response;
  /** The signed-in person. Only read it on endpoints that are not public. */
  user: Actor;
  params: Record<string, string>;
  body: B;
  query: Q;
}

interface Spec<B extends z.ZodType, Q extends z.ZodType> {
  summary: string;
  access?: Access;
  body?: B;
  query?: Q;
  status?: number;
}

export function sendError(err: unknown, res: Response) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ message: err.message, code: err.code, ...err.extra });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      res.status(409).json({ message: "This already exists.", code: "DUPLICATE" });
      return;
    }
    if (err.code === "P2025") {
      res.status(404).json({ message: "Not found." });
      return;
    }
  }
  // The message only: request bodies can hold health or bank details.
  res.locals.reported = true;
  reportError(err, { requestId: res.locals.requestId });
  res.status(500).json({ message: "Server error" });
}

function parse<T extends z.ZodType>(schema: T | undefined, value: unknown): z.output<T> {
  if (!schema) return undefined as z.output<T>;
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
  const first = fields[0];
  throw new HttpError(
    400,
    first?.field ? `Check "${first.field}": ${first.message}` : "Check the information you entered.",
    "INVALID",
    { fields },
  );
}

/**
 * A router whose endpoints declare who may call them and what they accept. The same
 * declaration checks each request and produces the API documentation.
 */
export function apiGroup(prefix: string, tag: string, defaultAccess: Access) {
  const router = Router();
  const add =
    (method: Method) =>
    <B extends z.ZodType = z.ZodAny, Q extends z.ZodType = z.ZodAny>(
      path: string,
      spec: Spec<B, Q>,
      handler: (ctx: Context<z.output<B>, z.output<Q>>) => Promise<unknown>,
    ) => {
      const access = spec.access ?? defaultAccess;
      documented.push({
        method,
        path: prefix + (path === "/" ? "" : path),
        tag,
        summary: spec.summary,
        access,
        body: spec.body,
        query: spec.query,
      });
      const guards =
        access === "public" ? [] : access === "user" ? [requireAuth] : [requireAdmin];
      router[method](path, ...guards, async (req: Request, res: Response) => {
        try {
          if (access === "money-admin" && req.user?.role !== "ADMIN") {
            throw new HttpError(403, "Only a TakeHealth administrator can do this.");
          }
          const result = await handler({
            req,
            res,
            user: req.user!,
            params: req.params as Record<string, string>,
            body: parse(spec.body, req.body),
            query: parse(spec.query, req.query),
          });
          if (result !== SENT) res.status(spec.status ?? 200).json(result ?? { success: true });
        } catch (err) {
          sendError(err, res);
        }
      });
    };
  return {
    router,
    get: add("get"),
    post: add("post"),
    patch: add("patch"),
    put: add("put"),
    delete: add("delete"),
  };
}

/* ---------------- shared request shapes ---------------- */

export const text = (max: number) => z.string().trim().max(max);
export const filled = (max: number) => text(max).min(1, "This is needed");
export const day = z.iso.date("Use a date like 2026-12-31");
/** Up to ₦20 million, which keeps every sum well inside the database's number range. */
export const kobo = z.number().int().min(0).max(2_000_000_000);
export const flag = z.enum(["true", "false"]).transform((v) => v === "true");
export const paging = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
export const skipTake = (q: { page: number; limit: number }) => ({
  skip: (q.page - 1) * q.limit,
  take: q.limit,
});
export const meta = (q: { page: number; limit: number }, total: number) => ({
  page: q.page,
  limit: q.limit,
  total,
  totalPages: Math.ceil(total / q.limit),
});

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A reference people can read out, without look-alike characters. */
export function reference(prefix: string, length = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return `${prefix}-${[...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}
