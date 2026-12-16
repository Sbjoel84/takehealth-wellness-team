import type { Plan, Prisma, Subscription } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import type { Db } from "./audit.js";
import { HttpError, text } from "./http.js";

export const CYCLES = ["MONTHLY", "QUARTERLY", "ANNUAL"] as const;
export type Cycle = (typeof CYCLES)[number];
const MONTHS: Record<Cycle, number> = { MONTHLY: 1, QUARTERLY: 3, ANNUAL: 12 };
export const DAY = 86_400_000;

/** Limits the server enforces. Plans may list other features too: shown, but not enforced. */
export const ENFORCED = {
  FACILITY: {
    max_branches: "Number of branches",
    max_services: "Number of listed services",
    max_staff: "Number of staff accounts",
    featured_listing: "Shown first in search results",
  },
  CLIENT: { bookings_per_month: "Facility bookings each month" },
} as const;

export const entitlements = z
  .array(
    z.object({
      key: text(60).min(1),
      label: text(200).min(1),
      /** Null means included without a limit. */
      limit: z.number().int().min(0).nullable(),
    }),
  )
  .max(40);
type Entitlement = z.infer<typeof entitlements>[number];

export type Subject = { userId: string } | { facilityId: string };
const audienceOf = (s: Subject) => ("userId" in s ? "CLIENT" : "FACILITY");

/** Adds calendar months, keeping to the end of shorter months (31 Jan + 1 month = 28 Feb). */
export function addCycle(from: Date, cycle: Cycle): Date {
  const to = new Date(from);
  const date = to.getUTCDate();
  to.setUTCDate(1);
  to.setUTCMonth(to.getUTCMonth() + MONTHS[cycle]);
  const last = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 0)).getUTCDate();
  to.setUTCDate(Math.min(date, last));
  return to;
}

/** Moves subscriptions whose time is up into grace or expiry. Safe to run at any time. */
export async function refreshStatuses(
  db: Db,
  subject: Partial<{ userId: string; facilityId: string }> = {},
) {
  const now = new Date();
  await db.subscription.updateMany({
    where: { ...subject, status: "ACTIVE", currentPeriodEnd: { lte: now }, cancelAtPeriodEnd: true },
    data: { status: "CANCELLED" },
  });
  await db.subscription.updateMany({
    where: { ...subject, status: { in: ["ACTIVE", "GRACE"] }, graceEndsAt: { lte: now } },
    data: { status: "EXPIRED" },
  });
  await db.subscription.updateMany({
    where: { ...subject, status: "ACTIVE", currentPeriodEnd: { lte: now } },
    data: { status: "GRACE" },
  });
}

export async function currentSubscription(db: Db, subject: Subject) {
  await refreshStatuses(db, subject);
  return db.subscription.findFirst({
    where: { ...subject, status: { in: ["ACTIVE", "GRACE"] } },
    include: { plan: true, nextPlan: true },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * The limit on something for this client or facility: a number, or null for no limit.
 * Without a subscription the Basic plan applies. A key no plan mentions is not limited.
 */
export async function limitFor(db: Db, subject: Subject, key: string): Promise<number | null> {
  const plans = await db.plan.findMany({ where: { audience: audienceOf(subject), active: true } });
  const find = (p?: Plan) => (p?.entitlements as Entitlement[] | undefined)?.find((e) => e.key === key);
  if (!plans.some(find)) return null;
  const current = await currentSubscription(db, subject);
  const entitlement = find(current?.plan ?? plans.find((p) => p.code === "BASIC"));
  return entitlement ? entitlement.limit : 0;
}

export async function checkLimit(db: Db, subject: Subject, key: string, used: number, what: string) {
  const limit = await limitFor(db, subject, key);
  if (limit != null && used >= limit) {
    throw new HttpError(403, `Your plan includes ${limit} ${what}. Upgrade to add more.`, "PLAN_LIMIT");
  }
}

/* ---------------- buying, renewing and changing ---------------- */

/** What a payment buys. Kept on the transaction and applied once it is confirmed. */
export interface Intent {
  kind: "NEW" | "RENEWAL" | "UPGRADE";
  subject: Subject;
  planId: string;
  cycle: Cycle;
  /** Worth of the period after any discount, for credit on a later upgrade. */
  valueKobo: number;
  subscriptionId?: string;
}

export interface Quote {
  /** CHANGE_AT_RENEWAL and KEEP cost nothing now. */
  kind: Intent["kind"] | "CHANGE_AT_RENEWAL" | "KEEP";
  planName: string;
  cycle: Cycle;
  priceKobo: number;
  creditKobo: number;
  discountKobo: number;
  totalKobo: number;
  startsAt: Date;
  endsAt: Date;
}

async function discountFor(db: Db, code: string, planId: string, price: number) {
  const now = new Date();
  const d = await db.discount.findUnique({ where: { code: code.trim().toUpperCase() } });
  const usable =
    d?.active &&
    (!d.planId || d.planId === planId) &&
    (!d.startsAt || d.startsAt <= now) &&
    (!d.endsAt || d.endsAt > now) &&
    (d.maxUses == null || d.uses < d.maxUses);
  if (!usable) {
    throw new HttpError(400, "That discount code can't be used for this plan.", "BAD_DISCOUNT");
  }
  const off = d.percentBps ? Math.round((price * d.percentBps) / 10_000) : (d.amountKobo ?? 0);
  return { id: d.id, kobo: Math.min(price, off) };
}

export async function quote(
  db: Db,
  subject: Subject,
  planId: string,
  cycle: Cycle,
  code?: string,
): Promise<{ quote: Quote; intent: Intent | null; discountId: string | null; currentId: string | null }> {
  const plan = await db.plan.findFirst({
    where: { id: planId, active: true, audience: audienceOf(subject) },
    include: { prices: { where: { cycle } } },
  });
  if (!plan) throw new HttpError(404, "Plan not found.");
  const price = plan.prices[0]?.amountKobo;
  if (price == null) {
    throw new HttpError(409, "This plan doesn't have a price for that period yet.", "NO_PRICE");
  }

  const now = new Date();
  const current = await currentSubscription(db, subject);
  const currentId = current?.id ?? null;
  const base = { planName: plan.name, cycle, priceKobo: price };

  let kind: Intent["kind"] = "NEW";
  let startsAt = now;
  let credit = 0;
  if (current) {
    const nextPlanId = current.nextPlanId ?? current.planId;
    const nextCycle = current.nextCycle ?? current.cycle;
    if (nextPlanId === plan.id && nextCycle === cycle) {
      kind = "RENEWAL";
      startsAt = current.currentPeriodEnd;
      if (startsAt > addCycle(now, cycle)) {
        throw new HttpError(409, "This is already renewed for the next period.");
      }
    } else if (plan.rank > current.plan.rank) {
      kind = "UPGRADE";
      const whole = current.currentPeriodEnd.getTime() - current.currentPeriodStart.getTime();
      const left = Math.max(0, current.currentPeriodEnd.getTime() - now.getTime());
      credit = whole > 0 ? Math.floor((current.paidKobo * Math.min(left, whole)) / whole) : 0;
      if (credit > price) {
        throw new HttpError(
          409,
          "Your unused time is worth more than this costs. Choose a longer period.",
          "CREDIT_TOO_HIGH",
        );
      }
    } else {
      const from = current.currentPeriodEnd;
      const keep = plan.id === current.planId && cycle === current.cycle;
      return {
        quote: {
          ...base,
          kind: keep ? "KEEP" : "CHANGE_AT_RENEWAL",
          creditKobo: 0,
          discountKobo: 0,
          totalKobo: 0,
          startsAt: from,
          endsAt: addCycle(from, cycle),
        },
        intent: null,
        discountId: null,
        currentId,
      };
    }
  }
  const discount = code ? await discountFor(db, code, plan.id, price - credit) : null;
  const off = discount?.kobo ?? 0;
  return {
    quote: {
      ...base,
      kind,
      creditKobo: credit,
      discountKobo: off,
      totalKobo: price - credit - off,
      startsAt,
      endsAt: addCycle(startsAt, cycle),
    },
    intent: {
      kind,
      subject,
      planId: plan.id,
      cycle,
      valueKobo: price - off,
      ...(currentId ? { subscriptionId: currentId } : {}),
    },
    discountId: discount?.id ?? null,
    currentId,
  };
}

/** Applies a paid purchase. Call inside the transaction that marks the payment successful. */
export async function activate(tx: Prisma.TransactionClient, intent: Intent): Promise<Subscription> {
  const plan = await tx.plan.findUniqueOrThrow({ where: { id: intent.planId } });
  const now = new Date();
  const graceEnd = (end: Date) => new Date(end.getTime() + plan.graceDays * DAY);
  const current = await currentSubscription(tx, intent.subject);

  if (intent.kind === "RENEWAL" && current && current.id === intent.subscriptionId) {
    const end = addCycle(current.currentPeriodEnd, intent.cycle);
    const early = current.currentPeriodEnd > now;
    return tx.subscription.update({
      where: { id: current.id },
      data: {
        planId: plan.id,
        cycle: intent.cycle,
        status: end > now ? "ACTIVE" : "GRACE",
        currentPeriodStart: early ? current.currentPeriodStart : current.currentPeriodEnd,
        currentPeriodEnd: end,
        graceEndsAt: graceEnd(end),
        paidKobo: (early ? current.paidKobo : 0) + intent.valueKobo,
        nextPlanId: null,
        nextCycle: null,
        cancelAtPeriodEnd: false,
        remindedAt: null,
      },
    });
  }
  await tx.subscription.updateMany({
    where: { ...intent.subject, status: { in: ["ACTIVE", "GRACE"] } },
    data: { status: "REPLACED" },
  });
  const end = addCycle(now, intent.cycle);
  return tx.subscription.create({
    data: {
      ...intent.subject,
      planId: plan.id,
      cycle: intent.cycle,
      status: "ACTIVE",
      currentPeriodStart: now,
      currentPeriodEnd: end,
      graceEndsAt: graceEnd(end),
      paidKobo: intent.valueKobo,
    },
  });
}

export const publicPlans = (audience?: string) =>
  prisma.plan.findMany({
    where: { active: true, ...(audience ? { audience } : {}) },
    include: { prices: { select: { cycle: true, amountKobo: true } } },
    orderBy: [{ audience: "asc" }, { rank: "asc" }],
  });
