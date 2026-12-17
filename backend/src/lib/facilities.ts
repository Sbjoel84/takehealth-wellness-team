import type { Facility, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { logActivity } from "./activity.js";
import { lock, type Db } from "./audit.js";
import { dayStart, freeSlots, isOpen, lagos, type OpenPeriod } from "./hours.js";
import { HttpError, type Actor } from "./http.js";
import { isLive, live } from "./onboarding.js";
import { platformPaymentsReady } from "./payments.js";
import { getSetting } from "./settings.js";
import { checkLimit, DAY } from "./subscriptions.js";

/* ---------------- who may do what ---------------- */

export const PERMISSIONS = ["PROFILE", "DOCUMENTS", "SERVICES", "BOOKINGS", "FINANCE", "STAFF"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * The facility, if this person works there with the permission asked for. Anyone else gets
 * "not found", so the answer never reveals that another facility's record exists.
 */
export async function ownFacility(user: Actor, id: string, permission?: Permission): Promise<Facility> {
  const membership = await prisma.facilityStaff.findUnique({
    where: { facilityId_userId: { facilityId: id, userId: user.id } },
    include: { facility: true },
  });
  if (!membership) throw new HttpError(404, "Facility not found.");
  if (permission && !membership.isOwner && !membership.permissions.includes(permission)) {
    throw new HttpError(403, "Your account doesn't have permission for this. Ask the facility's owner.");
  }
  return membership.facility;
}

export const staffWith = async (facilityId: string, permission: Permission): Promise<string[]> =>
  (
    await prisma.facilityStaff.findMany({
      where: { facilityId, OR: [{ isOwner: true }, { permissions: { has: permission } }] },
      select: { userId: true },
    })
  ).map((s) => s.userId);

export async function notifyStaff(
  facilityId: string,
  permission: Permission,
  type: Parameters<typeof logActivity>[0]["type"],
  message: string,
) {
  for (const userId of await staffWith(facilityId, permission)) {
    await logActivity({ type, message, userId, metadata: { facilityId } });
  }
}

/** The main facility a branch belongs to. Its subscription covers the branches. */
export const rootId = (f: Facility) => f.parentId ?? f.id;

/* ---------------- what the public sees ---------------- */

/** Only approved facilities with licences in date. Every public query starts from this. */
export const publicFacility = live;

export const publicInclude = {
  category: { select: { code: true, name: true, group: true } },
  services: {
    where: { active: true },
    select: {
      id: true,
      name: true,
      category: true,
      description: true,
      priceKobo: true,
      durationMinutes: true,
    },
    orderBy: { name: "asc" },
  },
  networks: {
    where: { status: "VERIFIED" },
    select: {
      expiresAt: true,
      partner: { select: { id: true, name: true, status: true, licenceValidUntil: true } },
    },
  },
} satisfies Prisma.FacilityInclude;

type PublicRow = Prisma.FacilityGetPayload<{ include: typeof publicInclude }>;

/** Lists each public field by name, so a new private column can never leak by accident. */
export function toPublic(f: PublicRow, now = new Date()) {
  const hours = f.hours as unknown as OpenPeriod[];
  return {
    id: f.id,
    name: f.name,
    category: f.category,
    type: f.type,
    description: f.description,
    phone: f.phone,
    email: f.email,
    website: f.website,
    address: f.address,
    city: f.city,
    lga: f.lga,
    state: f.state,
    lat: f.lat,
    lng: f.lng,
    hours,
    openNow: isOpen(hours, now),
    verified: true,
    verifiedSince: f.approvedAt,
    services: f.services,
    insurers: f.networks
      .filter((n) => isLive(n.partner) && (!n.expiresAt || n.expiresAt > now))
      .map((n) => ({ id: n.partner.id, name: n.partner.name })),
  };
}

/* ---------------- free times and booking ---------------- */

/** Visits that take up a time. An online booking left unpaid gives its time back. */
async function occupying(db: Db, now: Date): Promise<Prisma.AppointmentWhereInput> {
  const { paymentHoldMinutes } = await getSetting("booking", db);
  return {
    status: { in: ["PENDING", "CONFIRMED", "RESCHEDULED"] },
    NOT: {
      paymentMethod: "PLATFORM",
      paymentStatus: "UNPAID",
      createdAt: { lt: new Date(now.getTime() - paymentHoldMinutes * 60_000) },
      // Someone who has sent a receipt keeps the time while TakeHealth checks it.
      transactions: { none: { status: "PENDING", proofSentAt: { not: null } } },
    },
  };
}

type Bookable = Pick<
  Facility,
  "id" | "providerId" | "hours" | "slotMinutes" | "slotCapacity" | "acceptsDirect" | "acceptsPlatform"
>;

export async function slotsFor(
  db: Db,
  facilities: Bookable[],
  date: string,
  options: { duration?: number | null; exceptId?: string } = {},
): Promise<Map<string, Date[]>> {
  const now = new Date();
  const { maxDaysAhead } = await getSetting("booking", db);
  const from = dayStart(date);
  const bookable = from.getTime() < now.getTime() + maxDaysAhead * DAY;
  const busy = bookable
    ? await db.appointment.findMany({
        where: {
          ...(await occupying(db, now)),
          // By provider, so visits TakeHealth arranges for the facility count as well.
          providerId: { in: facilities.flatMap((f) => f.providerId ?? []) },
          // From the day before, for a long visit that runs past midnight.
          scheduledAt: { gte: new Date(from.getTime() - DAY), lt: new Date(from.getTime() + DAY) },
          ...(options.exceptId ? { id: { not: options.exceptId } } : {}),
        },
        select: { providerId: true, scheduledAt: true, duration: true },
      })
    : [];
  return new Map(
    facilities.map((f) => [
      f.id,
      bookable && f.providerId
        ? freeSlots({
            hours: f.hours as unknown as OpenPeriod[],
            date,
            slotMinutes: f.slotMinutes,
            duration: options.duration ?? f.slotMinutes,
            capacity: f.slotCapacity,
            busy: busy.filter((b) => b.providerId === f.providerId),
            now,
          })
        : [],
    ]),
  );
}

async function assertFree(db: Db, f: Bookable, at: Date, duration?: number | null, exceptId?: string) {
  const slots = (await slotsFor(db, [f], lagos(at).date, { duration, exceptId })).get(f.id)!;
  if (!slots.some((s) => s.getTime() === at.getTime())) {
    throw new HttpError(409, "That time is no longer free. Choose another one.", "SLOT_TAKEN");
  }
}

/** For a payment confirmed late: what to sort out if the visit's time has gone, or null. */
export async function lateNote(appointmentId: string): Promise<string | null> {
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId }, include: { facility: true } });
  if (!a?.facility) return null;
  try {
    await assertFree(prisma, a.facility, a.scheduledAt, a.duration, a.id);
    return null;
  } catch {
    return "The visit's time is no longer free. Agree another one with the client.";
  }
}

/**
 * The client record behind every appointment. Someone still waiting for approval gets one
 * marked PENDING, which approving their registration then completes.
 */
async function patientFor(db: Db, user: Actor): Promise<{ id: string }> {
  const existing = await db.patient.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (existing) return existing;
  const registration = await db.clientRegistration.findFirst({
    where: { email: user.email },
    orderBy: { createdAt: "desc" },
  });
  if (registration?.status === "REJECTED") {
    throw new HttpError(403, "Your registration was not approved. Please contact TakeHealth.", "REGISTRATION_REJECTED");
  }
  const [firstName, ...rest] = user.name.trim().split(/\s+/);
  return db.patient.create({
    data: {
      userId: user.id,
      firstName: firstName || user.email,
      lastName: rest.join(" ") || "-",
      email: user.email,
      phone: registration?.phone,
      status: "PENDING",
    },
    select: { id: true },
  });
}

export const bookingInclude = {
  facility: {
    select: { id: true, name: true, address: true, city: true, state: true, phone: true, lat: true, lng: true },
  },
  facilityService: { select: { id: true, name: true } },
} satisfies Prisma.AppointmentInclude;

export async function paymentOptions(f: Facility, priceKobo: number | null) {
  return {
    direct: f.acceptsDirect,
    platform:
      f.acceptsPlatform &&
      !!priceKobo &&
      (await platformPaymentsReady({
        purpose: "APPOINTMENT",
        facilityId: f.id,
        categoryCode: f.categoryCode,
      })),
  };
}

export async function book(
  user: Actor,
  input: {
    facilityId: string;
    serviceId: string;
    scheduledAt: Date;
    paymentMethod: "DIRECT" | "PLATFORM";
    phone: string;
    note?: string;
  },
) {
  const facility = await prisma.facility.findFirst({
    where: { id: input.facilityId, ...publicFacility() },
    include: { services: { where: { id: input.serviceId, active: true } } },
  });
  const service = facility?.services[0];
  if (!facility || !service || !facility.providerId) {
    throw new HttpError(404, "This facility or service can't be booked right now.");
  }
  const options = await paymentOptions(facility, service.priceKobo);
  if (!(input.paymentMethod === "PLATFORM" ? options.platform : options.direct)) {
    throw new HttpError(409, "That way of paying isn't available here. Choose the other one.", "PAYMENT_METHOD");
  }

  const booking = await prisma.$transaction(async (tx) => {
    // One booking at a time per facility, so two people can't take the last place.
    await lock(tx, "facility", facility.id);
    await lock(tx, "user", user.id);
    await assertFree(tx, facility, input.scheduledAt, service.durationMinutes);
    const month = dayStart(`${lagos(new Date()).date.slice(0, 7)}-01`);
    const used = await tx.appointment.count({
      where: {
        userId: user.id,
        facilityId: { not: null },
        createdAt: { gte: month },
        status: { not: "CANCELLED" },
      },
    });
    await checkLimit(tx, { userId: user.id }, "bookings_per_month", used, "bookings a month");
    const patient = await patientFor(tx, user);
    await tx.patient.updateMany({
      where: { id: patient.id, OR: [{ phone: null }, { phone: "" }] },
      data: { phone: input.phone },
    });
    return tx.appointment.create({
      data: {
        userId: user.id,
        patientId: patient.id,
        providerId: facility.providerId!,
        facilityId: facility.id,
        facilityServiceId: service.id,
        scheduledAt: input.scheduledAt,
        duration: service.durationMinutes,
        notes: input.note || null,
        status: "PENDING",
        paymentMethod: input.paymentMethod,
        paymentStatus: "UNPAID",
        priceKobo: service.priceKobo,
      },
      include: bookingInclude,
    });
  });
  const when = fmtWhen(booking.scheduledAt);
  await logActivity({
    type: "APPOINTMENT_SCHEDULED",
    message: `You asked for ${service.name} at ${facility.name} on ${when}. We'll tell you when they confirm.`,
    userId: user.id,
    patientId: booking.patientId,
    metadata: { appointmentId: booking.id },
  });
  await notifyStaff(facility.id, "BOOKINGS", "BOOKING_RECEIVED", `New booking for ${service.name} on ${when}.`);
  return booking;
}

/** Moves a visit to another free time. */
export async function reschedule(appointmentId: string, at: Date, status: string) {
  return prisma.$transaction(async (tx) => {
    await lock(tx, "appointment", appointmentId);
    const a = await tx.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      include: { facility: true },
    });
    if (!a.facility) throw new HttpError(404, "Booking not found.");
    if (!["PENDING", "CONFIRMED", "RESCHEDULED"].includes(a.status)) {
      throw new HttpError(409, "This visit is finished or cancelled, so it can't be moved.");
    }
    await lock(tx, "facility", a.facility.id);
    await assertFree(tx, a.facility, at, a.duration, a.id);
    return tx.appointment.update({
      where: { id: a.id },
      data: { scheduledAt: at, status },
      include: bookingInclude,
    });
  });
}

export const fmtWhen = (d: Date) =>
  d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
