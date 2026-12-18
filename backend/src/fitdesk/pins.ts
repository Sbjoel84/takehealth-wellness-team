import { prisma } from "../db.js";
import { HttpError } from "../lib/http.js";
import { hashPin, newPin } from "./credentials.js";

/** A PIN nobody else holds. The gate finds people by PIN, so two people cannot share one. */
export async function freshPin() {
  for (let i = 0; i < 50; i++) {
    const pin = newPin();
    const hash = hashPin(pin);
    const [a, b] = await Promise.all([
      prisma.patient.findUnique({ where: { pinHash: hash }, select: { id: true } }),
      prisma.fitdeskAssignment.findUnique({ where: { pinHash: hash }, select: { id: true } }),
    ]);
    if (!a && !b) return { pin, hash };
  }
  throw new HttpError(503, "No free PINs are left. Use member numbers and staff codes instead.");
}
