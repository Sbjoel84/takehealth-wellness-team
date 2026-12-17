import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Signs gate codes and passes and keys the PIN hash. Set FITDESK_SIGNING_KEY so that rotating
 * BETTER_AUTH_SECRET does not invalidate every issued PIN; without it the auth secret is used.
 */
const secret = () => {
  const value = process.env.FITDESK_SIGNING_KEY || process.env.BETTER_AUTH_SECRET;
  if (!value) throw new Error("FITDESK_SIGNING_KEY or BETTER_AUTH_SECRET must be set");
  return value;
};
const mac = (purpose: string, data: string) => createHmac("sha256", secret()).update(`${purpose}\n${data}`).digest("base64url");

/**
 * A keyed hash, so a leaked table does not reveal PINs. It is deterministic on purpose:
 * the gate looks a person up by PIN, so a PIN is unique among everyone who holds one.
 * Guessing is limited by the rate limit on the gate, not by the hash.
 */
export const hashPin = (pin: string) => mac("fitdesk-pin", pin);
export const isPin = (value: string) => /^\d{4}$/.test(value);
export const newPin = () => String(randomInt(0, 10_000)).padStart(4, "0");

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A short code people can read out, without look-alike characters. */
export const newCode = (prefix: string, length = 6) =>
  `${prefix}-${Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;

/* ---------------- signed, short-lived tokens ---------------- */

const GATE_WINDOW_MS = 60_000;
export const PASS_TTL_MS = 60_000;

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The gate code changes every minute. The previous one still works, for slow scans. */
export const gateToken = (at = Date.now()) => {
  const slot = Math.floor(at / GATE_WINDOW_MS);
  return { token: `g1.${slot}.${mac("fitdesk-gate", String(slot))}`, expiresAt: new Date((slot + 1) * GATE_WINDOW_MS) };
};
export function verifyGateToken(token: string, at = Date.now()): boolean {
  const [version, slotText, sig] = token.split(".");
  const slot = Number(slotText);
  if (version !== "g1" || !Number.isInteger(slot) || !sig) return false;
  const now = Math.floor(at / GATE_WINDOW_MS);
  return (slot === now || slot === now - 1) && same(sig, mac("fitdesk-gate", String(slot)));
}

export type Subject = { kind: "MEMBER"; patientId: string } | { kind: "STAFF"; userId: string };

/** A personal pass for a phone or a printed badge. One scan only: the nonce is recorded. */
export function passToken(subject: Subject, nonce: string, at = Date.now()) {
  const id = subject.kind === "MEMBER" ? subject.patientId : subject.userId;
  const exp = at + PASS_TTL_MS;
  const body = `${subject.kind === "MEMBER" ? "M" : "S"}.${id}.${exp}.${nonce}`;
  return { token: `p1.${body}.${mac("fitdesk-pass", body)}`, expiresAt: new Date(exp) };
}
export function verifyPassToken(token: string, at = Date.now()): { subject: Subject; nonce: string; expiresAt: Date } | null {
  const parts = token.split(".");
  if (parts.length !== 6 || parts[0] !== "p1") return null;
  const [, type, id, expText, nonce, sig] = parts;
  const exp = Number(expText);
  if (!Number.isInteger(exp) || exp < at || (type !== "M" && type !== "S")) return null;
  if (!same(sig, mac("fitdesk-pass", `${type}.${id}.${exp}.${nonce}`))) return null;
  const subject: Subject = type === "M" ? { kind: "MEMBER", patientId: id } : { kind: "STAFF", userId: id };
  return { subject, nonce, expiresAt: new Date(exp) };
}
