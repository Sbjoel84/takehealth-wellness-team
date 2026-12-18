import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { audit } from "../lib/audit.js";
import { registrationLimit } from "../lib/rateLimit.js";
import { awaitingApproval, STAFF_REQUESTED } from "../lib/staffRequests.js";
import { createAccount, hashPassword, MAX_PASSWORD } from "../lib/accounts.js";
import { apiGroup, day, filled, HttpError, meta, paging, skipTake, type Actor } from "../lib/http.js";
import { findByCode, punch, spendPass, type Method } from "./attendance.js";
import { gateToken, newCode, passToken, verifyGateToken, type Subject } from "./credentials.js";
import { freshPin } from "./pins.js";
import { lagosDayRange, lagosParts } from "./lateness.js";
import { accessOf, need } from "./access.js";
import { can, DEFAULT_PAGES, isRole, PAGES, resolveAccess, ROLES } from "./permissions.js";

const api = apiGroup("/api/fitdesk", "FitDesk", "user");


api.get("/me", { summary: "My FitDesk role, pages and codes" }, async ({ user }) => {
  const { assignment, patientId, access } = await accessOf(user);
  const patient = patientId ? await prisma.patient.findUnique({ where: { id: patientId }, select: { memberNumber: true } }) : null;
  return {
    role: access.role,
    pages: access.pages,
    staffCode: assignment?.staffCode ?? null,
    memberNumber: patient?.memberNumber ?? null,
  };
});

api.get("/staff", { summary: "FitDesk staff, for picking people when assigning roles, departments and work" }, async ({ user }) => {
  const { access } = await accessOf(user);
  if (!can(access, "staff.manage") && !can(access, "departments.manage") && !can(access, "requests.approve")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const rows = await prisma.fitdeskAssignment.findMany({ where: { active: true }, include: { user: { select: { name: true } } }, orderBy: { user: { name: "asc" } } });
  return rows.map((s) => ({ userId: s.userId, name: s.user.name, role: s.role }));
});

/* ---------------- gate and passes ---------------- */

api.get("/gate", { summary: "The current gate QR code. Needs the terminal permission" }, async ({ user }) => {
  await need(user, "attendance.kiosk");
  const { token, expiresAt } = gateToken();
  return { token, expiresAt, path: `/gate-checkin?t=${encodeURIComponent(token)}` };
});

api.get("/me/pass", { summary: "My personal pass for the gate scanner. Valid for one minute, one scan" }, async ({ user }) => {
  const { assignment, patientId } = await accessOf(user);
  const subject: Subject | null = assignment?.active ? { kind: "STAFF", userId: user.id } : patientId ? { kind: "MEMBER", patientId } : null;
  if (!subject) throw new HttpError(404, "You do not have a gym membership or a staff account.");
  return passToken(subject, randomUUID());
});

const outcome = (r: Awaited<ReturnType<typeof punch>>) => ({ success: true, ...r });

api.post(
  "/gate/scan",
  { summary: "Scan the gate QR with my own phone to clock in or out", body: z.object({ token: filled(200) }) },
  async ({ user, body }) => {
    if (!verifyGateToken(body.token)) throw new HttpError(400, "This gate code has expired. Scan the screen again.", "BAD_GATE");
    const { assignment, patientId } = await accessOf(user);
    const subject: Subject | null = assignment?.active ? { kind: "STAFF", userId: user.id } : patientId ? { kind: "MEMBER", patientId } : null;
    if (!subject) throw new HttpError(403, "Your account has no gym membership or staff role.", "NO_SUBJECT");
    return outcome(await punch(subject, "GATE_QR", { id: user.id, name: user.name }));
  },
);

api.post(
  "/kiosk/punch",
  {
    summary: "At the gate terminal: clock someone in or out with a pass QR, PIN, member number or staff code",
    body: z.object({ value: filled(600) }),
  },
  async ({ user, body }) => {
    await need(user, "attendance.kiosk");
    const value = body.value.trim();
    let subject: Subject;
    let method: Method;
    if (value.startsWith("p1.")) {
      subject = await spendPass(value);
      method = "PASS_QR";
    } else {
      const found = await findByCode(value);
      if (!found) throw new HttpError(404, "No one matches that code. Check it and try again.", "NOT_FOUND");
      ({ subject, method } = found);
    }
    return outcome(await punch(subject, method, { id: user.id, name: user.name }));
  },
);

/* ---------------- attendance records ---------------- */

api.get(
  "/attendance/live",
  { summary: "Who is in the gym now" },
  async ({ user }) => {
    await need(user, "attendance.view");
    const open = await prisma.attendance.findMany({
      where: { checkOutAt: null, autoClosed: false, checkInAt: { gt: new Date(Date.now() - 16 * 60 * 60 * 1000) } },
      include: { patient: { select: { firstName: true, lastName: true } }, user: { select: { name: true } } },
      orderBy: { checkInAt: "desc" },
    });
    return {
      members: open.filter((a) => a.kind === "MEMBER").length,
      staff: open.filter((a) => a.kind === "STAFF").length,
      people: open.map((a) => ({
        kind: a.kind,
        name: a.patient ? `${a.patient.firstName} ${a.patient.lastName}`.trim() : (a.user?.name ?? ""),
        since: a.checkInAt,
      })),
    };
  },
);

api.get(
  "/attendance",
  {
    summary: "Attendance records for a day",
    query: z.object({ ...paging, day: day.optional(), kind: z.enum(["MEMBER", "STAFF"]).optional() }),
  },
  async ({ user, query: q }) => {
    await need(user, "attendance.view");
    const { start, end } = lagosDayRange(q.day ?? lagosParts(new Date()).day);
    const where = { checkInAt: { gte: start, lt: end }, ...(q.kind && { kind: q.kind }) };
    const [rows, total] = await Promise.all([
      prisma.attendance.findMany({
        where,
        orderBy: { checkInAt: "desc" },
        ...skipTake(q),
        include: { patient: { select: { firstName: true, lastName: true, memberNumber: true } }, user: { select: { name: true } } },
      }),
      prisma.attendance.count({ where }),
    ]);
    return {
      data: rows.map((a) => ({
        id: a.id,
        kind: a.kind,
        name: a.patient ? `${a.patient.firstName} ${a.patient.lastName}`.trim() : (a.user?.name ?? ""),
        memberNumber: a.patient?.memberNumber ?? null,
        checkInAt: a.checkInAt,
        checkOutAt: a.checkOutAt,
        durationMinutes: a.checkOutAt ? Math.round((a.checkOutAt.getTime() - a.checkInAt.getTime()) / 60_000) : null,
        lateMinutes: a.lateMinutes,
        method: a.method,
        autoClosed: a.autoClosed,
      })),
      meta: meta(q, total),
    };
  },
);

/* ---------------- credentials and roles ---------------- */

api.put(
  "/members/:patientId/credentials",
  { summary: "Give a member a member number and PIN. The PIN is shown once", body: z.object({ resetPin: z.boolean().default(false) }) },
  async ({ user, params, body }) => {
    await need(user, "members.manage");
    const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
    if (!patient) throw new HttpError(404, "Member not found.");
    const issuePin = body.resetPin || !patient.pinHash;
    const fresh = issuePin ? await freshPin() : null;
    const memberNumber = patient.memberNumber ?? newCode("THM");
    await prisma.$transaction(async (tx) => {
      await tx.patient.update({ where: { id: patient.id }, data: { memberNumber, ...(fresh && { pinHash: fresh.hash }) } });
      await audit(tx, user, { action: fresh ? "MEMBER_PIN_ISSUED" : "MEMBER_NUMBER_ISSUED", entityType: "patient", entityId: patient.id });
    });
    return { memberNumber, ...(fresh && { pin: fresh.pin }) };
  },
);

api.put(
  "/staff/:userId",
  {
    summary: "Set a staff member's FitDesk role, shift, staff code and PIN",
    body: z.object({
      role: z.string().optional(),
      shiftStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00").optional(),
      active: z.boolean().optional(),
      resetPin: z.boolean().default(false),
    }),
  },
  async ({ user, params, body }) => {
    const { access } = await need(user, "staff.manage");
    const touchesRoles = body.role !== undefined || body.active !== undefined;
    if (touchesRoles && !can(access, "roles.manage")) {
      throw new HttpError(403, "Only a super admin can change roles.", "FORBIDDEN");
    }
    if (body.role !== undefined && !isRole(body.role)) throw new HttpError(400, "Unknown role.");
    const target = await prisma.user.findUnique({ where: { id: params.userId }, include: { fitdeskAssignment: true } });
    if (!target) throw new HttpError(404, "User not found.");
    if (target.id === user.id && body.active === false) throw new HttpError(400, "You cannot deactivate yourself.");
    const existing = target.fitdeskAssignment;
    if (!existing && !body.role) throw new HttpError(400, "Choose a role for this person first.");

    const fresh = body.resetPin || !existing?.pinHash ? await freshPin() : null;
    const data = {
      ...(body.role !== undefined && { role: body.role }),
      ...(body.shiftStart !== undefined && { shiftStart: body.shiftStart }),
      ...(body.active !== undefined && { active: body.active }),
      ...(fresh && { pinHash: fresh.hash }),
    };
    const saved = await prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.fitdeskAssignment.update({ where: { userId: target.id }, data })
        : await tx.fitdeskAssignment.create({
            data: { userId: target.id, role: body.role!, staffCode: newCode("THS"), grantedBy: user.id, ...data },
          });
      if (existing && !row.staffCode) await tx.fitdeskAssignment.update({ where: { id: row.id }, data: { staffCode: newCode("THS") } });
      await audit(tx, user, {
        action: "FITDESK_ACCESS_CHANGED",
        entityType: "user",
        entityId: target.id,
        detail: { role: row.role, active: row.active, pinReset: !!fresh, before: existing ? { role: existing.role, active: existing.active } : null },
      });
      // Someone who can no longer train must not stay anyone's trainer. The history is kept.
      let released = 0;
      if (!row.active || row.role !== "trainer") {
        ({ count: released } = await tx.trainerAssignment.updateMany({ where: { trainerUserId: target.id, endedAt: null }, data: { endedAt: new Date() } }));
        if (released) await audit(tx, user, { action: "TRAINER_CLIENTS_RELEASED", entityType: "user", entityId: target.id, detail: { clients: released } });
      }
      return { ...(await tx.fitdeskAssignment.findUniqueOrThrow({ where: { userId: target.id } })), released };
    });
    return { releasedClients: saved.released, role: saved.role, active: saved.active, shiftStart: saved.shiftStart, staffCode: saved.staffCode, ...(fresh && { pin: fresh.pin }) };
  },
);

api.get("/staff/all", { summary: "Everyone with a FitDesk role, with their departments, pages, shift and staff code" }, async ({ user }) => {
  await need(user, "staff.manage");
  const rows = await prisma.fitdeskAssignment.findMany({
    include: { user: { select: { name: true, email: true, role: true } } },
    orderBy: { user: { name: "asc" } },
  });
  const joined = await prisma.departmentMember.findMany({ where: { userId: { in: rows.map((s) => s.userId) } }, include: { department: true } });
  const departmentsOf = (userId: string) => joined.filter((m) => m.userId === userId).map((m) => m.department);
  return rows.map((s) => ({
    userId: s.userId,
    name: s.user.name,
    email: s.user.email,
    role: s.role,
    pages: resolveAccess({ role: s.user.role, assignment: s, departmentPages: departmentsOf(s.userId).filter((d) => d.active).flatMap((d) => d.pages) }).pages,
    departments: departmentsOf(s.userId).map((d) => ({ id: d.id, name: d.name })),
    active: s.active,
    shiftStart: s.shiftStart,
    staffCode: s.staffCode,
    hasPin: !!s.pinHash,
  }));
});

api.get("/staff/options", { summary: "The roles and pages that can be assigned, with each role's default pages" }, async ({ user }) => {
  await need(user, "staff.manage");
  return { roles: ROLES, pages: PAGES, defaults: DEFAULT_PAGES };
});

api.get(
  "/users",
  { summary: "Find an existing account by name or email, to give it a FitDesk role", query: z.object({ search: z.string().trim().min(2).max(100) }) },
  async ({ user, query }) => {
    await need(user, "roles.manage");
    const rows = await prisma.user.findMany({
      where: { OR: [{ name: { contains: query.search, mode: "insensitive" } }, { email: { contains: query.search, mode: "insensitive" } }] },
      select: { id: true, name: true, email: true, fitdeskAssignment: { select: { role: true } } },
      orderBy: { name: "asc" },
      take: 20,
    });
    return rows.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.fitdeskAssignment?.role ?? null }));
  },
);

api.post(
  "/staff/accounts",
  {
    summary: "Create a login for a new staff member and give it a FitDesk role. The PIN is shown once",
    body: z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().toLowerCase().email().max(200),
      password: z.string().min(12).max(MAX_PASSWORD),
      role: z.string(),
      shiftStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00").optional(),
    }),
  },
  async ({ user, body }) => {
    await need(user, "roles.manage");
    if (!isRole(body.role)) throw new HttpError(400, "Unknown role.");
    if (body.role === "super_admin") throw new HttpError(400, "Super admins are set up on the server, not here.");
    if (await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } })) {
      throw new HttpError(409, "An account with this email already exists. Give it a role instead.");
    }
    const fresh = await freshPin();
    const created = await createAccount({ name: body.name, email: body.email, passwordHash: await hashPassword(body.password) });
    try {
      await prisma.$transaction(async (tx) => {
        await tx.fitdeskAssignment.create({
          data: { userId: created.id, role: body.role, staffCode: newCode("THS"), pinHash: fresh.hash, grantedBy: user.id, ...(body.shiftStart && { shiftStart: body.shiftStart }) },
        });
        await audit(tx, user, { action: "FITDESK_ACCOUNT_CREATED", entityType: "user", entityId: created.id, detail: { role: body.role } });
      });
    } catch (err) {
      // An account with no role would be a stray login. Remove it so the request can be retried.
      await prisma.user.delete({ where: { id: created.id } }).catch(() => undefined);
      throw err;
    }
    const row = await prisma.fitdeskAssignment.findUniqueOrThrow({ where: { userId: created.id } });
    return { userId: created.id, role: row.role, staffCode: row.staffCode, pin: fresh.pin };
  },
);

/* ---------------- staff who sign up themselves ---------------- */

api.router.use("/staff/register", registrationLimit());

api.post(
  "/staff/register",
  {
    summary: "Ask for a staff account. It cannot sign in until a super admin approves it",
    access: "public",
    status: 201,
    body: z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().toLowerCase().email().max(200),
      password: z.string().min(12, "Use at least 12 characters").max(MAX_PASSWORD),
    }),
  },
  async ({ body }) => {
    // Nobody may take an email that is already on a login, a registration or a client's record.
    const [user, registration, patient] = await Promise.all([
      prisma.user.findUnique({ where: { email: body.email }, select: { id: true } }),
      prisma.clientRegistration.findFirst({ where: { email: body.email }, select: { id: true } }),
      prisma.patient.findFirst({ where: { email: body.email }, select: { id: true } }),
    ]);
    if (user || registration || patient) {
      throw new HttpError(409, "This email is already registered with TakeHealth. Sign in, or ask an administrator to add you as staff.", "EMAIL_TAKEN");
    }
    // Made without a session, so signing up never signs anyone in.
    const created = await createAccount({ name: body.name, email: body.email, passwordHash: await hashPassword(body.password) });
    try {
      await prisma.$transaction(async (tx) => {
        // Nothing has proved they own this address.
        await tx.user.update({ where: { id: created.id }, data: { emailVerified: false } });
        await audit(tx, { id: created.id, name: body.name }, { action: STAFF_REQUESTED, entityType: "user", entityId: created.id });
      });
    } catch (err) {
      // Without this record no super admin would see the request, so undo the login.
      await prisma.user.delete({ where: { id: created.id } }).catch(() => undefined);
      throw err;
    }
    return { requested: true };
  },
);

api.get("/staff/requests", { summary: "People who asked for a staff account and have no role yet" }, async ({ user }) => {
  await need(user, "roles.manage");
  const asked = await prisma.auditLog.findMany({ where: { action: STAFF_REQUESTED }, select: { entityId: true }, orderBy: { createdAt: "desc" }, take: 200 });
  const rows = await prisma.user.findMany({
    where: { id: { in: asked.map((a) => a.entityId) }, fitdeskAssignment: null },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  return rows.map((u) => ({ ...u, role: null }));
});

api.delete("/staff/requests/:userId", { summary: "Decline a staff sign-up and remove its login" }, async ({ user, params }) => {
  await need(user, "roles.manage");
  // Only an account still waiting can be removed this way, never a client or an approved person.
  if (!(await awaitingApproval(params.userId))) throw new HttpError(404, "There is no request waiting for this person.");
  await prisma.$transaction(async (tx) => {
    const gone = await tx.user.delete({ where: { id: params.userId }, select: { email: true } });
    await audit(tx, user, { action: "STAFF_ACCESS_DECLINED", entityType: "user", entityId: params.userId, detail: { email: gone.email } });
  });
});

export default api.router;
