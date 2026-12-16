import type { Facility } from "@prisma/client";
import { z } from "zod";
import { auth } from "../auth.js";
import { prisma } from "../db.js";
import { logActivity, type ActivityType } from "../lib/activity.js";
import { audit, lock } from "../lib/audit.js";
import {
  fmtWhen,

  ownFacility,
  PERMISSIONS,
  reschedule,
  rootId,
} from "../lib/facilities.js";
import { apiGroup, day, filled, HttpError, kobo, meta, paging, reference, skipTake, text } from "../lib/http.js";
import {
  checkAgreement,
  checklist,
  documentBody,
  documentFields,
  EDITABLE,
  isLive,
  missingForFacility,
  requirementsFor,
  saveDocument,
  sendDocument,
} from "../lib/onboarding.js";
import { owedTo } from "../lib/payments.js";
import { getSetting } from "../lib/settings.js";
import { subscriptionEndpoints } from "../lib/shared.js";
import { checkLimit } from "../lib/subscriptions.js";

// Facility owners and their staff. `ownFacility` guards every endpoint that names a facility.
const api = apiGroup("/api/partner", "Facility", "user");

api.post(
  "/account",
  {
    summary: "Create a login for a facility, insurer or merchant",
    access: "public",
    status: 201,
    body: z.object({
      name: filled(200),
      email: z.email().max(320),
      password: z.string().min(8, "Use at least 8 characters").max(128),
    }),
  },
  async ({ body }) => {
    const email = body.email.toLowerCase();
    // As for clients: nobody may take an email that is on someone's records or registration.
    const [user, registration, patient] = await Promise.all([
      prisma.user.findUnique({ where: { email } }),
      prisma.clientRegistration.findFirst({ where: { email } }),
      prisma.patient.findFirst({ where: { email } }),
    ]);
    if (user) throw new HttpError(409, "This email already has an account. Sign in instead.", "EMAIL_TAKEN");
    if (registration || patient) {
      throw new HttpError(
        409,
        "This email belongs to a TakeHealth client registration. Use another email for your business.",
        "REGISTRATION_EXISTS",
      );
    }
    const created = await auth.api.signUpEmail({ body: { name: body.name, email, password: body.password } });
    return { token: created.token, user: { id: created.user.id, name: body.name, email, role: "CLIENT" } };
  },
);

/* ---------------- the application ---------------- */

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, "Use a time like 08:30");
const optional = (max: number) => text(max).nullish().transform((v) => (v === "" ? null : v));
const website = z
  .url({ protocol: /^https?$/, error: "Use a full address, like https://example.com" })
  .max(300)
  .nullish()
  .or(z.literal("").transform(() => null));

/** What staff may change at any time. */
const everyday = {
  description: optional(3000),
  phone: optional(40),
  email: z.email().max(320).nullish().or(z.literal("").transform(() => null)),
  website,
  hours: z
    .array(
      z
        .object({ day: z.number().int().min(0).max(6), open: time, close: time })
        .refine((h) => h.open < h.close, "Closing time must be after opening time"),
    )
    .max(21)
    .optional(),
  slotMinutes: z.number().int().min(5).max(480).optional(),
  slotCapacity: z.number().int().min(1).max(200).optional(),
  acceptsDirect: z.boolean().optional(),
  acceptsPlatform: z.boolean().optional(),
};
/** What TakeHealth verified. Fixed once the application is sent. */
const verified = {
  name: filled(200).optional(),
  registrationNumber: optional(80),
  categoryCode: optional(40),
  type: optional(100),
  ownershipType: optional(60),
  ownerName: optional(200),
  contactName: optional(200),
  contactRole: optional(100),
  contactPhone: optional(40),
  contactEmail: z.email().max(320).nullish().or(z.literal("").transform(() => null)),
  address: optional(500),
  city: optional(100),
  lga: optional(100),
  state: optional(60),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  answers: z.record(text(80), text(1000)).optional(),
  insuranceClaims: z
    .array(z.object({ organisation: filled(200), number: text(120) }))
    .max(30)
    .optional(),
};
export const facilityPatch = z.object({ ...verified, ...everyday });

async function requirementsOf(f: Facility) {
  return requirementsFor({ subject: "FACILITY", categoryCode: f.categoryCode, state: f.state });
}

export async function applicationOf(f: Facility) {
  const [requirements, documents, services, agreement] = await Promise.all([
    requirementsOf(f),
    prisma.onboardingDocument.findMany({ where: { facilityId: f.id }, select: documentFields }),
    prisma.facilityService.count({ where: { facilityId: f.id, active: true } }),
    getSetting("agreement"),
  ]);
  const items = checklist(requirements, documents, f.answers as Record<string, string>);
  return {
    checklist: items,
    missing: missingForFacility(f, items, services),
    agreementVersion: agreement?.version ?? null,
  };
}

/** Everything except what is for TakeHealth only. */
function forStaff({ adminNotes: _notes, reviewedBy: _by, providerId: _provider, ...f }: Facility) {
  return { ...f, listed: isLive(f), editable: EDITABLE.includes(f.status) };
}

api.get("/requirements", {
  summary: "Documents and answers asked for, by category and state",
  query: z.object({ category: text(40).optional(), state: text(60).optional() }),
}, async ({ query }) => ({
  data: await requirementsFor({ subject: "FACILITY", categoryCode: query.category, state: query.state }),
}));

api.get("/facilities", { summary: "Facilities I work for" }, async ({ user }) => {
  const rows = await prisma.facilityStaff.findMany({
    where: { userId: user.id },
    include: { facility: true },
    orderBy: { createdAt: "asc" },
  });
  return {
    data: rows.map(({ facility: f, isOwner, permissions }) => ({
      id: f.id,
      reference: f.reference,
      name: f.name,
      status: f.status,
      listed: isLive(f),
      parentId: f.parentId,
      isOwner,
      permissions,
    })),
  };
});

api.post(
  "/facilities",
  {
    summary: "Start an application, or add a branch",
    status: 201,
    body: z.object({ name: filled(200), parentId: text(40).optional() }),
  },
  async ({ user, body }) => {
    const parent = body.parentId ? await ownFacility(user, body.parentId, "PROFILE") : null;
    if (parent?.parentId) throw new HttpError(409, "Add branches to the main facility.");
    if (!parent) {
      const drafts = await prisma.facilityStaff.count({
        where: { userId: user.id, isOwner: true, facility: { status: "DRAFT", parentId: null } },
      });
      if (drafts >= 5) throw new HttpError(409, "You have several unfinished applications. Finish one of those first.");
    }
    const created = await prisma.$transaction(async (tx) => {
      if (parent) {
        await lock(tx, "facility", parent.id);
        const used = await tx.facility.count({ where: { parentId: parent.id } });
        await checkLimit(tx, { facilityId: parent.id }, "max_branches", used, "branches");
      }
      const f = await tx.facility.create({
        data: {
          reference: reference("FAC", 8),
          name: body.name,
          ...(parent
            ? {
                parentId: parent.id,
                registrationNumber: parent.registrationNumber,
                categoryCode: parent.categoryCode,
                type: parent.type,
                ownershipType: parent.ownershipType,
                ownerName: parent.ownerName,
              }
            : {}),
          staff: { create: { userId: user.id, isOwner: true } },
        },
      });
      await audit(tx, user, { action: "FACILITY_CREATED", entityType: "FACILITY", entityId: f.id, facilityId: f.id });
      return f;
    });
    return forStaff(created);
  },
);

api.get("/facilities/:id", { summary: "One of my facilities, with its checklist" }, async ({ user, params }) => {
  const f = await ownFacility(user, params.id!);
  const [me, branches, application] = await Promise.all([
    prisma.facilityStaff.findUniqueOrThrow({
      where: { facilityId_userId: { facilityId: f.id, userId: user.id } },
      select: { isOwner: true, permissions: true },
    }),
    prisma.facility.findMany({
      where: { parentId: f.id, staff: { some: { userId: user.id } } },
      select: { id: true, name: true, status: true, city: true, state: true },
    }),
    applicationOf(f),
  ]);
  const finance = me.isOwner || me.permissions.includes("FINANCE");
  const { bankAccountNumber, ...rest } = forStaff(f);
  return {
    ...rest,
    // The full number never comes back, so a stolen session can't read it.
    bankAccountNumber: finance && bankAccountNumber ? `••••••${bankAccountNumber.slice(-4)}` : null,
    me,
    branches,
    ...application,
  };
});

api.patch(
  "/facilities/:id",
  { summary: "Save the application, or update a live listing", body: facilityPatch },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "PROFILE");
    const fixed = Object.keys(verified).filter((k) => body[k as keyof typeof body] !== undefined);
    if (fixed.length && !EDITABLE.includes(f.status)) {
      throw new HttpError(
        409,
        ["SUBMITTED", "UNDER_REVIEW"].includes(f.status)
          ? "Your application is being reviewed, so these details can't change now."
          : "TakeHealth verified these details. Contact the team to change them.",
        "LOCKED",
      );
    }
    if (body.categoryCode) {
      const category = await prisma.facilityCategory.findFirst({ where: { code: body.categoryCode, active: true } });
      if (!category) throw new HttpError(400, "Choose a category from the list.");
    }
    const { categoryCode, ...data } = body;
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.facility.update({
        where: { id: f.id },
        data: {
          ...data,
          name: data.name,
          ...(categoryCode !== undefined
            ? { category: categoryCode ? { connect: { code: categoryCode } } : { disconnect: true } }
            : {}),
        },
      });
      await audit(tx, user, {
        action: "FACILITY_UPDATED",
        entityType: "FACILITY",
        entityId: f.id,
        facilityId: f.id,
        detail: { fields: Object.keys(body).filter((k) => body[k as keyof typeof body] !== undefined) },
      });
      return row;
    });
    const { bankAccountNumber: _hidden, ...rest } = forStaff(saved);
    return { ...rest, ...(await applicationOf(saved)) };
  },
);

api.post(
  "/facilities/:id/submit",
  {
    summary: "Accept the agreement and send the application",
    body: z.object({ agreementVersion: filled(40), accepted: z.literal(true) }),
  },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "PROFILE");
    if (!EDITABLE.includes(f.status)) throw new HttpError(409, "This application has already been sent.");
    checkAgreement(await getSetting("agreement"), body.agreementVersion);
    const { missing } = await applicationOf(f);
    if (missing.length) {
      throw new HttpError(409, `Still needed: ${missing.join(", ")}.`, "INCOMPLETE", { missing });
    }
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.facility.updateMany({
        where: { id: f.id, status: { in: EDITABLE } },
        data: {
          status: "SUBMITTED",
          submittedAt: new Date(),
          agreementVersion: body.agreementVersion,
          agreementAcceptedAt: new Date(),
          agreementAcceptedBy: user.id,
        },
      });
      if (!count) throw new HttpError(409, "This application has already been sent.");
      await audit(tx, user, {
        action: "FACILITY_SUBMITTED",
        entityType: "FACILITY",
        entityId: f.id,
        facilityId: f.id,
        detail: { agreementVersion: body.agreementVersion },
      });
    });
    await logActivity({
      type: "APPLICATION_UPDATED",
      message: `We have your application for ${f.name} (${f.reference}). We'll tell you what happens next.`,
      userId: user.id,
      metadata: { facilityId: f.id },
    });
  },
);

/* ---------------- documents ---------------- */

api.post(
  "/facilities/:id/documents",
  { summary: "Upload a document or a renewed licence", status: 201, body: documentBody },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "DOCUMENTS");
    if (["SUBMITTED", "UNDER_REVIEW"].includes(f.status)) {
      throw new HttpError(409, "Your application is being reviewed, so documents can't change now.", "LOCKED");
    }
    return saveDocument(user, { facilityId: f.id }, await requirementsOf(f), body);
  },
);

api.get("/facilities/:id/documents/:documentId", { summary: "Open a document" }, async ({ user, params, res }) => {
  const f = await ownFacility(user, params.id!, "DOCUMENTS");
  return sendDocument(user, res, { id: params.documentId!, facilityId: f.id });
});

/* ---------------- services ---------------- */

const serviceBody = z.object({
  name: filled(200),
  category: optional(100),
  description: optional(1000),
  priceKobo: kobo.nullish(),
  durationMinutes: z.number().int().min(5).max(1440).nullish(),
  active: z.boolean().optional(),
});

api.get("/facilities/:id/services", { summary: "Services and prices" }, async ({ user, params }) => {
  const f = await ownFacility(user, params.id!);
  return { data: await prisma.facilityService.findMany({ where: { facilityId: f.id }, orderBy: { name: "asc" } }) };
});

api.post(
  "/facilities/:id/services",
  { summary: "Add a service", status: 201, body: serviceBody },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "SERVICES");
    return prisma.$transaction(async (tx) => {
      await lock(tx, "facility", f.id);
      const used = await tx.facilityService.count({ where: { facilityId: f.id, active: true } });
      if (body.active !== false) {
        await checkLimit(tx, { facilityId: rootId(f) }, "max_services", used, "services");
      }
      return tx.facilityService.create({ data: { ...body, facilityId: f.id } });
    });
  },
);

api.patch(
  "/facilities/:id/services/:serviceId",
  { summary: "Change a service", body: serviceBody.partial() },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "SERVICES");
    return prisma.$transaction(async (tx) => {
      await lock(tx, "facility", f.id);
      const service = await tx.facilityService.findFirst({ where: { id: params.serviceId, facilityId: f.id } });
      if (!service) throw new HttpError(404, "Service not found.");
      if (body.active && !service.active) {
        const used = await tx.facilityService.count({ where: { facilityId: f.id, active: true } });
        await checkLimit(tx, { facilityId: rootId(f) }, "max_services", used, "services");
      }
      if (body.priceKobo !== undefined && body.priceKobo !== service.priceKobo) {
        await audit(tx, user, {
          action: "PRICE_CHANGED",
          entityType: "SERVICE",
          entityId: service.id,
          facilityId: f.id,
          detail: { name: service.name, from: service.priceKobo, to: body.priceKobo },
        });
      }
      return tx.facilityService.update({ where: { id: service.id }, data: body });
    });
  },
);

/* ---------------- bookings ---------------- */

const BOOKING_STATUSES = ["PENDING", "CONFIRMED", "RESCHEDULED", "COMPLETED", "CANCELLED", "NO_SHOW"] as const;

api.get(
  "/facilities/:id/bookings",
  {
    summary: "Bookings at this facility",
    query: z.object({ ...paging, status: z.enum(BOOKING_STATUSES).optional(), from: day.optional() }),
  },
  async ({ user, params, query: q }) => {
    const f = await ownFacility(user, params.id!, "BOOKINGS");
    const where = {
      facilityId: f.id,
      ...(q.status ? { status: q.status } : {}),
      ...(q.from ? { scheduledAt: { gte: new Date(`${q.from}T00:00:00+01:00`) } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.appointment.findMany({
        where,
        select: {
          id: true,
          scheduledAt: true,
          duration: true,
          status: true,
          notes: true,
          cancelReason: true,
          paymentMethod: true,
          paymentStatus: true,
          priceKobo: true,
          createdAt: true,
          facilityService: { select: { name: true } },
          // Only what the front desk needs. Never the client's health record.
          patient: { select: { firstName: true, lastName: true, phone: true } },
        },
        orderBy: { scheduledAt: "desc" },
        ...skipTake(q),
      }),
      prisma.appointment.count({ where }),
    ]);
    return { data: rows, meta: meta(q, total) };
  },
);

const MOVES: Record<string, { from: string[]; to: string; type: ActivityType; text: string }> = {
  CONFIRM: { from: ["PENDING", "RESCHEDULED"], to: "CONFIRMED", type: "APPOINTMENT_CONFIRMED", text: "is confirmed" },
  DECLINE: { from: ["PENDING", "CONFIRMED", "RESCHEDULED"], to: "CANCELLED", type: "APPOINTMENT_CANCELLED", text: "was cancelled by the facility" },
  COMPLETE: { from: ["CONFIRMED", "RESCHEDULED"], to: "COMPLETED", type: "APPOINTMENT_COMPLETED", text: "was marked complete" },
  NO_SHOW: { from: ["CONFIRMED", "RESCHEDULED"], to: "NO_SHOW", type: "APPOINTMENT_CANCELLED", text: "was marked as missed" },
};

const bookingAt = async (facilityId: string, id: string) => {
  const b = await prisma.appointment.findFirst({
    where: { id, facilityId },
    include: { patient: { select: { userId: true } }, facilityService: { select: { name: true } } },
  });
  if (!b) throw new HttpError(404, "Booking not found.");
  return b;
};

api.post(
  "/facilities/:id/bookings/:bookingId/status",
  {
    summary: "Confirm, decline, complete or mark a booking as missed",
    body: z.object({
      action: z.enum(["CONFIRM", "DECLINE", "COMPLETE", "NO_SHOW"]),
      reason: text(500).optional(),
    }),
  },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "BOOKINGS");
    const b = await bookingAt(f.id, params.bookingId!);
    const move = MOVES[body.action]!;
    if (body.action === "DECLINE" && !body.reason) {
      throw new HttpError(400, "Tell the client why, so they know what to do next.");
    }
    if (body.action === "CONFIRM" && b.paymentMethod === "PLATFORM" && b.paymentStatus !== "PAID") {
      throw new HttpError(409, "The client hasn't paid for this booking yet.", "UNPAID");
    }
    if (["COMPLETE", "NO_SHOW"].includes(body.action) && b.scheduledAt > new Date()) {
      throw new HttpError(409, "This visit hasn't happened yet.");
    }
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.appointment.updateMany({
        where: { id: b.id, status: { in: move.from } },
        data: { status: move.to, ...(body.action === "DECLINE" ? { cancelReason: body.reason } : {}) },
      });
      if (!count) throw new HttpError(409, "This booking has changed. Refresh and try again.");
      if (body.action === "DECLINE") {
        await tx.transaction.updateMany({
          where: { appointmentId: b.id, method: "PLATFORM", status: { in: ["SUCCESS", "PARTIALLY_REFUNDED"] } },
          data: { attention: "The facility cancelled this visit after payment. Refund the client." },
        });
      }
      await audit(tx, user, {
        action: `BOOKING_${move.to}`,
        entityType: "APPOINTMENT",
        entityId: b.id,
        facilityId: f.id,
      });
    });
    await logActivity({
      type: move.type,
      message: `Your visit to ${f.name} on ${fmtWhen(b.scheduledAt)} ${move.text}${body.reason ? `: ${body.reason}` : ""}.`,
      userId: b.patient.userId,
      patientId: b.patientId,
      metadata: { appointmentId: b.id },
    });
  },
);

api.post(
  "/facilities/:id/bookings/:bookingId/reschedule",
  { summary: "Move a booking to another free time", body: z.object({ scheduledAt: z.iso.datetime({ offset: true }) }) },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "BOOKINGS");
    const b = await bookingAt(f.id, params.bookingId!);
    const moved = await reschedule(b.id, new Date(body.scheduledAt), "RESCHEDULED");
    await audit(prisma, user, { action: "BOOKING_MOVED", entityType: "APPOINTMENT", entityId: b.id, facilityId: f.id });
    await logActivity({
      type: "APPOINTMENT_RESCHEDULED",
      message: `${f.name} moved your visit to ${fmtWhen(moved.scheduledAt)}.`,
      userId: b.patient.userId,
      patientId: b.patientId,
      metadata: { appointmentId: b.id },
    });
  },
);

api.post(
  "/facilities/:id/bookings/:bookingId/direct-payment",
  { summary: "Record that the client paid at the facility", body: z.object({ amountKobo: kobo.min(1) }) },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "BOOKINGS");
    const b = await bookingAt(f.id, params.bookingId!);
    if (b.paymentMethod !== "DIRECT") throw new HttpError(409, "This visit is paid for through TakeHealth.");
    if (!b.userId) throw new HttpError(409, "This booking has no client account.");
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.appointment.updateMany({
        where: { id: b.id, paymentStatus: "UNPAID", status: { not: "CANCELLED" } },
        data: { paymentStatus: "PAID" },
      });
      if (!count) throw new HttpError(409, "A payment is already recorded, or the visit was cancelled.");
      // TakeHealth never held this money, so it adds nothing to the provider's balance.
      const t = await tx.transaction.create({
        data: {
          reference: reference("DIR", 14),
          purpose: "APPOINTMENT",
          method: "DIRECT",
          userId: b.userId!,
          facilityId: f.id,
          appointmentId: b.id,
          description: `${b.facilityService?.name ?? "Visit"} at ${f.name}`,
          amountKobo: body.amountKobo,
          status: "SUCCESS",
          paidAt: new Date(),
          receiptNumber: reference("RCT"),
        },
      });
      await audit(tx, user, {
        action: "DIRECT_PAYMENT_RECORDED",
        entityType: "TRANSACTION",
        entityId: t.id,
        facilityId: f.id,
        detail: { amountKobo: body.amountKobo },
      });
    });
  },
);

/* ---------------- money ---------------- */

api.get("/facilities/:id/finance", { summary: "Balance, payments and settlements" }, async ({ user, params }) => {
  const f = await ownFacility(user, params.id!, "FINANCE");
  const [owedKobo, transactions, settlements] = await Promise.all([
    owedTo(prisma, { facilityId: f.id }),
    prisma.transaction.findMany({
      where: { facilityId: f.id, purpose: "APPOINTMENT", status: { notIn: ["PENDING", "FAILED"] } },
      select: {
        reference: true,
        method: true,
        description: true,
        amountKobo: true,
        commissionKobo: true,
        payableKobo: true,
        refundedKobo: true,
        status: true,
        paidAt: true,
      },
      orderBy: { paidAt: "desc" },
      take: 200,
    }),
    prisma.settlement.findMany({
      where: { facilityId: f.id, status: { not: "CANCELLED" } },
      select: { reference: true, amountKobo: true, status: true, bankReference: true, paidAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  return { owedKobo, transactions, settlements };
});

export const bankBody = z.object({
  bankName: filled(100),
  bankAccountName: filled(200),
  bankAccountNumber: z.string().regex(/^\d{10}$/, "Enter the 10-digit account number"),
});

api.put("/facilities/:id/bank", { summary: "Where settlements are paid", body: bankBody }, async ({ user, params, body }) => {
  const f = await ownFacility(user, params.id!, "FINANCE");
  await prisma.$transaction(async (tx) => {
    await tx.facility.update({ where: { id: f.id }, data: body });
    await audit(tx, user, {
      action: "BANK_DETAILS_CHANGED",
      entityType: "FACILITY",
      entityId: f.id,
      facilityId: f.id,
      detail: { bankName: body.bankName, endsWith: body.bankAccountNumber.slice(-4) },
    });
  });
  // Tell every finance contact, in case the change wasn't theirs.
  const staff = await prisma.facilityStaff.findMany({
    where: { facilityId: f.id, OR: [{ isOwner: true }, { permissions: { has: "FINANCE" } }] },
  });
  for (const { userId } of staff) {
    await logActivity({
      type: "APPLICATION_UPDATED",
      message: `The bank account for ${f.name} was changed by ${user.name}. Contact TakeHealth if this wasn't expected.`,
      userId,
      metadata: { facilityId: f.id },
    });
  }
});

subscriptionEndpoints(api, "/facilities/:id", async (user, params) => {
  const f = await ownFacility(user, params.id!, "FINANCE");
  if (f.parentId) throw new HttpError(409, "Branches are covered by the main facility's plan.");
  return { facilityId: f.id };
});

/* ---------------- staff ---------------- */

const permissions = z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length);

api.get("/facilities/:id/staff", { summary: "Who has access" }, async ({ user, params }) => {
  const f = await ownFacility(user, params.id!, "STAFF");
  return {
    data: await prisma.facilityStaff.findMany({
      where: { facilityId: f.id },
      select: { id: true, isOwner: true, permissions: true, user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
  };
});

/** Nobody can hand out a permission they don't have themselves. */
async function assertCanGrant(userId: string, facilityId: string, wanted: string[]) {
  const me = await prisma.facilityStaff.findUniqueOrThrow({ where: { facilityId_userId: { facilityId, userId } } });
  if (!me.isOwner && wanted.some((p) => !me.permissions.includes(p))) {
    throw new HttpError(403, "You can only give permissions that you have yourself.");
  }
}

api.post(
  "/facilities/:id/staff",
  { summary: "Give an existing account access", status: 201, body: z.object({ email: z.email(), permissions }) },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "STAFF");
    await assertCanGrant(user.id, f.id, body.permissions);
    const person = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (!person) {
      throw new HttpError(404, "Nobody has an account with that email. Ask them to create one first.");
    }
    await prisma.$transaction(async (tx) => {
      await lock(tx, "facility", f.id);
      const used = await tx.facilityStaff.count({ where: { facilityId: f.id, isOwner: false } });
      await checkLimit(tx, { facilityId: rootId(f) }, "max_staff", used, "staff accounts");
      const row = await tx.facilityStaff.create({
        data: { facilityId: f.id, userId: person.id, permissions: body.permissions },
      });
      await audit(tx, user, {
        action: "STAFF_ADDED",
        entityType: "STAFF",
        entityId: row.id,
        facilityId: f.id,
        detail: { name: person.name, permissions: body.permissions },
      });
    });
  },
);

const staffMember = async (facilityId: string, id: string) => {
  const row = await prisma.facilityStaff.findFirst({ where: { id, facilityId }, include: { user: true } });
  if (!row) throw new HttpError(404, "Staff member not found.");
  if (row.isOwner) throw new HttpError(409, "The owner's access can't be changed here.");
  return row;
};

api.patch(
  "/facilities/:id/staff/:staffId",
  { summary: "Change what someone can do", body: z.object({ permissions }) },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "STAFF");
    await assertCanGrant(user.id, f.id, body.permissions);
    const row = await staffMember(f.id, params.staffId!);
    await prisma.$transaction([
      prisma.facilityStaff.update({ where: { id: row.id }, data: { permissions: body.permissions } }),
      audit(prisma, user, {
        action: "STAFF_CHANGED",
        entityType: "STAFF",
        entityId: row.id,
        facilityId: f.id,
        detail: { name: row.user.name, permissions: body.permissions },
      }),
    ]);
  },
);

api.delete("/facilities/:id/staff/:staffId", { summary: "Remove someone's access" }, async ({ user, params }) => {
  const f = await ownFacility(user, params.id!, "STAFF");
  const row = await staffMember(f.id, params.staffId!);
  await prisma.$transaction([
    prisma.facilityStaff.delete({ where: { id: row.id } }),
    audit(prisma, user, {
      action: "STAFF_REMOVED",
      entityType: "STAFF",
      entityId: row.id,
      facilityId: f.id,
      detail: { name: row.user.name },
    }),
  ]);
});

/* ---------------- insurance, from the facility's side ---------------- */

api.get("/facilities/:id/insurance", { summary: "Insurer networks and claims" }, async ({ user, params }) => {
  const f = await ownFacility(user, params.id!, "FINANCE");
  const [networks, claims] = await Promise.all([
    prisma.networkMembership.findMany({
      where: { facilityId: f.id },
      select: { id: true, status: true, accreditationNumber: true, expiresAt: true, partner: { select: { id: true, name: true } } },
    }),
    prisma.insuranceClaim.findMany({
      where: { facilityId: f.id },
      select: {
        id: true,
        reference: true,
        amountKobo: true,
        approvedKobo: true,
        status: true,
        note: true,
        createdAt: true,
        partner: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);
  return { networks, claims };
});

api.post(
  "/facilities/:id/networks",
  {
    summary: "Say we are accredited with an insurer. Shown to nobody until it is verified.",
    status: 201,
    body: z.object({ partnerId: filled(40), accreditationNumber: filled(120) }),
  },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "FINANCE");
    const insurer = await prisma.partnerOrganisation.findFirst({
      where: { id: body.partnerId, kind: { in: ["INSURER", "HMO"] }, status: "APPROVED" },
    });
    if (!insurer) throw new HttpError(404, "Insurer not found.");
    const key = { partnerId_facilityId: { partnerId: insurer.id, facilityId: f.id } };
    const existing = await prisma.networkMembership.findUnique({ where: key });
    if (existing && ["PENDING", "VERIFIED"].includes(existing.status)) {
      throw new HttpError(409, "This insurer is already on your list.");
    }
    return prisma.networkMembership.upsert({
      where: key,
      create: { partnerId: insurer.id, facilityId: f.id, accreditationNumber: body.accreditationNumber },
      update: { status: "PENDING", accreditationNumber: body.accreditationNumber, evidence: null, verifiedAt: null, verifiedBy: null },
    });
  },
);

api.post(
  "/facilities/:id/claims",
  {
    summary: "Claim a completed visit from the client's insurer",
    status: 201,
    body: z.object({ bookingId: filled(40), amountKobo: kobo.min(1), note: text(1000).optional() }),
  },
  async ({ user, params, body }) => {
    const f = await ownFacility(user, params.id!, "FINANCE");
    const b = await bookingAt(f.id, body.bookingId);
    if (b.status !== "COMPLETED") throw new HttpError(409, "Claim after the visit is marked complete.");
    const insurance = await prisma.clientInsurance.findFirst({
      where: {
        userId: b.patient.userId ?? "",
        status: "VERIFIED",
        OR: [{ validUntil: null }, { validUntil: { gte: b.scheduledAt } }],
        partner: { networks: { some: { facilityId: f.id, status: "VERIFIED" } } },
      },
    });
    if (!insurance) {
      throw new HttpError(409, "This client has no confirmed insurance with an insurer you are accredited with.");
    }
    return prisma.$transaction(async (tx) => {
      await lock(tx, "appointment", b.id);
      const open = await tx.insuranceClaim.count({ where: { appointmentId: b.id, status: { not: "REJECTED" } } });
      if (open) throw new HttpError(409, "This visit has already been claimed.");
      const claim = await tx.insuranceClaim.create({
        data: {
          reference: reference("CLM"),
          partnerId: insurance.partnerId,
          facilityId: f.id,
          clientInsuranceId: insurance.id,
          appointmentId: b.id,
          amountKobo: body.amountKobo,
          note: body.note,
        },
      });
      await audit(tx, user, {
        action: "CLAIM_SUBMITTED",
        entityType: "CLAIM",
        entityId: claim.id,
        facilityId: f.id,
        partnerId: insurance.partnerId,
        detail: { amountKobo: body.amountKobo },
      });
      return claim;
    });
  },
);

export default api.router;
