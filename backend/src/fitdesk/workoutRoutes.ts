import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { apiGroup, day, filled, HttpError, text } from "../lib/http.js";
import { accessOf, need, reach } from "./access.js";
import { lagosParts } from "./lateness.js";
import { addDay, weekdayOf } from "./schedule.js";

const api = apiGroup("/api/fitdesk", "FitDesk: workouts", "user");
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
const asDay = (d: Date) => d.toISOString().slice(0, 10);

/* ---------------- exercise library ---------------- */

const exerciseBody = z.object({ name: filled(100), muscleGroup: text(60).optional(), equipment: text(60).optional(), instructions: text(2000).optional(), active: z.boolean().default(true) });

api.get("/exercises", { summary: "The exercise library" }, async ({ user }) => {
  await need(user, "workouts.view");
  return prisma.exercise.findMany({ orderBy: { name: "asc" } });
});
api.post("/exercises", { summary: "Add an exercise", body: exerciseBody, status: 201 }, async ({ user, body }) => {
  await need(user, "workouts.write");
  return prisma.exercise.create({ data: { ...body, createdBy: user.id } });
});
api.patch("/exercises/:id", { summary: "Change or retire an exercise", body: exerciseBody.partial() }, async ({ user, params, body }) => {
  await need(user, "workouts.write");
  return prisma.exercise.update({ where: { id: params.id }, data: body });
});

/* ---------------- programs ---------------- */

const itemBody = z.object({
  exerciseId: filled(40),
  dayOfWeek: z.number().int().min(1).max(7),
  sets: z.number().int().min(1).max(20),
  reps: z.string().trim().regex(/^\d{1,3}(-\d{1,3})?$/, "Use a number like 10, or a range like 8-12"),
  restSeconds: z.number().int().min(0).max(1800).optional(),
  weightKg: z.number().min(0).max(1000).optional(),
  notes: text(300).optional(),
});

const programInclude = { items: { where: { active: true }, orderBy: [{ dayOfWeek: "asc" as const }, { position: "asc" as const }], include: { exercise: { select: { name: true, muscleGroup: true } } } } };
const shapeProgram = (p: Prisma.WorkoutProgramGetPayload<{ include: typeof programInclude }>) => ({
  id: p.id, name: p.name, goal: p.goal, status: p.status, startsOn: asDay(p.startsOn), endsOn: p.endsOn ? asDay(p.endsOn) : null, notes: p.notes,
  items: p.items.map((i) => ({ id: i.id, exerciseId: i.exerciseId, exercise: i.exercise.name, muscleGroup: i.exercise.muscleGroup, dayOfWeek: i.dayOfWeek, sets: i.sets, reps: i.reps, restSeconds: i.restSeconds, weightKg: i.weightKg, notes: i.notes })),
});

async function checkExercises(ids: string[]) {
  const found = await prisma.exercise.findMany({ where: { id: { in: ids }, active: true }, select: { id: true } });
  if (new Set(ids).size !== found.length) throw new HttpError(400, "One of the exercises is unknown or retired.");
}

api.post(
  "/members/:patientId/programs",
  {
    summary: "Write a workout program for a member",
    status: 201,
    body: z.object({
      name: filled(100), goal: text(200).optional(), notes: text(1000).optional(), startsOn: day, endsOn: day.optional(),
      items: z.array(itemBody).min(1, "Add at least one exercise").max(80),
    }),
  },
  async ({ user, params, body }) => {
    const { access } = await need(user, "workouts.write");
    await reach(user, access, params.patientId);
    if (body.endsOn && body.endsOn < body.startsOn) throw new HttpError(400, "The program cannot end before it starts.");
    await checkExercises(body.items.map((i) => i.exerciseId));
    const patient = await prisma.patient.findUnique({ where: { id: params.patientId }, select: { id: true } });
    if (!patient) throw new HttpError(404, "Member not found.");
    return prisma.$transaction(async (tx) => {
      const program = await tx.workoutProgram.create({
        data: {
          patientId: patient.id, trainerId: user.id, name: body.name, goal: body.goal, notes: body.notes, startsOn: asDate(body.startsOn), endsOn: body.endsOn ? asDate(body.endsOn) : null,
          items: { create: body.items.map((i, position) => ({ ...i, position })) },
        },
        include: programInclude,
      });
      await audit(tx, user, { action: "WORKOUT_PROGRAM_CREATED", entityType: "patient", entityId: patient.id, detail: { programId: program.id, name: program.name } });
      return shapeProgram(program);
    });
  },
);

api.get("/members/:patientId/programs", { summary: "A member's workout programs" }, async ({ user, params }) => {
  const { access } = await need(user, "workouts.view");
  await reach(user, access, params.patientId);
  const rows = await prisma.workoutProgram.findMany({ where: { patientId: params.patientId }, orderBy: { createdAt: "desc" }, include: programInclude });
  return rows.map(shapeProgram);
});

api.patch(
  "/programs/:id",
  { summary: "Rename, re-date or finish a program", body: z.object({ name: filled(100).optional(), goal: text(200).optional(), notes: text(1000).optional(), endsOn: day.optional(), status: z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]).optional() }) },
  async ({ user, params, body }) => {
    const { access } = await need(user, "workouts.write");
    return prisma.$transaction(async (tx) => {
      await lock(tx, "program", params.id);
      const p = await tx.workoutProgram.findUnique({ where: { id: params.id } });
      if (!p) throw new HttpError(404, "Program not found.");
      await reach(user, access, p.patientId, tx);
      if (body.endsOn && body.endsOn < asDay(p.startsOn)) throw new HttpError(400, "The program cannot end before it starts.");
      const { endsOn, ...rest } = body;
      const row = await tx.workoutProgram.update({ where: { id: p.id }, data: { ...rest, ...(endsOn && { endsOn: asDate(endsOn) }) }, include: programInclude });
      await audit(tx, user, { action: "WORKOUT_PROGRAM_CHANGED", entityType: "patient", entityId: p.patientId, detail: { programId: p.id, ...body } });
      return shapeProgram(row);
    });
  },
);

api.post("/programs/:id/items", { summary: "Add an exercise to a program", body: itemBody, status: 201 }, async ({ user, params, body }) => {
  const { access } = await need(user, "workouts.write");
  const p = await prisma.workoutProgram.findUnique({ where: { id: params.id } });
  if (!p) throw new HttpError(404, "Program not found.");
  await reach(user, access, p.patientId);
  if (p.status !== "ACTIVE") throw new HttpError(409, "This program is no longer active.", "NOT_ACTIVE");
  await checkExercises([body.exerciseId]);
  const position = await prisma.programExercise.count({ where: { programId: p.id, dayOfWeek: body.dayOfWeek } });
  await prisma.programExercise.create({ data: { ...body, programId: p.id, position } });
  return shapeProgram(await prisma.workoutProgram.findUniqueOrThrow({ where: { id: p.id }, include: programInclude }));
});

// Never deleted: completed work stays in the history.
api.delete("/programs/:id/items/:itemId", { summary: "Take an exercise out of a program. Past completions are kept" }, async ({ user, params }) => {
  const { access } = await need(user, "workouts.write");
  const item = await prisma.programExercise.findFirst({ where: { id: params.itemId, programId: params.id }, include: { program: true } });
  if (!item) throw new HttpError(404, "Exercise not found in this program.");
  await reach(user, access, item.program.patientId);
  await prisma.programExercise.update({ where: { id: item.id }, data: { active: false } });
  return shapeProgram(await prisma.workoutProgram.findUniqueOrThrow({ where: { id: params.id }, include: programInclude }));
});

/* ---------------- progress check-ins ---------------- */

api.post(
  "/members/:patientId/checkins",
  { summary: "Record a progress check-in", status: 201, body: z.object({ checkedOn: day.optional(), weightKg: z.number().min(10).max(500).optional(), bodyFatPercent: z.number().min(1).max(75).optional(), muscleMassKg: z.number().min(5).max(200).optional(), restingHr: z.number().int().min(25).max(220).optional(), steps: z.number().int().min(0).max(150_000).optional(), notes: text(1000).optional() }) },
  async ({ user, params, body }) => {
    const { access } = await need(user, "workouts.write");
    await reach(user, access, params.patientId);
    const today = lagosParts(new Date()).day;
    if ((body.checkedOn ?? today) > today) throw new HttpError(400, "A check-in cannot be dated in the future.");
    if (body.weightKg === undefined && body.bodyFatPercent === undefined && body.muscleMassKg === undefined && body.restingHr === undefined && body.steps === undefined && !body.notes) throw new HttpError(400, "Record a weight, body fat or a note.");
    return prisma.progressCheckin.create({ data: { patientId: params.patientId, trainerId: user.id, checkedOn: asDate(body.checkedOn ?? today), weightKg: body.weightKg, bodyFatPercent: body.bodyFatPercent, muscleMassKg: body.muscleMassKg, restingHr: body.restingHr, steps: body.steps, notes: body.notes } });
  },
);

api.get("/members/:patientId/checkins", { summary: "A member's progress check-ins" }, async ({ user, params }) => {
  const { access } = await need(user, "workouts.view");
  await reach(user, access, params.patientId);
  const rows = await prisma.progressCheckin.findMany({ where: { patientId: params.patientId }, orderBy: { checkedOn: "desc" }, take: 100 });
  return rows.map((c) => ({ id: c.id, checkedOn: asDay(c.checkedOn), weightKg: c.weightKg, bodyFatPercent: c.bodyFatPercent, muscleMassKg: c.muscleMassKg, restingHr: c.restingHr, steps: c.steps, notes: c.notes }));
});

/* ---------------- the member's own side ---------------- */

async function mine(userId: string) {
  const { patientId } = await accessOf({ id: userId, name: "", email: "", role: "" });
  if (!patientId) throw new HttpError(404, "You do not have a gym membership.", "NOT_A_MEMBER");
  return patientId;
}

api.get("/me/trainer", { summary: "My trainer's profile" }, async ({ user }) => {
  const patientId = await mine(user.id);
  const a = await prisma.trainerAssignment.findFirst({ where: { patientId, endedAt: null }, include: { trainer: { select: { name: true, trainerProfile: true } } } });
  if (!a) return { trainer: null };
  const p = a.trainer.trainerProfile;
  return { trainer: { name: a.trainer.name, bio: p?.bio ?? null, specializations: p?.specializations ?? [], certifications: p?.certifications ?? [], since: a.assignedAt } };
});

api.get("/me/workouts", { summary: "My active programs, with today's exercises and what I have ticked off" }, async ({ user }) => {
  const patientId = await mine(user.id);
  const today = lagosParts(new Date()).day;
  const weekStart = addDay(today, -(weekdayOf(today) - 1));
  const programs = await prisma.workoutProgram.findMany({ where: { patientId, status: "ACTIVE", startsOn: { lte: asDate(today) } }, orderBy: { createdAt: "desc" }, include: programInclude });
  const live = programs.filter((p) => !p.endsOn || asDay(p.endsOn) >= today);
  const done = await prisma.exerciseCompletion.findMany({ where: { patientId, completedOn: { gte: asDate(weekStart) }, programExerciseId: { in: live.flatMap((p) => p.items.map((i) => i.id)) } } });
  const byKey = new Map(done.map((c) => [`${c.programExerciseId}|${asDay(c.completedOn)}`, c]));
  return {
    today, weekday: weekdayOf(today),
    programs: live.map((p) => ({
      ...shapeProgram(p),
      items: shapeProgram(p).items.map((i) => {
        const date = addDay(weekStart, i.dayOfWeek - 1); // this week's date for that weekday
        const c = byKey.get(`${i.id}|${date}`);
        return { ...i, date, done: !!c, setsDone: c?.setsDone ?? null, canTick: date <= today };
      }),
    })),
  };
});

api.post(
  "/me/workouts/items/:itemId/complete",
  { summary: "Tick off an exercise for today. Sending it again updates it", body: z.object({ setsDone: z.number().int().min(0).max(50), repsDone: text(40).optional(), weightKg: z.number().min(0).max(1000).optional(), note: text(300).optional(), date: day.optional() }) },
  async ({ user, params, body }) => {
    const patientId = await mine(user.id);
    const today = lagosParts(new Date()).day;
    const date = body.date ?? today;
    if (date > today) throw new HttpError(400, "You cannot tick off an exercise in the future.");
    if (date < addDay(today, -6)) throw new HttpError(400, "You can only record the last 7 days.");
    const item = await prisma.programExercise.findUnique({ where: { id: params.itemId }, include: { program: true } });
    // Another member's exercise looks the same as one that does not exist.
    if (!item || !item.active || item.program.patientId !== patientId) throw new HttpError(404, "Exercise not found.");
    if (item.program.status !== "ACTIVE") throw new HttpError(409, "This program is no longer active.", "NOT_ACTIVE");
    if (weekdayOf(date) !== item.dayOfWeek) throw new HttpError(400, "That exercise is not scheduled for that day.");
    if (date < asDay(item.program.startsOn)) throw new HttpError(400, "The program had not started on that day.");
    const data = { setsDone: body.setsDone, repsDone: body.repsDone, weightKg: body.weightKg, note: body.note };
    await prisma.exerciseCompletion.upsert({
      where: { programExerciseId_completedOn: { programExerciseId: item.id, completedOn: asDate(date) } },
      create: { programExerciseId: item.id, patientId, completedOn: asDate(date), ...data },
      update: data,
    });
    return { success: true, date };
  },
);

api.get("/me/checkins", { summary: "My progress check-ins" }, async ({ user }) => {
  const patientId = await mine(user.id);
  const rows = await prisma.progressCheckin.findMany({ where: { patientId }, orderBy: { checkedOn: "desc" }, take: 50 });
  return rows.map((c) => ({ id: c.id, checkedOn: asDay(c.checkedOn), weightKg: c.weightKg, bodyFatPercent: c.bodyFatPercent, notes: c.notes }));
});

export default api.router;
