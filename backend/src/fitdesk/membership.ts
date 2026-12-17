import type { Prisma } from "@prisma/client";
import { HttpError } from "../lib/http.js";

export const DAY = 24 * 60 * 60 * 1000;

export interface Standing {
  status: string;
  expiresAt: Date | null;
  frozenAt: Date | null;
}

/** "Expired" is never stored: it follows from the expiry date, so it cannot be out of date. */
export function effectiveStatus(m: Standing | null, now = new Date()): "NONE" | "PENDING" | "ACTIVE" | "EXPIRED" | "FROZEN" | "CANCELLED" {
  if (!m) return "NONE";
  if (m.status === "ACTIVE") return m.expiresAt && m.expiresAt > now ? "ACTIVE" : "EXPIRED";
  return m.status as "PENDING" | "FROZEN" | "CANCELLED";
}

/** Days left by the calendar. Visits never use them up; a freeze holds them. */
export function remainingDays(m: Standing | null, now = new Date()): number {
  const state = effectiveStatus(m, now);
  if (!m?.expiresAt) return 0;
  if (state === "FROZEN" && m.frozenAt) return Math.max(0, Math.ceil((m.expiresAt.getTime() - m.frozenAt.getTime()) / DAY));
  if (state === "ACTIVE") return Math.max(0, Math.ceil((m.expiresAt.getTime() - now.getTime()) / DAY));
  return 0;
}

/** A renewal continues from the expiry date while the membership is running, so no paid days are lost. */
export function nextStart(m: Standing | null, now = new Date()): Date {
  return m?.status === "ACTIVE" && m.expiresAt && m.expiresAt > now ? m.expiresAt : now;
}
export const addDays = (from: Date, days: number) => new Date(from.getTime() + days * DAY);

export interface Discount {
  percentBps?: number; // 1000 = 10%
  amountKobo?: number;
}
export function discountOf(priceKobo: number, discount?: Discount): number {
  if (!discount) return 0;
  if (discount.percentBps != null && discount.amountKobo != null) throw new HttpError(400, "Give a percentage or an amount for the discount, not both.");
  const value = discount.percentBps != null ? Math.floor((priceKobo * discount.percentBps) / 10_000) : (discount.amountKobo ?? 0);
  if (value > priceKobo) throw new HttpError(400, "The discount cannot be more than the price.");
  return value;
}

/** After a freeze the member gets back the days they were frozen. */
export const afterFreeze = (expiresAt: Date, frozenAt: Date, now = new Date()) =>
  new Date(expiresAt.getTime() + Math.max(0, now.getTime() - frozenAt.getTime()));

type Tx = Prisma.TransactionClient;

/** Called when a cycle becomes fully paid: starts or extends the membership. */
export async function settleCycle(tx: Tx, cycleId: string, now = new Date()) {
  const cycle = await tx.membershipCycle.findUniqueOrThrow({ where: { id: cycleId }, include: { membership: true } });
  const startsAt = nextStart(cycle.membership, now);
  const endsAt = addDays(startsAt, cycle.durationDays);
  await tx.membershipCycle.update({ where: { id: cycle.id }, data: { status: "PAID", startsAt, endsAt } });
  await tx.membership.update({
    where: { id: cycle.membershipId },
    data: {
      status: "ACTIVE",
      expiresAt: endsAt,
      startsAt: cycle.membership.status === "ACTIVE" && cycle.membership.startsAt && cycle.membership.expiresAt! > now ? cycle.membership.startsAt : startsAt,
      frozenAt: null,
    },
  });
  return { startsAt, endsAt };
}

export const MEMBERSHIP_REFUSAL: Record<string, [string, string]> = {
  NONE: ["NO_MEMBERSHIP", "This member has no membership yet. Please see the front desk."],
  PENDING: ["MEMBERSHIP_UNPAID", "The membership payment is not complete. Please see the front desk."],
  EXPIRED: ["MEMBERSHIP_EXPIRED", "This membership has expired. Please renew at the front desk."],
  FROZEN: ["MEMBERSHIP_FROZEN", "This membership is frozen. Ask the front desk to reactivate it."],
  CANCELLED: ["MEMBERSHIP_CANCELLED", "This membership was cancelled. Please see the front desk."],
};
