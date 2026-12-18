import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { audit } from "../lib/audit.js";
import { createAccount, hashPassword } from "../lib/accounts.js";
import { apiGroup, day, filled, HttpError, text } from "../lib/http.js";
import { accessOf, need, reach } from "./access.js";
import { achievements, currentStreak, lagosStamp } from "./insights.js";
import { newCode } from "./credentials.js";
import { lagosDayRange } from "./lateness.js";
import { addDays, effectiveStatus, remainingDays } from "./membership.js";
import { freshPin } from "./pins.js";
import { can, type Access } from "./permissions.js";

const api = apiGroup("/api/fitdesk", "FitDesk: members", "user");
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);

/** Front desk and managers see every member; others (trainers) only their own. */
const seesAll = (a: Access) => can(a, "members.manage") || can(a, "membership.manage") || can(a, "trainers.manage");

async function mine(userId: string) {
  const p = await prisma.patient.findUnique({ where: { userId }, select: { id: true } });
  if (!p) throw new HttpError(404, "You do not have a gym membership.");
  return p.id;
}

/** The member behind a staff request, after checking this person may see them. */
async function openMember(user: Parameters<typeof accessOf>[0], patientId: string) {
  const { access } = await accessOf(user);
  if (!can(access, "membership.view") && !can(access, "members.manage")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  if (!seesAll(access)) await reach(user, access, patientId);
  return access;
}

api.get("/members/search", { summary: "Find a member by name, email, phone or member number. Trainers see their own", query: z.object({ search: filled(100), limit: z.coerce.number().int().min(1).max(20).default(8) }) }, async ({ user, query: q }) => {
  const { access } = await accessOf(user);
  const allowed = (["membership.view", "members.manage", "assessments.view", "workouts.view", "afit.manage"] as const).some((p) => can(access, p));
  if (!allowed) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const only = seesAll(access) ? null : (await prisma.trainerAssignment.findMany({ where: { trainerUserId: user.id, endedAt: null }, select: { patientId: true } })).map((t) => t.patientId);
  const words = q.search.split(/\s+/).slice(0, 4);
  const data = await prisma.patient.findMany({
    where: {
      ...(only && { id: { in: only } }),
      AND: words.map((w) => ({
        OR: (["firstName", "lastName", "email", "phone", "memberNumber"] as const).map((field) => ({ [field]: { contains: w, mode: "insensitive" as const } })),
      })),
    },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    orderBy: { firstName: "asc" },
    take: q.limit,
  });
  return { data };
});

api.post(
  "/members",
  {
    summary: "Register a walk-in member at the desk, with their member number, PIN and optional portal sign-in", status: 201,
    body: z.object({
      firstName: filled(60), lastName: filled(60), phone: filled(30), email: z.string().trim().toLowerCase().email().optional(),
      gender: z.enum(["MALE", "FEMALE", "OTHER", "NOT_SPECIFIED"]).default("NOT_SPECIFIED"), dateOfBirth: day.optional(), address: text(300).optional(),
      emergencyContactName: text(120).optional(), emergencyContactPhone: text(30).optional(),
      portalLogin: z.boolean().default(false),
    }),
  },
  async ({ user, body }) => {
    await need(user, "members.manage");
    // One person, one record: stop a second record for the same phone or email.
    const twin = await prisma.patient.findFirst({ where: { OR: [{ phone: body.phone }, ...(body.email ? [{ email: { equals: body.email, mode: "insensitive" as const } }] : [])] }, select: { id: true, firstName: true, lastName: true } });
    if (twin) throw new HttpError(409, `${twin.firstName} ${twin.lastName} already has this phone or email. Use that record.`, "MEMBER_EXISTS", { patientId: twin.id });
    const { dateOfBirth, portalLogin, ...rest } = body;
    if (portalLogin && !body.email) throw new HttpError(400, "A portal sign-in needs the member's email address.");
    const pin = await freshPin();
    const memberNumber = newCode("THM");
    const p = await prisma.$transaction(async (tx) => {
      const row = await tx.patient.create({ data: { ...rest, memberNumber, pinHash: pin.hash, ...(dateOfBirth && { dateOfBirth: asDate(dateOfBirth) }) } });
      await audit(tx, user, { action: "MEMBER_REGISTERED", entityType: "patient", entityId: row.id });
      return row;
    });
    const made = { id: p.id, name: `${p.firstName} ${p.lastName}`, memberNumber, pin: pin.pin };
    if (!portalLogin) return made;
    // An email that already signs in is left alone: the desk must not attach health records to
    // somebody else's account on the strength of a typed address.
    if (await prisma.user.findFirst({ where: { email: { equals: body.email, mode: "insensitive" } }, select: { id: true } })) {
      return { ...made, portalNote: "This email already has an account, so no new sign-in was made. Check it is theirs, then link it from their record." };
    }
    const temporaryPassword = randomBytes(9).toString("base64url");
    const account = await createAccount({ name: made.name, email: body.email!, passwordHash: await hashPassword(temporaryPassword) });
    await prisma.$transaction(async (tx) => {
      await tx.patient.update({ where: { id: p.id }, data: { userId: account.id } });
      await audit(tx, user, { action: "MEMBER_PORTAL_CREATED", entityType: "patient", entityId: p.id });
    });
    return { ...made, portal: { email: body.email!, temporaryPassword } };
  },
);

api.get("/front-desk", { summary: "Front desk: today's arrivals, who is inside, and memberships ending within three days" }, async ({ user }) => {
  await need(user, "members.manage");
  const now = new Date();
  const { start, end } = lagosDayRange(lagosStamp(now));
  const running = { status: "ACTIVE" as const, expiresAt: { gt: now } };
  const [checkInsToday, inside, activeMembers, expiring] = await Promise.all([
    prisma.attendance.count({ where: { kind: "MEMBER", checkInAt: { gte: start, lt: end } } }),
    prisma.attendance.count({ where: { kind: "MEMBER", checkOutAt: null, autoClosed: false, checkInAt: { gt: addDays(now, -0.67) } } }),
    prisma.membership.count({ where: running }),
    prisma.membership.findMany({
      where: { status: "ACTIVE", expiresAt: { gt: now, lte: addDays(now, 3) } }, orderBy: { expiresAt: "asc" }, take: 50,
      include: { patient: { select: { firstName: true, lastName: true, phone: true } } },
    }),
  ]);
  return {
    checkInsToday, inside, activeMembers,
    expiringSoon: expiring.map((m) => ({ patientId: m.patientId, name: `${m.patient.firstName} ${m.patient.lastName}`.trim(), phone: m.patient.phone, remainingDays: remainingDays(m, now) })),
  };
});

const profileBody = z.object({
  heightCm: z.number().min(50).max(260).nullable().optional(), targetWeightKg: z.number().min(20).max(400).nullable().optional(),
  goal: text(300).nullable().optional(), allergies: text(500).nullable().optional(), afitProfileId: text(80).nullable().optional(),
  bloodType: text(5).nullable().optional(), emergencyContactName: text(120).nullable().optional(), emergencyContactPhone: text(30).nullable().optional(),
  address: text(300).nullable().optional(), phone: text(30).nullable().optional(),
  firstName: filled(60).optional(), lastName: filled(60).optional(),
});
const COACH_FIELDS = ["targetWeightKg", "goal", "afitProfileId"];

async function visitDays(patientId: string) {
  const rows = await prisma.attendance.findMany({ where: { patientId }, select: { checkInAt: true }, orderBy: { checkInAt: "asc" }, take: 5000 });
  return rows.map((r) => lagosStamp(r.checkInAt));
}

async function progressOf(patientId: string) {
  const [days, checkins, entries, fit, lifts] = await Promise.all([
    visitDays(patientId),
    prisma.progressCheckin.findMany({ where: { patientId, weightKg: { not: null } }, select: { checkedOn: true, weightKg: true } }),
    prisma.wellnessEntry.findMany({ where: { patientId, weightKg: { not: null } }, select: { day: true, weightKg: true } }),
    prisma.memberFitnessProfile.findUnique({ where: { patientId } }),
    prisma.exerciseCompletion.findMany({ where: { patientId, weightKg: { not: null } }, orderBy: { completedOn: "asc" }, take: 5000, select: { weightKg: true, programExercise: { select: { exerciseId: true } } } }),
  ]);
  const weights = [...checkins.map((c) => ({ at: c.checkedOn, kg: c.weightKg! })), ...entries.map((e) => ({ at: e.day, kg: e.weightKg! }))]
    .sort((a, b) => a.at.getTime() - b.at.getTime()).map((w) => w.kg);
  const today = lagosStamp(new Date());
  const month = today.slice(0, 7);
  return {
    streakDays: currentStreak(days, today),
    daysVisited: new Set(days).size,
    daysThisMonth: new Set(days.filter((d) => d.startsWith(month))).size,
    achievements: achievements({ visitDays: days, weights, targetWeightKg: fit?.targetWeightKg ?? null, lifts: lifts.map((l) => ({ exercise: l.programExercise.exerciseId, kg: l.weightKg! })) }),
  };
}

api.get("/members/:patientId/profile", { summary: "A member's gym profile, membership state, streak and badges" }, async ({ user, params }) => {
  await openMember(user, params.patientId);
  const p = await prisma.patient.findUnique({
    where: { id: params.patientId },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true, gender: true, dateOfBirth: true, address: true, bloodType: true,
      emergencyContactName: true, emergencyContactPhone: true, memberNumber: true, createdAt: true, membership: true,
    },
  });
  if (!p) throw new HttpError(404, "Member not found.");
  const { membership, ...rest } = p;
  const assigned = await prisma.trainerAssignment.findFirst({ where: { patientId: p.id, endedAt: null }, select: { trainer: { select: { name: true } } } });
  return {
    ...rest,
    trainer: assigned?.trainer.name ?? null,
    fitness: await prisma.memberFitnessProfile.findUnique({ where: { patientId: p.id } }),
    membership: { status: effectiveStatus(membership, new Date()), expiresAt: membership?.expiresAt ?? null, remainingDays: remainingDays(membership, new Date()) },
    progress: await progressOf(p.id),
  };
});

api.put("/members/:patientId/profile", { summary: "Update a member's gym and contact details", body: profileBody }, async ({ user, params, body }) => {
  const { access } = await accessOf(user);
  if (!can(access, "members.manage")) {
    const coaching = can(access, "workouts.write") && Object.keys(body).every((k) => COACH_FIELDS.includes(k));
    if (!coaching) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
    await reach(user, access, params.patientId);
  }
  const { heightCm, targetWeightKg, goal, allergies, afitProfileId, ...contact } = body;
  const fitness = { heightCm, targetWeightKg, goal, allergies, afitProfileId };
  return prisma.$transaction(async (tx) => {
    await tx.patient.update({ where: { id: params.patientId }, data: contact });
    await tx.memberFitnessProfile.upsert({ where: { patientId: params.patientId }, create: { patientId: params.patientId, ...fitness }, update: fitness });
    await audit(tx, user, { action: "MEMBER_PROFILE_UPDATED", entityType: "patient", entityId: params.patientId, detail: { fields: Object.keys(body) } });
    return { success: true };
  });
});

/* ---------------- the member's own ---------------- */

api.get("/me/progress", { summary: "My streak, visit counts and badges" }, async ({ user }) => progressOf(await mine(user.id)));

api.get("/me/wellness", { summary: "My own daily entries, newest first" }, async ({ user }) =>
  prisma.wellnessEntry.findMany({ where: { patientId: await mine(user.id) }, orderBy: { day: "desc" }, take: 60 }));

const count = (max: number) => z.number().int().min(0).max(max).optional();
api.post(
  "/me/wellness",
  {
    summary: "Log today's weight, steps and the like. Saving again the same day updates it", status: 201,
    body: z.object({
      weightKg: z.number().min(20).max(400).optional(), muscleMassKg: z.number().min(5).max(200).optional(), bodyFatPercent: z.number().min(1).max(75).optional(),
      restingHr: z.number().int().min(25).max(220).optional(), steps: count(150_000), calories: count(20_000), notes: text(500).optional(),
    }),
  },
  async ({ user, body }) => {
    const patientId = await mine(user.id);
    const today = asDate(lagosStamp(new Date()));
    return prisma.wellnessEntry.upsert({ where: { patientId_day: { patientId, day: today } }, create: { patientId, day: today, ...body }, update: body });
  },
);

api.get("/members/:patientId/wellness", { summary: "A member's own daily entries" }, async ({ user, params }) => {
  const { access } = await need(user, "workouts.view");
  await reach(user, access, params.patientId);
  return prisma.wellnessEntry.findMany({ where: { patientId: params.patientId }, orderBy: { day: "desc" }, take: 60 });
});

export default api.router;
