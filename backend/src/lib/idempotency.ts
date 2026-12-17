/**
 * "Retries can't charge twice". The website sends the same Idempotency-Key each time it repeats
 * one action. The first request does the work; repeats get the first answer back.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "../db.js";
import { reportError } from "./observability.js";

export const KEEP_MS = 24 * 60 * 60 * 1000;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

// Saved answers can hold a new PIN or health details, so they are stored encrypted.
const secretKey = () => createHash("sha256").update(`idempotency:${process.env.BETTER_AUTH_SECRET}`).digest();
const seal = (text: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
};
const open = (sealed: string) => {
  const raw = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", secretKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
};

export async function idempotency(req: Request, res: Response, next: NextFunction) {
  const given = req.get("idempotency-key");
  if (!given || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!/^[\w-]{16,80}$/.test(given)) {
    res.status(400).json({ success: false, message: "Invalid Idempotency-Key." });
    return;
  }
  // Tied to the person's sign-in, so nobody can read another's answer by guessing a key.
  const who = req.get("authorization") ?? req.get("cookie") ?? "";
  const key = sha(`${who}\n${req.method}\n${req.originalUrl.split("?")[0]}\n${given}`);
  const requestHash = sha(JSON.stringify(req.body ?? null));

  try {
    const { count } = await prisma.idempotencyKey.createMany({ data: [{ key, requestHash }], skipDuplicates: true });
    if (!count) {
      const earlier = await prisma.idempotencyKey.findUnique({ where: { key } });
      if (earlier && earlier.requestHash !== requestHash) {
        res.status(422).json({ success: false, message: "That key was already used for a different request." });
        return;
      }
      if (!earlier?.status) {
        res.set("Retry-After", "3");
        res.status(409).json({ success: false, code: "IN_PROGRESS", message: "This is still being processed. Please check before trying again." });
        return;
      }
      res.set("Idempotent-Replay", "true").status(earlier.status);
      if (earlier.response) res.type("application/json").send(open(earlier.response));
      else res.end();
      return;
    }
  } catch (err) {
    // Better to refuse than to risk doing a payment twice.
    reportError(err, { where: "idempotency" });
    res.status(503).set("Retry-After", "5").json({ success: false, message: "The service is briefly unavailable. Please try again." });
    return;
  }

  let saved = false;
  const save = async (status: number, body?: unknown) => {
    if (saved) return;
    saved = true;
    // A failure or a "slow down" changed nothing worth remembering: the next try should run.
    if (status >= 500 || status === 429) await prisma.idempotencyKey.delete({ where: { key } });
    else await prisma.idempotencyKey.update({ where: { key }, data: { status, response: body === undefined ? null : seal(JSON.stringify(body)) } });
  };
  const failed = (err: unknown) => reportError(err, { where: "idempotency save" });

  // Saved before the answer is sent, and even if the person's connection has already dropped.
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    save(res.statusCode, body).catch(failed).finally(() => json(body));
    return res;
  };
  res.once("finish", () => void save(res.statusCode).catch(failed));
  next();
}

export const forgetOldKeys = () =>
  prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_MS) } } });
