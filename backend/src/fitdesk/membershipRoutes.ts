import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { audit } from "../lib/audit.js";
import { lock } from "../lib/audit.js";
import { apiGroup, filled, HttpError, kobo, meta, paging, skipTake, text } from "../lib/http.js";
import { accessOf, need } from "./access.js";
import { addDays, afterFreeze, discountOf, effectiveStatus, remainingDays, settleCycle } from "./membership.js";
import { currentStreak, lagosStamp } from "./insights.js";

const api = apiGroup("/api/fitdesk", "FitDesk: membership", "user");

const METHODS = ["CASH", "TRANSFER", "POS", "ONLINE"] as const;
const key = z.string().trim().min(8, "Use a unique key of at least 8 characters").max(80);
const has = (value: string) => ({ contains: value, mode: "insensitive" as const });

const standing = (m: { status: string; startsAt: Date | null; expiresAt: Date | null; frozenAt: Date | null } | null, now = new Date()) => ({
  status: effectiveStatus(m, now),
  startsAt: m?.startsAt ?? null,
  expiresAt: m?.expiresAt ?? null,
  remainingDays: remainingDays(m, now),
});

/* ---------------- plans ---------------- */

const planBody = z.object({
  features: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  name: filled(80),
  description: text(500).optional(),
  priceKobo: kobo,
  durationDays: z.number().int().min(1).max(3660),
  active: z.boolean().default(true),
});

api.get("/plans", { summary: "Gym membership plans", query: z.object({ all: z.enum(["true", "false"]).optional() }) }, async ({ user, query: q }) => {
  const { access } = await accessOf(user);
  const staff = access.pages.includes("membership.view");
  // Anyone signed in may see what is for sale; only staff see retired plans.
  const plans = await prisma.gymPlan.findMany({ where: staff && q.all === "true" ? {} : { active: true }, orderBy: { priceKobo: "asc" } });
  if (!staff) return plans;
  // A member is enrolled on the plan they last paid for, while that membership is still running.
  const counts = await prisma.$queryRaw<{ planId: string; n: number }[]>`
    SELECT c."planId", COUNT(*)::int AS n
    FROM "membership" m
    JOIN LATERAL (SELECT "planId" FROM "membership_cycle" WHERE "membershipId" = m.id AND status = 'PAID' ORDER BY "startsAt" DESC LIMIT 1) c ON true
    WHERE m.status = 'ACTIVE' AND m."expiresAt" > now() GROUP BY 1`;
  const enrolled = new Map(counts.map((c) => [c.planId, c.n]));
  return plans.map((p) => ({ ...p, enrolled: enrolled.get(p.id) ?? 0 }));
});

api.post("/plans", { summary: "Create a membership plan", body: planBody, status: 201 }, async ({ user, body }) => {
  await need(user, "membership.manage");
  return prisma.$transaction(async (tx) => {
    const plan = await tx.gymPlan.create({ data: body });
    await audit(tx, user, { action: "GYM_PLAN_CREATED", entityType: "gym_plan", entityId: plan.id, detail: body });
    return plan;
  });
});

api.patch("/plans/:id", { summary: "Change a plan. People who already paid keep what they paid for", body: planBody.partial() }, async ({ user, params, body }) => {
  await need(user, "membership.manage");
  return prisma.$transaction(async (tx) => {
    const plan = await tx.gymPlan.update({ where: { id: params.id }, data: body });
    await audit(tx, user, { action: "GYM_PLAN_CHANGED", entityType: "gym_plan", entityId: plan.id, detail: body });
    return plan;
  });
});

/* ---------------- sell and renew ---------------- */

const view = (m: Prisma.MembershipGetPayload<{ include: { cycles: { include: { payments: true } } } }>) => ({
  ...standing(m),
  id: m.id,
  patientId: m.patientId,
  cycles: m.cycles.map((c) => ({
    id: c.id, planName: c.planName, durationDays: c.durationDays, priceKobo: c.priceKobo, discountKobo: c.discountKobo,
    dueKobo: c.dueKobo, paidKobo: c.paidKobo, startWeightKg: c.startWeightKg, endWeightKg: c.endWeightKg, status: c.status, startsAt: c.startsAt, endsAt: c.endsAt, createdAt: c.createdAt,
    payments: c.payments.map((p) => ({ id: p.id, amountKobo: p.amountKobo, method: p.method, reference: p.reference, createdAt: p.createdAt })),
  })),
});
const full = { cycles: { orderBy: { createdAt: "desc" as const }, include: { payments: { orderBy: { createdAt: "asc" as const } } } } };

api.post(
  "/members/:patientId/membership/cycles",
  {
    summary: "Start a membership, or renew it. Safe to send twice: the same key returns the same result",
    status: 201,
    body: z.object({
      planId: filled(40),
      discount: z.object({ percentBps: z.number().int().min(0).max(10_000).optional(), amountKobo: kobo.optional() }).optional(),
      amountPaidKobo: kobo.default(0),
      method: z.enum(METHODS).optional(),
      reference: text(80).optional(),
      idempotencyKey: key,
    }),
  },
  async ({ user, params, body }) => {
    await need(user, "membership.manage");
    if (body.amountPaidKobo > 0 && !body.method) throw new HttpError(400, "Say how the payment was made.");
    const result = await prisma.$transaction(async (tx) => {
      await lock(tx, "patient", params.patientId);
      const patient = await tx.patient.findUnique({ where: { id: params.patientId } });
      if (!patient) throw new HttpError(404, "Member not found.");

      const again = await tx.membershipCycle.findUnique({ where: { idempotencyKey: body.idempotencyKey }, include: { membership: true } });
      if (again) {
        if (again.membership.patientId !== patient.id) throw new HttpError(409, "That key was used for someone else.", "KEY_REUSED");
        return { replayed: true, membershipId: again.membershipId };
      }

      const plan = await tx.gymPlan.findUnique({ where: { id: body.planId } });
      if (!plan || !plan.active) throw new HttpError(400, "Choose an active plan.");
      let membership = await tx.membership.findUnique({ where: { patientId: patient.id }, include: { cycles: true } });
      if (membership?.status === "CANCELLED") throw new HttpError(409, "This membership was cancelled.", "CANCELLED");
      if (membership?.status === "FROZEN") throw new HttpError(409, "Reactivate the frozen membership before renewing.", "FROZEN");
      if (membership?.cycles.some((c) => c.status === "AWAITING_PAYMENT")) {
        throw new HttpError(409, "There is an unpaid purchase. Finish paying for it first.", "UNPAID_CYCLE");
      }
      membership ??= await tx.membership.create({ data: { patientId: patient.id, status: "PENDING" }, include: { cycles: true } });

      const discountKobo = discountOf(plan.priceKobo, body.discount);
      const dueKobo = plan.priceKobo - discountKobo;
      if (body.amountPaidKobo > dueKobo) throw new HttpError(400, "That is more than is owed.");
      const cycle = await tx.membershipCycle.create({
        data: {
          membershipId: membership.id, planId: plan.id, planName: plan.name, durationDays: plan.durationDays,
          priceKobo: plan.priceKobo, discountKobo, dueKobo, paidKobo: body.amountPaidKobo,
          status: "AWAITING_PAYMENT", idempotencyKey: body.idempotencyKey, createdBy: user.id,
        },
      });
      if (body.amountPaidKobo > 0) {
        await tx.gymPayment.create({
          data: { cycleId: cycle.id, patientId: patient.id, amountKobo: body.amountPaidKobo, method: body.method!, reference: body.reference, idempotencyKey: `${body.idempotencyKey}:first`, recordedBy: user.id },
        });
      }
      if (body.amountPaidKobo >= dueKobo) await settleCycle(tx, cycle.id);
      await audit(tx, user, {
        action: membership.cycles.length ? "MEMBERSHIP_RENEWED" : "MEMBERSHIP_STARTED", entityType: "patient", entityId: patient.id,
        detail: { plan: plan.name, priceKobo: plan.priceKobo, discountKobo, paidKobo: body.amountPaidKobo },
      });
      return { replayed: false, membershipId: membership.id };
    });
    const m = await prisma.membership.findUniqueOrThrow({ where: { id: result.membershipId }, include: full });
    return { replayed: result.replayed, ...view(m) };
  },
);

const bodyWeight = z.number().min(20).max(400).nullable().optional();
api.put(
  "/membership-cycles/:id/weights",
  { summary: "Record the member's weight at the start and end of a membership period", body: z.object({ startWeightKg: bodyWeight, endWeightKg: bodyWeight }) },
  async ({ user, params, body }) => {
    await need(user, "membership.manage");
    return prisma.$transaction(async (tx) => {
      const cycle = await tx.membershipCycle.findUnique({ where: { id: params.id }, include: { membership: { select: { patientId: true } } } });
      if (!cycle) throw new HttpError(404, "Membership period not found.");
      await tx.membershipCycle.update({ where: { id: cycle.id }, data: body });
      await audit(tx, user, { action: "MEMBERSHIP_WEIGHT_RECORDED", entityType: "patient", entityId: cycle.membership.patientId });
      return { success: true };
    });
  },
);

api.post(
  "/membership-cycles/:id/payments",
  {
    summary: "Record a payment towards an unpaid purchase. Safe to send twice",
    status: 201,
    body: z.object({ amountKobo: kobo.min(1), method: z.enum(METHODS), reference: text(80).optional(), idempotencyKey: key }),
  },
  async ({ user, params, body }) => {
    await need(user, "membership.manage");
    const patientId = (await prisma.membershipCycle.findUnique({ where: { id: params.id }, include: { membership: true } }))?.membership.patientId;
    if (!patientId) throw new HttpError(404, "Purchase not found.");
    await prisma.$transaction(async (tx) => {
      await lock(tx, "patient", patientId);
      if (await tx.gymPayment.findUnique({ where: { idempotencyKey: body.idempotencyKey } })) return; // already recorded
      const cycle = await tx.membershipCycle.findUniqueOrThrow({ where: { id: params.id } });
      if (cycle.status !== "AWAITING_PAYMENT") throw new HttpError(409, "This purchase is not waiting for payment.", "NOT_AWAITING");
      if (cycle.paidKobo + body.amountKobo > cycle.dueKobo) throw new HttpError(400, "That is more than is still owed.");
      await tx.gymPayment.create({ data: { cycleId: cycle.id, patientId, amountKobo: body.amountKobo, method: body.method, reference: body.reference, idempotencyKey: body.idempotencyKey, recordedBy: user.id } });
      const paidKobo = cycle.paidKobo + body.amountKobo;
      await tx.membershipCycle.update({ where: { id: cycle.id }, data: { paidKobo } });
      if (paidKobo >= cycle.dueKobo) await settleCycle(tx, cycle.id);
      await audit(tx, user, { action: "GYM_PAYMENT_RECORDED", entityType: "patient", entityId: patientId, detail: { amountKobo: body.amountKobo, method: body.method } });
    });
    return view(await prisma.membership.findUniqueOrThrow({ where: { patientId }, include: full }));
  },
);

/* ---------------- freeze and reactivate ---------------- */

api.post("/members/:patientId/membership/freeze", { summary: "Freeze a running membership. Its remaining days are held" }, async ({ user, params }) => {
  await need(user, "membership.manage");
  await prisma.$transaction(async (tx) => {
    await lock(tx, "patient", params.patientId);
    const m = await tx.membership.findUnique({ where: { patientId: params.patientId } });
    if (!m || effectiveStatus(m) !== "ACTIVE") throw new HttpError(409, "Only a running membership can be frozen.", "NOT_ACTIVE");
    await tx.membership.update({ where: { id: m.id }, data: { status: "FROZEN", frozenAt: new Date() } });
    await audit(tx, user, { action: "MEMBERSHIP_FROZEN", entityType: "patient", entityId: params.patientId });
  });
  return view(await prisma.membership.findUniqueOrThrow({ where: { patientId: params.patientId }, include: full }));
});

api.post("/members/:patientId/membership/reactivate", { summary: "Reactivate a frozen membership. The frozen days are added back" }, async ({ user, params }) => {
  await need(user, "membership.manage");
  await prisma.$transaction(async (tx) => {
    await lock(tx, "patient", params.patientId);
    const m = await tx.membership.findUnique({ where: { patientId: params.patientId } });
    if (!m || m.status !== "FROZEN" || !m.expiresAt || !m.frozenAt) throw new HttpError(409, "This membership is not frozen.", "NOT_FROZEN");
    await tx.membership.update({ where: { id: m.id }, data: { status: "ACTIVE", frozenAt: null, expiresAt: afterFreeze(m.expiresAt, m.frozenAt) } });
    await audit(tx, user, { action: "MEMBERSHIP_REACTIVATED", entityType: "patient", entityId: params.patientId });
  });
  return view(await prisma.membership.findUniqueOrThrow({ where: { patientId: params.patientId }, include: full }));
});

/* ---------------- reading ---------------- */

api.get("/me/membership", { summary: "My own membership: status, expiry and days left" }, async ({ user }) => {
  const { patientId } = await accessOf(user);
  if (!patientId) throw new HttpError(404, "You do not have a gym membership.");
  const m = await prisma.membership.findUnique({ where: { patientId }, include: full });
  return m ? view(m) : { status: "NONE", remainingDays: 0, expiresAt: null, startsAt: null, cycles: [] };
});

api.get("/members/:patientId/membership", { summary: "A member's membership, renewals and payments" }, async ({ user, params }) => {
  await need(user, "membership.view");
  const m = await prisma.membership.findUnique({ where: { patientId: params.patientId }, include: full });
  return m ? view(m) : { status: "NONE", remainingDays: 0, expiresAt: null, startsAt: null, cycles: [] };
});

const STATUS = ["ACTIVE", "EXPIRED", "FROZEN", "PENDING", "CANCELLED"] as const;

api.get(
  "/memberships",
  { summary: "Memberships, filterable", query: z.object({ ...paging, status: z.enum(STATUS).optional(), search: text(120).optional(), only: z.enum(["expiring", "inside"]).optional() }) },
  async ({ user, query: q }) => {
    await need(user, "membership.view");
    const now = new Date();
    // An open visit older than this was never closed, so the person is not counted as still inside.
    const open = { checkOutAt: null, autoClosed: false, checkInAt: { gt: addDays(now, -0.67) } };
    const patientWhere: Prisma.PatientWhereInput = {
      ...(q.search && { OR: [{ firstName: has(q.search) }, { lastName: has(q.search) }, { memberNumber: has(q.search) }, { phone: has(q.search) }] }),
      ...(q.only === "inside" && { attendance: { some: open } }),
    };
    const where: Prisma.MembershipWhereInput = {
      ...(q.only === "expiring" && { status: "ACTIVE", expiresAt: { gt: now, lte: addDays(now, 7) } }),
      ...(q.status === "ACTIVE" && { status: "ACTIVE", expiresAt: { gt: now } }),
      ...(q.status === "EXPIRED" && { status: "ACTIVE", expiresAt: { lte: now } }),
      ...(q.status && !["ACTIVE", "EXPIRED"].includes(q.status) && { status: q.status }),
      ...(Object.keys(patientWhere).length && { patient: patientWhere }),
    };
    const [rows, total, inGym] = await Promise.all([
      prisma.membership.findMany({
        where, orderBy: { expiresAt: "asc" }, ...skipTake(q),
        include: { patient: { select: { firstName: true, lastName: true, memberNumber: true, phone: true } }, cycles: { orderBy: { createdAt: "desc" }, take: 1 } },
      }),
      prisma.membership.count({ where }),
      prisma.membership.count({ where: { patient: { attendance: { some: open } } } }),
    ]);

    // Visits and trainers for this page of members only.
    const ids = rows.map((m) => m.patientId);
    const [visits, trainers] = await Promise.all([
      prisma.attendance.findMany({ where: { patientId: { in: ids }, checkInAt: { gt: addDays(now, -400) } }, select: { patientId: true, checkInAt: true, checkOutAt: true, autoClosed: true } }),
      prisma.trainerAssignment.findMany({ where: { patientId: { in: ids }, endedAt: null }, select: { patientId: true, trainer: { select: { name: true } } } }),
    ]);
    const today = lagosStamp(now);
    const dayOfMonth = Number(today.slice(8, 10));
    const trainerOf = new Map(trainers.map((t) => [t.patientId, t.trainer.name]));
    const visitsOf = (patientId: string) => {
      const own = visits.filter((v) => v.patientId === patientId);
      const days = own.map((v) => lagosStamp(v.checkInAt));
      return {
        inside: own.some((v) => !v.checkOutAt && !v.autoClosed && v.checkInAt > open.checkInAt.gt),
        streakDays: currentStreak(days, today),
        // The share of this month's days, so far, on which they came in.
        monthRatePercent: Math.round((new Set(days.filter((d) => d.startsWith(today.slice(0, 7)))).size / dayOfMonth) * 100),
      };
    };
    return {
      data: rows.map((m) => ({
        id: m.id, patientId: m.patientId, name: `${m.patient.firstName} ${m.patient.lastName}`.trim(),
        memberNumber: m.patient.memberNumber, phone: m.patient.phone, plan: m.cycles[0]?.planName ?? null,
        cycleDays: m.cycles[0]?.durationDays ?? null,
        unpaidKobo: m.cycles[0]?.status === "AWAITING_PAYMENT" ? m.cycles[0].dueKobo - m.cycles[0].paidKobo : 0,
        trainer: trainerOf.get(m.patientId) ?? null,
        ...visitsOf(m.patientId),
        ...standing(m, now),
      })),
      meta: meta(q, total),
      inGym,
    };
  },
);

api.get(
  "/memberships/expiring",
  { summary: "Running memberships that end soon", query: z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }) },
  async ({ user, query: q }) => {
    await need(user, "membership.view");
    const now = new Date();
    const rows = await prisma.membership.findMany({
      where: { status: "ACTIVE", expiresAt: { gt: now, lte: addDays(now, q.days) } },
      orderBy: { expiresAt: "asc" },
      include: { patient: { select: { firstName: true, lastName: true, phone: true, memberNumber: true } } },
    });
    return rows.map((m) => ({
      patientId: m.patientId, name: `${m.patient.firstName} ${m.patient.lastName}`.trim(), phone: m.patient.phone,
      memberNumber: m.patient.memberNumber, expiresAt: m.expiresAt, remainingDays: remainingDays(m, now),
    }));
  },
);

export default api.router;
