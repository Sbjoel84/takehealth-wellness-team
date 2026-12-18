import { z } from "zod";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { apiGroup, filled, HttpError, text } from "../lib/http.js";
import { accessOf, need, reach } from "./access.js";
import { lagosParts } from "./lateness.js";
import { addDay, scheduledCount } from "./schedule.js";
import { can } from "./permissions.js";
import { remainingDays } from "./membership.js";

const api = apiGroup("/api/fitdesk", "FitDesk: trainers", "user");

const certification = z.object({ name: filled(120), issuer: text(120).optional(), year: z.number().int().min(1950).max(2100).optional() });
const profileBody = z.object({
  bio: text(2000).optional(),
  specializations: z.array(filled(60)).max(20).optional(),
  certifications: z.array(certification).max(30).optional(),
  title: text(80).optional(), experienceYears: z.number().int().min(0).max(70).optional(), philosophy: text(2000).optional(),
  studioLocation: text(120).optional(), availableHours: text(120).optional(), languages: z.array(filled(40)).max(10).optional(),
  active: z.boolean().optional(),
});

interface Profile {
  bio: string | null; specializations: string[]; certifications: unknown; title: string | null; experienceYears: number | null;
  philosophy: string | null; studioLocation: string | null; availableHours: string | null; languages: string[];
}
const publicProfile = (p: Profile | null) => ({
  bio: p?.bio ?? null, specializations: p?.specializations ?? [], certifications: p?.certifications ?? [], title: p?.title ?? null,
  experienceYears: p?.experienceYears ?? null, philosophy: p?.philosophy ?? null, studioLocation: p?.studioLocation ?? null,
  availableHours: p?.availableHours ?? null, languages: p?.languages ?? [],
});

async function requireTrainer(userId: string) {
  const a = await prisma.fitdeskAssignment.findUnique({ where: { userId } });
  if (!a?.active || a.role !== "trainer") throw new HttpError(400, "That person is not an active trainer. Give them the trainer role first.", "NOT_A_TRAINER");
}

api.get("/trainers", { summary: "Trainers with their profiles and client counts" }, async ({ user }) => {
  const { access } = await accessOf(user);
  if (!can(access, "trainers.manage") && !can(access, "workouts.view")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const trainers = await prisma.fitdeskAssignment.findMany({
    where: { role: "trainer", active: true },
    include: { user: { select: { id: true, name: true, trainerProfile: true, trainees: { where: { endedAt: null }, select: { id: true } } } } },
    orderBy: { user: { name: "asc" } },
  });
  return trainers.map((t) => ({ userId: t.userId, name: t.user.name, active: t.user.trainerProfile?.active ?? true, clients: t.user.trainees.length, ...publicProfile(t.user.trainerProfile) }));
});

api.put("/trainers/:userId/profile", { summary: "Write a trainer's profile. Trainers can edit their own", body: profileBody }, async ({ user, params, body }) => {
  const { access } = await accessOf(user);
  const own = params.userId === user.id && can(access, "workouts.write");
  if (!own && !can(access, "trainers.manage")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  await requireTrainer(params.userId);
  // Only a manager changes whether a trainer is listed.
  const { active, ...rest } = body;
  const data = { ...rest, ...(active !== undefined && can(access, "trainers.manage") && { active }) };
  return prisma.$transaction(async (tx) => {
    const row = await tx.trainerProfile.upsert({ where: { userId: params.userId }, create: { userId: params.userId, ...data }, update: data });
    await audit(tx, user, { action: "TRAINER_PROFILE_SAVED", entityType: "user", entityId: params.userId });
    return { ...publicProfile(row), active: row.active };
  });
});

/* ---------------- who trains whom ---------------- */

api.post(
  "/members/:patientId/trainer",
  { summary: "Assign a trainer to a member, replacing the current one", body: z.object({ trainerUserId: filled(60) }), status: 201 },
  async ({ user, params, body }) => {
    await need(user, "trainers.manage");
    await requireTrainer(body.trainerUserId);
    return prisma.$transaction(async (tx) => {
      await lock(tx, "patient", params.patientId);
      const patient = await tx.patient.findUnique({ where: { id: params.patientId }, select: { id: true } });
      if (!patient) throw new HttpError(404, "Member not found.");
      const current = await tx.trainerAssignment.findFirst({ where: { patientId: patient.id, endedAt: null } });
      if (current?.trainerUserId === body.trainerUserId) return { trainerUserId: body.trainerUserId, unchanged: true };
      if (current) await tx.trainerAssignment.update({ where: { id: current.id }, data: { endedAt: new Date() } });
      await tx.trainerAssignment.create({ data: { trainerUserId: body.trainerUserId, patientId: patient.id, assignedBy: user.id } });
      await audit(tx, user, { action: "TRAINER_ASSIGNED", entityType: "patient", entityId: patient.id, detail: { trainerUserId: body.trainerUserId, replaced: current?.trainerUserId ?? null } });
      return { trainerUserId: body.trainerUserId, unchanged: false };
    });
  },
);

api.delete("/members/:patientId/trainer", { summary: "End a member's trainer assignment" }, async ({ user, params }) => {
  await need(user, "trainers.manage");
  await prisma.$transaction(async (tx) => {
    await lock(tx, "patient", params.patientId);
    const { count } = await tx.trainerAssignment.updateMany({ where: { patientId: params.patientId, endedAt: null }, data: { endedAt: new Date() } });
    if (count) await audit(tx, user, { action: "TRAINER_UNASSIGNED", entityType: "patient", entityId: params.patientId });
  });
  return { success: true };
});

const clientsOf = async (trainerUserId: string) => {
  const rows = await prisma.trainerAssignment.findMany({
    where: { trainerUserId, endedAt: null },
    include: { patient: { select: { id: true, firstName: true, lastName: true, memberNumber: true, phone: true, membership: true } } },
    orderBy: { assignedAt: "desc" },
  });
  const ids = rows.map((r) => r.patient.id);
  const now = new Date();
  const to = lagosParts(now).day;
  const from = addDay(to, -29);
  const [visits, programs, done] = await Promise.all([
    prisma.attendance.findMany({ where: { patientId: { in: ids }, checkInAt: { gte: new Date(`${from}T00:00:00+01:00`) } }, select: { patientId: true, checkInAt: true } }),
    prisma.workoutProgram.findMany({ where: { patientId: { in: ids }, status: "ACTIVE" }, include: { items: { where: { active: true }, select: { id: true, dayOfWeek: true } } } }),
    prisma.exerciseCompletion.findMany({ where: { patientId: { in: ids }, completedOn: { gte: new Date(`${from}T00:00:00Z`) } }, select: { patientId: true, programExerciseId: true } }),
  ]);
  return rows.map((r) => {
    const id = r.patient.id;
    const items = programs.filter((p) => p.patientId === id).flatMap((p) => p.items.map((i) => ({ id: i.id, dayOfWeek: i.dayOfWeek, programStart: p.startsOn.toISOString().slice(0, 10), programEnd: p.endsOn?.toISOString().slice(0, 10) ?? null })));
    const active = new Set(items.map((i) => i.id));
    const scheduled = scheduledCount(items, from, to);
    const completed = done.filter((d) => d.patientId === id && active.has(d.programExerciseId)).length;
    return {
      patientId: id, name: `${r.patient.firstName} ${r.patient.lastName}`.trim(), memberNumber: r.patient.memberNumber, phone: r.patient.phone, since: r.assignedAt,
      remainingDays: remainingDays(r.patient.membership, now),
      // The last 30 days.
      visitDays: new Set(visits.filter((v) => v.patientId === id).map((v) => lagosParts(v.checkInAt).day)).size,
      completionPercent: scheduled ? Math.min(100, Math.round((completed / scheduled) * 100)) : null,
    };
  });
};

api.get("/trainers/me/clients", { summary: "The members assigned to me" }, async ({ user }) => {
  await need(user, "workouts.view");
  return clientsOf(user.id);
});
api.get("/trainers/:userId/clients", { summary: "The members assigned to a trainer" }, async ({ user, params }) => {
  await need(user, "trainers.manage");
  return clientsOf(params.userId);
});

/* ---------------- performance ---------------- */

api.get(
  "/trainers/report",
  { summary: "Trainer performance over the last N days, counted from records", query: z.object({ days: z.coerce.number().int().min(7).max(180).default(30) }) },
  async ({ user, query: q }) => {
    await need(user, "trainers.report");
    const to = lagosParts(new Date()).day;
    const from = addDay(to, -(q.days - 1));
    const fromDate = new Date(`${from}T00:00:00Z`);
    const trainers = await prisma.fitdeskAssignment.findMany({ where: { role: "trainer", active: true }, include: { user: { select: { id: true, name: true } } } });
    const rows = await Promise.all(trainers.map(async (t) => {
      const clients = await prisma.trainerAssignment.findMany({ where: { trainerUserId: t.userId, endedAt: null }, select: { patientId: true } });
      const ids = clients.map((c) => c.patientId);
      const programs = await prisma.workoutProgram.findMany({
        where: { patientId: { in: ids }, status: "ACTIVE" },
        include: { items: { where: { active: true }, select: { id: true, dayOfWeek: true } } },
      });
      const items = programs.flatMap((p) => p.items.map((i) => ({ dayOfWeek: i.dayOfWeek, programStart: p.startsOn.toISOString().slice(0, 10), programEnd: p.endsOn?.toISOString().slice(0, 10) ?? null })));
      const itemIds = programs.flatMap((p) => p.items.map((i) => i.id));
      const [done, checkins, visits, assessments] = await Promise.all([
        prisma.exerciseCompletion.count({ where: { programExerciseId: { in: itemIds }, completedOn: { gte: fromDate } } }),
        prisma.progressCheckin.count({ where: { trainerId: t.userId, checkedOn: { gte: fromDate } } }),
        prisma.attendance.count({ where: { patientId: { in: ids }, checkInAt: { gte: new Date(`${from}T00:00:00+01:00`) } } }),
        prisma.fitnessAssessment.count({ where: { assessorId: t.userId, status: "COMPLETED", completedAt: { gte: fromDate } } }),
      ]);
      const scheduled = scheduledCount(items, from, to);
      return {
        userId: t.userId, name: t.user.name, clients: ids.length, activePrograms: programs.length,
        scheduledSessions: scheduled, completedSessions: done,
        completionPercent: scheduled ? Math.min(100, Math.round((done / scheduled) * 100)) : null,
        clientVisits: visits, checkins, assessmentsCompleted: assessments,
      };
    }));
    return { from, to, days: q.days, trainers: rows };
  },
);

export default api.router;
