import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { logActivity } from "../lib/activity.js";
import { audit, lock } from "../lib/audit.js";
import { lateNote } from "../lib/facilities.js";
import { apiGroup, day, filled, flag, HttpError, kobo, meta, paging, SENT, skipTake, text } from "../lib/http.js";
import { runJobs } from "../lib/jobs.js";
import { sendFile } from "../lib/receipts.js";
import {
  confirmPayment,
  confirmTransfer,
  createSettlement,
  declineTransfer,
  naira,
  refundPayment,
  reversePayment,
  TRANSFER,
  type Payee,
} from "../lib/payments.js";
import { CYCLES, DAY, ENFORCED, entitlements, refreshStatuses } from "../lib/subscriptions.js";

// Plans, commission, payments and settlements. Staff admins can look; only ADMIN can change.
const api = apiGroup("/api/admin/money", "Admin: money", "admin");
const CHANGE = { access: "money-admin" } as const;

const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const period = { from: day.optional(), to: day.optional() };
const between = (q: { from?: string; to?: string }) =>
  q.from || q.to
    ? {
        ...(q.from ? { gte: new Date(`${q.from}T00:00:00+01:00`) } : {}),
        ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999+01:00`) } : {}),
      }
    : undefined;

/* ---------------- plans ---------------- */

api.get("/plans", { summary: "Every plan, with prices, discounts and enforceable limits" }, async () => ({
  plans: await prisma.plan.findMany({ include: { prices: true }, orderBy: [{ audience: "asc" }, { rank: "asc" }] }),
  discounts: await prisma.discount.findMany({ orderBy: { createdAt: "desc" }, include: { plan: { select: { name: true, audience: true } } } }),
  enforced: ENFORCED,
}));

api.put(
  "/plans/:id",
  {
    ...CHANGE,
    summary: "Set a plan's prices, entitlements, grace period and reminders",
    body: z.object({
      name: filled(100),
      description: text(1000).nullish(),
      active: z.boolean(),
      graceDays: z.number().int().min(0).max(90),
      reminderDays: z.number().int().min(0).max(90),
      entitlements,
      /** A missing cycle can't be bought. */
      prices: z.array(z.object({ cycle: z.enum(CYCLES), amountKobo: kobo })).max(3),
    }),
  },
  async ({ user, params, body: { prices, ...plan } }) => {
    if (new Set(prices.map((p) => p.cycle)).size !== prices.length) throw new HttpError(400, "Give one price per period.");
    await prisma.$transaction(async (tx) => {
      const { id } = await tx.plan.update({ where: { id: params.id }, data: plan });
      await tx.planPrice.deleteMany({ where: { planId: id } });
      await tx.planPrice.createMany({ data: prices.map((p) => ({ ...p, planId: id })) });
      await audit(tx, user, { action: "PLAN_CHANGED", entityType: "PLAN", entityId: id, detail: { ...plan, prices } as Prisma.InputJsonObject });
    });
  },
);

api.post(
  "/discounts",
  {
    ...CHANGE,
    summary: "Create a discount code",
    status: 201,
    body: z
      .object({
        code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/, "Use letters, numbers and -"),
        planId: text(40).nullish(),
        percentBps: z.number().int().min(1).max(10_000).nullish(),
        amountKobo: kobo.min(1).nullish(),
        startsAt: instant.nullish(),
        endsAt: instant.nullish(),
        maxUses: z.number().int().min(1).nullish(),
      })
      .refine((d) => (d.percentBps == null) !== (d.amountKobo == null), "Choose a percentage or an amount"),
  },
  ({ user, body }) =>
    prisma.$transaction(async (tx) => {
      const d = await tx.discount.create({ data: body });
      await audit(tx, user, { action: "DISCOUNT_CREATED", entityType: "DISCOUNT", entityId: d.id, detail: { code: d.code } });
      return d;
    }),
);
api.patch("/discounts/:id", { ...CHANGE, summary: "Turn a discount on or off", body: z.object({ active: z.boolean() }) }, ({ user, params, body }) =>
  prisma.$transaction(async (tx) => {
    const d = await tx.discount.update({ where: { id: params.id }, data: body });
    await audit(tx, user, { action: "DISCOUNT_CHANGED", entityType: "DISCOUNT", entityId: d.id, detail: { code: d.code, ...body } });
    return d;
  }),
);

/* ---------------- subscriptions ---------------- */

api.get(
  "/subscriptions",
  {
    summary: "Subscriptions",
    query: z.object({ ...paging, status: text(20).optional(), audience: z.enum(["CLIENT", "FACILITY"]).optional() }),
  },
  async ({ query: q }) => {
    await refreshStatuses(prisma);
    const where: Prisma.SubscriptionWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.audience ? { plan: { audience: q.audience } } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.subscription.findMany({
        where,
        include: {
          plan: { select: { name: true, audience: true } },
          user: { select: { name: true, email: true } },
          facility: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        ...skipTake(q),
      }),
      prisma.subscription.count({ where }),
    ]);
    return { data, meta: meta(q, total) };
  },
);

api.post(
  "/subscriptions/grant",
  {
    ...CHANGE,
    summary: "Give a client or facility a plan without payment",
    status: 201,
    body: z
      .object({
        email: z.email().optional(),
        facilityId: text(40).optional(),
        planId: filled(40),
        cycle: z.enum(CYCLES),
        endsAt: instant,
        reason: filled(500),
      })
      .refine((b) => !!b.email !== !!b.facilityId, "Choose a client or a facility"),
  },
  async ({ user, body }) => {
    if (body.endsAt <= new Date()) throw new HttpError(400, "Choose an end date in the future.");
    const plan = await prisma.plan.findUnique({ where: { id: body.planId } });
    const client = body.email ? await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } }) : null;
    const facility = body.facilityId ? await prisma.facility.findUnique({ where: { id: body.facilityId } }) : null;
    if (!plan || (!client && !facility)) throw new HttpError(404, "Plan, client or facility not found.");
    if (facility?.parentId) throw new HttpError(409, "Branches are covered by the main facility's plan.");
    if (plan.audience !== (client ? "CLIENT" : "FACILITY")) throw new HttpError(400, "That plan is for the other kind of account.");
    const subject = client ? { userId: client.id } : { facilityId: facility!.id };
    return prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({ where: { ...subject, status: { in: ["ACTIVE", "GRACE"] } }, data: { status: "REPLACED" } });
      const s = await tx.subscription.create({
        data: {
          ...subject,
          planId: plan.id,
          cycle: body.cycle,
          status: "ACTIVE",
          currentPeriodStart: new Date(),
          currentPeriodEnd: body.endsAt,
          graceEndsAt: new Date(body.endsAt.getTime() + plan.graceDays * DAY),
          overrideReason: body.reason,
        },
      });
      await audit(tx, user, {
        action: "SUBSCRIPTION_GRANTED",
        entityType: "SUBSCRIPTION",
        entityId: s.id,
        facilityId: facility?.id,
        detail: { plan: plan.name, endsAt: body.endsAt.toISOString(), reason: body.reason },
      });
      return s;
    });
  },
);

api.patch(
  "/subscriptions/:id",
  { ...CHANGE, summary: "Extend or end a subscription", body: z.object({ endsAt: instant, reason: filled(500) }) },
  async ({ user, params, body }) => {
    const s = await prisma.subscription.findUnique({ where: { id: params.id }, include: { plan: true } });
    if (!s) throw new HttpError(404, "Subscription not found.");
    if (!["ACTIVE", "GRACE"].includes(s.status)) throw new HttpError(409, "This subscription has ended. Grant a new one instead.");
    const ends = body.endsAt <= new Date();
    await prisma.$transaction([
      prisma.subscription.update({
        where: { id: s.id },
        data: {
          currentPeriodEnd: body.endsAt,
          graceEndsAt: ends ? body.endsAt : new Date(body.endsAt.getTime() + s.plan.graceDays * DAY),
          status: ends ? "EXPIRED" : "ACTIVE",
          remindedAt: null,
          overrideReason: body.reason,
        },
      }),
      audit(prisma, user, {
        action: "SUBSCRIPTION_OVERRIDDEN",
        entityType: "SUBSCRIPTION",
        entityId: s.id,
        facilityId: s.facilityId,
        detail: { from: s.currentPeriodEnd.toISOString(), to: body.endsAt.toISOString(), reason: body.reason },
      }),
    ]);
    if (s.userId) {
      await logActivity({
        type: "SUBSCRIPTION_UPDATED",
        message: ends ? `Your ${s.plan.name} plan has ended.` : `Your ${s.plan.name} plan now runs until ${body.endsAt.toLocaleDateString("en-GB", { dateStyle: "medium" })}.`,
        userId: s.userId,
      });
    }
  },
);

/* ---------------- commission ---------------- */

api.get("/commission", { summary: "Commission rules" }, async () => ({
  data: await prisma.commissionRule.findMany({
    include: { facility: { select: { name: true } }, partner: { select: { name: true } } },
    orderBy: [{ active: "desc" }, { createdAt: "desc" }],
  }),
}));

api.post(
  "/commission",
  {
    ...CHANGE,
    summary: "Add a commission rule. Payments already taken keep the commission they had.",
    status: 201,
    body: z
      .object({
        purpose: z.enum(["APPOINTMENT", "PRODUCT_ORDER"]),
        facilityId: text(40).nullish(),
        partnerId: text(40).nullish(),
        categoryCode: text(40).nullish(),
        percentBps: z.number().int().min(0).max(10_000),
        fixedKobo: kobo,
        startsAt: instant.nullish(),
        endsAt: instant.nullish(),
        note: text(500).nullish(),
      })
      .refine((r) => !(r.purpose === "APPOINTMENT" && r.partnerId), "Appointments belong to facilities, not merchants")
      .refine((r) => !(r.purpose === "PRODUCT_ORDER" && (r.facilityId || r.categoryCode)), "Orders belong to merchants, not facilities"),
  },
  ({ user, body }) =>
    prisma.$transaction(async (tx) => {
      const r = await tx.commissionRule.create({ data: body });
      await audit(tx, user, {
        action: "COMMISSION_ADDED",
        entityType: "COMMISSION",
        entityId: r.id,
        facilityId: r.facilityId,
        partnerId: r.partnerId,
        detail: { purpose: r.purpose, percentBps: r.percentBps, fixedKobo: r.fixedKobo, categoryCode: r.categoryCode },
      });
      return r;
    }),
);

// Rules are switched off, never edited, so the terms behind past payments stay on record.
api.patch("/commission/:id", { ...CHANGE, summary: "Turn a commission rule on or off", body: z.object({ active: z.boolean() }) }, ({ user, params, body }) =>
  prisma.$transaction(async (tx) => {
    const r = await tx.commissionRule.update({ where: { id: params.id }, data: body });
    await audit(tx, user, { action: "COMMISSION_CHANGED", entityType: "COMMISSION", entityId: r.id, detail: body });
    return r;
  }),
);

/* ---------------- payments ---------------- */

/** Transfers waiting to be checked, flagged payments, and paid visits that were cancelled. */
const needsPerson: Prisma.TransactionWhereInput = {
  OR: [
    { attention: { not: null } },
    { gateway: TRANSFER, status: "PENDING", proofSentAt: { not: null } },
    {
      method: "PLATFORM",
      status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] },
      appointment: { status: "CANCELLED" },
    },
  ],
};

api.get(
  "/transactions",
  {
    summary: "Payments",
    query: z.object({
      ...paging,
      ...period,
      status: text(30).optional(),
      method: z.enum(["PLATFORM", "DIRECT", "FREE"]).optional(),
      search: text(120).optional(),
      /** Payments a person has to look at. */
      attention: flag.optional(),
    }),
  },
  async ({ query: q }) => {
    const where: Prisma.TransactionWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.method ? { method: q.method } : {}),
      ...(between(q) ? { createdAt: between(q) } : {}),
      AND: [
        q.attention ? needsPerson : {},
        q.search
          ? {
              OR: [
                { reference: { contains: q.search, mode: "insensitive" } },
                { receiptNumber: { contains: q.search, mode: "insensitive" } },
                { user: { email: { contains: q.search, mode: "insensitive" } } },
                { facility: { name: { contains: q.search, mode: "insensitive" } } },
              ],
            }
          : {},
      ],
    };
    const [data, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        include: {
          user: { select: { name: true, email: true } },
          facility: { select: { id: true, name: true } },
          partner: { select: { id: true, name: true } },
          appointment: { select: { status: true } },
          refunds: true,
        },
        orderBy: { createdAt: "desc" },
        ...skipTake(q),
      }),
      prisma.transaction.count({ where }),
    ]);
    return { data: data.map(({ intent: _intent, ...t }) => t), meta: meta(q, total) };
  },
);

const findPayment = async (id: string) => {
  const t = await prisma.transaction.findUnique({ where: { id } });
  if (!t) throw new HttpError(404, "Payment not found.");
  return t;
};

api.post("/transactions/:id/verify", { summary: "Check a payment with the provider again" }, async ({ params }) => {
  const t = await confirmPayment((await findPayment(params.id!)).reference);
  return { status: t.status };
});

api.post(
  "/transactions/:id/refund",
  {
    ...CHANGE,
    summary: "Refund all or part of a payment. For a bank transfer, record the money sent back.",
    body: z.object({ amountKobo: kobo.min(1), reason: filled(500), bankReference: text(120).optional() }),
  },
  ({ user, params, body }) => refundPayment(user, params.id!, body.amountKobo, body.reason, body.bankReference),
);

api.get("/transactions/:id/receipt", { summary: "Open the receipt for a bank transfer" }, async ({ params, res }) => {
  const proof = await prisma.paymentProof.findUnique({ where: { transactionId: params.id } });
  if (!proof) throw new HttpError(404, "No receipt has been sent.");
  sendFile(res, proof);
  return SENT;
});

api.post(
  "/transactions/:id/received",
  {
    ...CHANGE,
    summary: "Confirm a bank transfer has reached TakeHealth's account",
    body: z.object({ amountKobo: kobo.min(1), bankReference: filled(120) }),
  },
  async ({ user, params, body }) => {
    const { appointmentId } = await findPayment(params.id!);
    const note = appointmentId ? await lateNote(appointmentId) : null;
    return { status: (await confirmTransfer(user, params.id!, body, note)).status };
  },
);

api.post(
  "/transactions/:id/decline",
  { ...CHANGE, summary: "Say a bank transfer hasn't arrived. The client can send another receipt.", body: z.object({ reason: filled(500) }) },
  ({ user, params, body }) => declineTransfer(user, params.id!, body.reason),
);

api.post(
  "/transactions/:id/reverse",
  { ...CHANGE, summary: "Record money the bank already took back", body: z.object({ reason: filled(500) }) },
  async ({ user, params, body }) => ({ status: (await reversePayment(user, params.id!, body.reason)).status }),
);

api.post(
  "/transactions/:id/resolve",
  { ...CHANGE, summary: "Mark a flagged payment as dealt with", body: z.object({ note: filled(500) }) },
  async ({ user, params, body }) => {
    const t = await findPayment(params.id!);
    await prisma.$transaction([
      prisma.transaction.update({ where: { id: t.id }, data: { attention: null } }),
      audit(prisma, user, {
        action: "PAYMENT_RESOLVED",
        entityType: "TRANSACTION",
        entityId: t.id,
        facilityId: t.facilityId,
        partnerId: t.partnerId,
        detail: { was: t.attention, note: body.note },
      }),
    ]);
  },
);

/* ---------------- settlements ---------------- */

api.get("/settlements", { summary: "What each provider is owed, and what has been paid", query: z.object(paging) }, async ({ query: q }) => {
  const [owed, settlements, total] = await Promise.all([
    prisma.ledgerEntry.groupBy({ by: ["facilityId", "partnerId"], where: { settlementId: null }, _sum: { amountKobo: true } }),
    prisma.settlement.findMany({
      include: {
        facility: { select: { name: true, bankName: true, bankAccountName: true, bankAccountNumber: true } },
        partner: { select: { name: true, bankName: true, bankAccountName: true, bankAccountNumber: true } },
      },
      orderBy: { createdAt: "desc" },
      ...skipTake(q),
    }),
    prisma.settlement.count(),
  ]);
  const [facilities, partners] = await Promise.all([
    prisma.facility.findMany({ where: { id: { in: owed.flatMap((o) => o.facilityId ?? []) } }, select: { id: true, name: true, bankAccountNumber: true } }),
    prisma.partnerOrganisation.findMany({ where: { id: { in: owed.flatMap((o) => o.partnerId ?? []) } }, select: { id: true, name: true, bankAccountNumber: true } }),
  ]);
  const who = new Map([...facilities, ...partners].map((x) => [x.id, x]));
  return {
    owed: owed
      .map((o) => {
        const p = who.get((o.facilityId ?? o.partnerId)!);
        return {
          facilityId: o.facilityId,
          partnerId: o.partnerId,
          name: p?.name ?? "Unknown",
          hasBankDetails: !!p?.bankAccountNumber,
          amountKobo: o._sum.amountKobo ?? 0,
        };
      })
      .filter((o) => o.amountKobo !== 0)
      .sort((a, b) => b.amountKobo - a.amountKobo),
    settlements: settlements.map(({ facility, partner, ...s }) => ({ ...s, payee: facility ?? partner })),
    meta: meta(q, total),
  };
});

api.post(
  "/settlements",
  {
    ...CHANGE,
    summary: "Gather everything owed to a provider into one settlement",
    status: 201,
    body: z
      .object({ facilityId: text(40).nullish(), partnerId: text(40).nullish() })
      .refine((b) => !!b.facilityId !== !!b.partnerId, "Choose one provider"),
  },
  ({ user, body }) => {
    const payee: Payee = body.facilityId ? { facilityId: body.facilityId } : { partnerId: body.partnerId! };
    return createSettlement(user, payee);
  },
);

api.post(
  "/settlements/:id",
  {
    ...CHANGE,
    summary: "Record the bank transfer, or cancel a settlement not yet paid",
    body: z
      .object({ status: z.enum(["PAID", "CANCELLED"]), bankReference: text(120).optional() })
      .refine((b) => b.status !== "PAID" || !!b.bankReference, { path: ["bankReference"], message: "Enter the bank's reference" }),
  },
  async ({ user, params, body }) => {
    const s = await prisma.settlement.findUnique({ where: { id: params.id } });
    if (!s) throw new HttpError(404, "Settlement not found.");
    await prisma.$transaction(async (tx) => {
      if (s.facilityId) await lock(tx, "facility", s.facilityId);
      const { count } = await tx.settlement.updateMany({
        where: { id: s.id, status: "PENDING" },
        data: body.status === "PAID" ? { status: "PAID", bankReference: body.bankReference, paidBy: user.id, paidAt: new Date() } : { status: "CANCELLED" },
      });
      if (!count) throw new HttpError(409, "This settlement is already paid or cancelled.");
      if (body.status === "CANCELLED") {
        await tx.ledgerEntry.updateMany({ where: { settlementId: s.id }, data: { settlementId: null } });
      }
      await audit(tx, user, {
        action: `SETTLEMENT_${body.status}`,
        entityType: "SETTLEMENT",
        entityId: s.id,
        facilityId: s.facilityId,
        partnerId: s.partnerId,
        detail: { amountKobo: s.amountKobo, bankReference: body.bankReference ?? null },
      });
    });
    if (body.status === "PAID" && s.facilityId) {
      const staff = await prisma.facilityStaff.findMany({
        where: { facilityId: s.facilityId, OR: [{ isOwner: true }, { permissions: { has: "FINANCE" } }] },
      });
      for (const { userId } of staff) {
        await logActivity({ type: "PAYMENT_RECEIVED", message: `TakeHealth paid you ${naira(s.amountKobo)} (${s.reference}).`, userId });
      }
    }
  },
);

/* ---------------- reconciliation ---------------- */

api.get("/reconciliation", { summary: "Totals for a period, and anything that doesn't add up", query: z.object(period) }, async ({ query: q }) => {
  const when = between(q);
  const paid: Prisma.TransactionWhereInput = {
    status: { in: ["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED", "REVERSED"] },
    ...(when ? { paidAt: when } : {}),
  };
  const [totals, refunds, settled, owed, stale, attention, checked] = await Promise.all([
    prisma.transaction.groupBy({
      by: ["method", "purpose"],
      where: paid,
      _count: true,
      _sum: { amountKobo: true, commissionKobo: true, payableKobo: true, refundedKobo: true },
    }),
    prisma.refund.groupBy({ by: ["status", "kind"], where: when ? { createdAt: when } : {}, _count: true, _sum: { amountKobo: true } }),
    prisma.settlement.groupBy({ by: ["status"], where: when ? { createdAt: when } : {}, _count: true, _sum: { amountKobo: true } }),
    prisma.ledgerEntry.aggregate({ where: { settlementId: null }, _sum: { amountKobo: true } }),
    prisma.transaction.findMany({
      where: { method: "PLATFORM", status: "PENDING", createdAt: { lt: new Date(Date.now() - DAY) } },
      select: { id: true, reference: true, amountKobo: true, description: true, createdAt: true },
      take: 100,
    }),
    prisma.transaction.count({ where: needsPerson }),
    prisma.transaction.findMany({
      where: { ...paid, method: "PLATFORM", purpose: { not: "SUBSCRIPTION" } },
      select: {
        id: true,
        reference: true,
        payableKobo: true,
        ledger: { select: { amountKobo: true } },
        refunds: { where: { status: { not: "FAILED" } }, select: { amountKobo: true, commissionBackKobo: true } },
      },
    }),
  ]);
  return {
    totals: totals.map((t) => ({ method: t.method, purpose: t.purpose, count: t._count, ...t._sum })),
    refunds: refunds.map((r) => ({ status: r.status, kind: r.kind, count: r._count, amountKobo: r._sum.amountKobo ?? 0 })),
    settlements: settled.map((s) => ({ status: s.status, count: s._count, amountKobo: s._sum.amountKobo ?? 0 })),
    owedNowKobo: owed._sum.amountKobo ?? 0,
    needAttention: attention,
    stalePayments: stale,
    // Each payment's ledger must equal what it promised the provider, less refunds.
    outOfBalance: checked
      .map((t) => ({
        id: t.id,
        reference: t.reference,
        expectedKobo: t.payableKobo - t.refunds.reduce((sum, r) => sum + r.amountKobo - r.commissionBackKobo, 0),
        ledgerKobo: t.ledger.reduce((sum, e) => sum + e.amountKobo, 0),
      }))
      .filter((t) => t.expectedKobo !== t.ledgerKobo),
  };
});

api.post("/jobs/run", { summary: "Run expiry checks and reminders now" }, () => runJobs());

export default api.router;
