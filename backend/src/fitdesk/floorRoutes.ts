import { z } from "zod";
import { prisma } from "../db.js";
import { audit } from "../lib/audit.js";
import { apiGroup, day, filled, HttpError, text } from "../lib/http.js";
import { accessOf, need, reach } from "./access.js";
import { punch } from "./attendance.js";
import { heatmap, hourly, lagosStamp } from "./insights.js";
import { lagosDayRange, lagosParts } from "./lateness.js";
import { notify, peopleWith } from "./ops/notify.js";
import { can } from "./permissions.js";

const api = apiGroup("/api/fitdesk", "FitDesk: gym floor", "user");
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);
const today = () => lagosParts(new Date()).day;
const LATE_GRACE = 30;

api.post(
  "/attendance/punch",
  { summary: "Front desk: clock a chosen member or staff person in or out", body: z.object({ patientId: z.string().optional(), userId: z.string().optional() }) },
  async ({ user, body }) => {
    const { access } = await accessOf(user);
    if (!can(access, "attendance.kiosk") && !can(access, "attendance.manage")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
    if (!body.patientId === !body.userId) throw new HttpError(400, "Choose one person.");
    const subject = body.patientId ? { kind: "MEMBER" as const, patientId: body.patientId } : { kind: "STAFF" as const, userId: body.userId! };
    const result = await punch(subject, "DESK", { id: user.id, name: user.name });
    await audit(prisma, user, { action: "ATTENDANCE_BY_DESK", entityType: body.patientId ? "patient" : "user", entityId: body.patientId ?? body.userId!, detail: { action: result.action } });
    return { success: true, ...result };
  },
);

/** Who was in, who was late and who has not come, for one day. */
async function board(on: string) {
  const { start, end } = lagosDayRange(on);
  const [rows, staff, members, holiday] = await Promise.all([
    prisma.attendance.findMany({ where: { checkInAt: { gte: start, lt: end } }, orderBy: { checkInAt: "asc" } }),
    prisma.fitdeskAssignment.findMany({ where: { active: true }, include: { user: { select: { name: true } } }, orderBy: { user: { name: "asc" } } }),
    prisma.patient.findMany({
      where: { membership: { status: "ACTIVE", expiresAt: { gt: start }, startsAt: { lt: end } } },
      select: { id: true, firstName: true, lastName: true, phone: true, memberNumber: true, membership: { select: { expiresAt: true } } },
      orderBy: { firstName: "asc" },
    }),
    prisma.holiday.findUnique({ where: { day: asDate(on) } }),
  ]);
  const now = lagosParts(new Date());
  const visit = (mineRows: typeof rows) => ({
    checkInAt: mineRows[0]?.checkInAt ?? null,
    checkOutAt: mineRows.at(-1)?.checkOutAt ?? null,
    minutes: mineRows.reduce((t, r) => t + (r.checkOutAt ? Math.round((r.checkOutAt.getTime() - r.checkInAt.getTime()) / 60_000) : 0), 0),
    inside: !!mineRows.at(-1) && !mineRows.at(-1)!.checkOutAt && !mineRows.at(-1)!.autoClosed,
  });
  return {
    day: on,
    holiday: holiday?.name ?? null,
    staff: staff.map((s) => {
      const own = rows.filter((r) => r.userId === s.userId);
      const [h, m] = s.shiftStart.split(":").map(Number);
      const due = on < now.day || (on === now.day && now.minutes >= h * 60 + m + LATE_GRACE);
      const status = own.length ? ((own[0].lateMinutes ?? 0) > 0 ? "LATE" : "ON_TIME") : holiday ? "HOLIDAY" : due ? "ABSENT" : "NOT_YET";
      return { userId: s.userId, name: s.user.name, role: s.role, shiftStart: s.shiftStart, lateMinutes: own[0]?.lateMinutes ?? null, status, ...visit(own) };
    }),
    members: members.map((p) => {
      const own = rows.filter((r) => r.patientId === p.id);
      return {
        patientId: p.id, name: `${p.firstName} ${p.lastName}`.trim(), phone: p.phone, memberNumber: p.memberNumber, expiresAt: p.membership?.expiresAt ?? null,
        status: own.length ? "PRESENT" : holiday ? "HOLIDAY" : on < now.day ? "ABSENT" : "NOT_YET", ...visit(own),
      };
    }),
  };
}

api.get("/attendance/board", { summary: "Staff on time, late and absent, and members present or not, for a day", query: z.object({ day: day.optional() }) }, async ({ user, query: q }) => {
  await need(user, "attendance.view");
  return board(q.day ?? today());
});

async function calendar(patientId: string, month: string) {
  const start = new Date(`${month}-01T00:00:00+01:00`);
  const next = new Date(start.getTime() + 32 * 86_400_000);
  const end = new Date(`${lagosStamp(next).slice(0, 7)}-01T00:00:00+01:00`);
  const [rows, holidays, patient] = await Promise.all([
    prisma.attendance.findMany({ where: { patientId, checkInAt: { gte: start, lt: end } }, orderBy: { checkInAt: "asc" } }),
    prisma.holiday.findMany({ where: { day: { gte: asDate(`${month}-01`), lt: asDate(lagosStamp(end)) } } }),
    prisma.patient.findUnique({ where: { id: patientId }, select: { createdAt: true } }),
  ]);
  return {
    month,
    joinedOn: patient ? lagosStamp(patient.createdAt) : null,
    visits: rows.map((r) => ({ day: lagosStamp(r.checkInAt), checkInAt: r.checkInAt, checkOutAt: r.checkOutAt })),
    holidays: holidays.map((h) => ({ day: h.day.toISOString().slice(0, 10), name: h.name })),
  };
}
const monthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-12").optional() });

api.get("/me/calendar", { summary: "My attendance for a month", query: monthQuery }, async ({ user, query: q }) => {
  const p = await prisma.patient.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!p) throw new HttpError(404, "You do not have a gym membership.");
  return calendar(p.id, q.month ?? today().slice(0, 7));
});

api.get("/members/:patientId/calendar", { summary: "A member's attendance for a month", query: monthQuery }, async ({ user, params, query: q }) => {
  await need(user, "attendance.view");
  return calendar(params.patientId, q.month ?? today().slice(0, 7));
});

api.get("/me/shifts", { summary: "My own staff clock-in and clock-out history" }, async ({ user }) => {
  const a = await prisma.fitdeskAssignment.findUnique({ where: { userId: user.id } });
  if (!a) throw new HttpError(404, "You do not have a staff account.");
  const rows = await prisma.attendance.findMany({ where: { userId: user.id }, orderBy: { checkInAt: "desc" }, take: 60 });
  return {
    staffCode: a.staffCode, shiftStart: a.shiftStart,
    data: rows.map((r) => ({ id: r.id, checkInAt: r.checkInAt, checkOutAt: r.checkOutAt, lateMinutes: r.lateMinutes, autoClosed: r.autoClosed })),
  };
});

api.get("/holidays", { summary: "Holidays on which nobody is marked absent" }, async ({ user }) => {
  await need(user, "attendance.view");
  const rows = await prisma.holiday.findMany({ orderBy: { day: "desc" }, take: 60 });
  return rows.map((h) => ({ day: h.day.toISOString().slice(0, 10), name: h.name }));
});

api.put("/holidays/:day", { summary: "Add or rename a holiday", body: z.object({ name: filled(80) }) }, async ({ user, params, body }) => {
  await need(user, "attendance.manage");
  const on = day.parse(params.day);
  await prisma.holiday.upsert({ where: { day: asDate(on) }, create: { day: asDate(on), name: body.name }, update: { name: body.name } });
  await audit(prisma, user, { action: "HOLIDAY_SET", entityType: "holiday", entityId: on, detail: { name: body.name } });
  return { success: true };
});

api.delete("/holidays/:day", { summary: "Remove a holiday" }, async ({ user, params }) => {
  await need(user, "attendance.manage");
  const on = day.parse(params.day);
  await prisma.holiday.deleteMany({ where: { day: asDate(on) } });
  await audit(prisma, user, { action: "HOLIDAY_REMOVED", entityType: "holiday", entityId: on });
  return { success: true };
});

api.post("/attendance/audit", { summary: "Run today's absence check and tell managers who is late or absent" }, async ({ user }) => {
  await need(user, "attendance.manage");
  const b = await board(today());
  const late = b.staff.filter((s) => s.status === "LATE").map((s) => s.name);
  const absent = b.staff.filter((s) => s.status === "ABSENT").map((s) => s.name);
  const notIn = b.members.filter((m) => m.status === "NOT_YET").length;
  if (late.length || absent.length) {
    await notify(prisma, await peopleWith(prisma, ["gym_admin", "org_admin"]), {
      type: "ATTENDANCE_AUDIT", title: `Attendance check: ${absent.length} absent, ${late.length} late`,
      body: [absent.length && `Absent: ${absent.join(", ")}`, late.length && `Late: ${late.join(", ")}`].filter(Boolean).join(". ").slice(0, 500),
      link: "/admin/attendance",
    });
  }
  await audit(prisma, user, { action: "ATTENDANCE_AUDIT_RUN", entityType: "attendance", entityId: b.day, detail: { late: late.length, absent: absent.length } });
  return { day: b.day, holiday: b.holiday, late, absent, membersNotInYet: notIn };
});

api.get("/attendance/traffic", { summary: "Busy hours: check-ins by weekday and hour, and today's arrivals against departures" }, async ({ user }) => {
  await need(user, "attendance.view");
  const { start, end } = lagosDayRange(today());
  const [recent, todays] = await Promise.all([
    prisma.attendance.findMany({ where: { kind: "MEMBER", checkInAt: { gte: new Date(Date.now() - 28 * 86_400_000) } }, select: { checkInAt: true } }),
    prisma.attendance.findMany({ where: { kind: "MEMBER", OR: [{ checkInAt: { gte: start, lt: end } }, { checkOutAt: { gte: start, lt: end } }] }, select: { checkInAt: true, checkOutAt: true } }),
  ]);
  return {
    days: 28,
    heatmap: heatmap(recent.map((r) => r.checkInAt)),
    today: {
      checkIns: hourly(todays.filter((t) => t.checkInAt >= start).map((t) => t.checkInAt)),
      checkOuts: hourly(todays.flatMap((t) => (t.checkOutAt && t.checkOutAt < end ? [t.checkOutAt] : []))),
    },
  };
});

/* ---------------- training sessions ---------------- */

const sessionShape = async (rows: { id: string; patientId: string; trainerUserId: string; day: Date; startTime: string; durationMin: number; title: string; focus: string | null; notes: string | null; completed: boolean }[]) => {
  const [patients, users] = await Promise.all([
    prisma.patient.findMany({ where: { id: { in: rows.map((r) => r.patientId) } }, select: { id: true, firstName: true, lastName: true } }),
    prisma.user.findMany({ where: { id: { in: rows.map((r) => r.trainerUserId) } }, select: { id: true, name: true } }),
  ]);
  const member = new Map(patients.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]));
  const trainer = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, day: r.day.toISOString().slice(0, 10), member: member.get(r.patientId) ?? "Unknown", trainer: trainer.get(r.trainerUserId) ?? "Unknown" }));
};

api.get("/sessions", { summary: "Training sessions for a day: mine, or everyone's for managers", query: z.object({ day: day.optional() }) }, async ({ user, query: q }) => {
  const { access } = await need(user, "workouts.view");
  const rows = await prisma.trainingSession.findMany({
    where: { day: asDate(q.day ?? today()), ...(!can(access, "trainers.manage") && { trainerUserId: user.id }) },
    orderBy: { startTime: "asc" },
  });
  return sessionShape(rows);
});

api.get("/members/:patientId/sessions", { summary: "A member's training sessions" }, async ({ user, params }) => {
  const { access } = await need(user, "workouts.view");
  await reach(user, access, params.patientId);
  return sessionShape(await prisma.trainingSession.findMany({ where: { patientId: params.patientId }, orderBy: { day: "desc" }, take: 60 }));
});

api.get("/me/sessions", { summary: "My training sessions" }, async ({ user }) => {
  const p = await prisma.patient.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!p) throw new HttpError(404, "You do not have a gym membership.");
  return sessionShape(await prisma.trainingSession.findMany({ where: { patientId: p.id }, orderBy: { day: "desc" }, take: 60 }));
});

api.post(
  "/members/:patientId/sessions",
  {
    summary: "Book or log a training session", status: 201,
    body: z.object({ day, startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00"), durationMin: z.number().int().min(5).max(480), title: filled(140), focus: text(80).optional(), notes: text(2000).optional(), completed: z.boolean().default(false) }),
  },
  async ({ user, params, body }) => {
    const { access } = await need(user, "workouts.write");
    await reach(user, access, params.patientId);
    const { day: on, ...rest } = body;
    const row = await prisma.trainingSession.create({ data: { ...rest, day: asDate(on), patientId: params.patientId, trainerUserId: user.id } });
    await audit(prisma, user, { action: "SESSION_SAVED", entityType: "patient", entityId: params.patientId });
    return { id: row.id };
  },
);

api.patch("/sessions/:id", { summary: "Mark a session done or add notes", body: z.object({ completed: z.boolean().optional(), notes: text(2000).optional() }) }, async ({ user, params, body }) => {
  const { access } = await need(user, "workouts.write");
  const s = await prisma.trainingSession.findUnique({ where: { id: params.id } });
  if (!s) throw new HttpError(404, "Session not found.");
  await reach(user, access, s.patientId);
  await prisma.trainingSession.update({ where: { id: s.id }, data: body });
  return { success: true };
});

export default api.router;
