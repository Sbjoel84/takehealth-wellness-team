import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Health answers are encrypted before they reach the database (AES-256-GCM). The record's id is
 * bound in, so a payload copied onto another row will not open. Set FITDESK_DATA_KEY to a long
 * random value; without it the key is derived from BETTER_AUTH_SECRET. Changing either makes
 * existing records unreadable, so keep a copy of it with the backups.
 */
const key = () => {
  const secret = process.env.FITDESK_DATA_KEY || process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("FITDESK_DATA_KEY or BETTER_AUTH_SECRET must be set");
  return Buffer.from(hkdfSync("sha256", secret, "fitdesk", "health-data-v1", 32));
};

export function seal(data: unknown, recordId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(recordId));
  const body = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function open<T = Record<string, unknown>>(payload: string, recordId: string): T {
  const [version, iv, tag, body] = payload.split(".");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Unreadable health record");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(recordId));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8"));
}
