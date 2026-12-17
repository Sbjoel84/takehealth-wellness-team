import { z } from "zod";
import { prisma } from "../db.js";
import { apiGroup, HttpError, meta, paging, skipTake } from "../lib/http.js";
import { accessOf } from "./access.js";
import { lagosParts } from "./lateness.js";
import { effectiveStatus, remainingDays } from "./membership.js";

// Everything here is keyed to the signed-in person's own record. No id is taken from the request,
// so one member cannot ask for another's.
const api = apiGroup("/api/fitdesk", "FitDesk: member portal", "user");

async function mine(userId: string) {
  const { patientId } = await accessOf({ id: userId, name: "", email: "", role: "" });
  if (!patientId) throw new HttpError(404, "You do not have a gym membership.", "NOT_A_MEMBER");
  return patientId;
}

api.get("/me/overview", { summary: "My member portal: profile, membership, trainer and visit totals" }, async ({ user }) => {
  const patientId = await mine(user.id);
  const now = new Date();
  const monthStart = new Date(`${lagosParts(now).day.slice(0, 7)}-01T00:00:00+01:00`);
  const [patient, membership, visits, last] = await Promise.all([
    prisma.patient.findUniqueOrThrow({
      where: { id: patientId },
      select: { firstName: true, lastName: true, email: true, phone: true, memberNumber: true, createdAt: true, assignedProvider: { select: { name: true, specialty: true } } },
    }),
    prisma.membership.findUnique({ where: { patientId }, include: { cycles: { where: { status: "PAID" }, orderBy: { startsAt: "desc" }, take: 1 } } }),
    prisma.attendance.findMany({ where: { patientId, checkInAt: { gte: monthStart } }, select: { checkInAt: true, checkOutAt: true } }),
    prisma.attendance.findFirst({ where: { patientId }, orderBy: { checkInAt: "desc" } }),
  ]);
  const minutes = visits.reduce((t, v) => t + (v.checkOutAt ? Math.round((v.checkOutAt.getTime() - v.checkInAt.getTime()) / 60_000) : 0), 0);
  return {
    profile: {
      name: `${patient.firstName} ${patient.lastName}`.trim(), email: patient.email, phone: patient.phone,
      memberNumber: patient.memberNumber, memberSince: patient.createdAt,
    },
    trainer: patient.assignedProvider,
    membership: {
      status: effectiveStatus(membership, now), plan: membership?.cycles[0]?.planName ?? null,
      startsAt: membership?.startsAt ?? null, expiresAt: membership?.expiresAt ?? null, remainingDays: remainingDays(membership, now),
      // Length of the current period, so the portal can show how much of it is left.
      periodDays: membership?.cycles[0]?.durationDays ?? null,
    },
    visits: { thisMonth: visits.length, minutesThisMonth: minutes, insideNow: !!last && !last.checkOutAt && !last.autoClosed },
  };
});

api.get("/me/attendance", { summary: "My own visit history", query: z.object({ ...paging }) }, async ({ user, query: q }) => {
  const patientId = await mine(user.id);
  const [rows, total] = await Promise.all([
    prisma.attendance.findMany({ where: { patientId }, orderBy: { checkInAt: "desc" }, ...skipTake(q) }),
    prisma.attendance.count({ where: { patientId } }),
  ]);
  return {
    data: rows.map((a) => ({
      id: a.id, checkInAt: a.checkInAt, checkOutAt: a.checkOutAt, autoClosed: a.autoClosed,
      durationMinutes: a.checkOutAt ? Math.round((a.checkOutAt.getTime() - a.checkInAt.getTime()) / 60_000) : null,
    })),
    meta: meta(q, total),
  };
});

export default api.router;
