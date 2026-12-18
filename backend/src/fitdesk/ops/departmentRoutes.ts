import { z } from "zod";
import { prisma } from "../../db.js";
import { audit, lock } from "../../lib/audit.js";
import { apiGroup, day, filled, HttpError, kobo, text } from "../../lib/http.js";
import { lagosParts } from "../lateness.js";
import { need } from "../access.js";
import { isPage } from "../permissions.js";
import { asDate, asDay, namesOf, opsActor } from "./common.js";
import { activeStaff, notify } from "./notify.js";
import { canMoveDeliverable, isOverdue } from "./rules.js";
import { DEPARTMENTS } from "./rules.js";

const api = apiGroup("/api/fitdesk", "FitDesk: departments", "user");

/** Names used before. A department still carrying one is renamed; a name someone chose is left alone. */
const FORMER_NAMES = [["FITNESS", "Fitness & Wellness"], ["SPA", "Spa & Recovery"]] as const;

/** The standard departments exist from the start. Safe to run at every start. */
export async function ensureDepartments() {
  for (const [code, name] of FORMER_NAMES) {
    await prisma.department.updateMany({ where: { code, name }, data: { name: DEPARTMENTS.find(([c]) => c === code)![1] } });
  }
  for (const [code, name] of DEPARTMENTS) {
    await prisma.department.upsert({ where: { code }, create: { code, name }, update: {} });
  }
}

api.get("/departments", { summary: "Departments with their leads and headcount" }, async ({ user }) => {
  await opsActor(user, ["requests.create", "departments.manage"]);
  const rows = await prisma.department.findMany({ orderBy: { name: "asc" }, include: { members: true } });
  // People who have been deactivated are not counted and do not show as leads.
  const active = await activeStaff(prisma, rows.flatMap((d) => d.members.map((m) => m.userId)));
  for (const d of rows) d.members = d.members.filter((m) => active.has(m.userId));
  const name = await namesOf(rows.flatMap((d) => d.members.filter((m) => m.isLead).map((m) => m.userId)));
  // Spent means claims approved or paid for expenses dated this month.
  const sums = await prisma.expenseClaim.groupBy({ by: ["departmentId"], where: { status: { in: ["APPROVED", "PAID"] }, incurredOn: { gte: asDate(`${lagosParts(new Date()).day.slice(0, 7)}-01`) } }, _sum: { amountKobo: true } });
  const spent = new Map(sums.map((x) => [x.departmentId, x._sum.amountKobo ?? 0]));
  return rows.map((d) => ({
    id: d.id, code: d.code, name: d.name, active: d.active, pages: d.pages, headcount: d.members.length, description: d.description, monthlyBudgetKobo: d.monthlyBudgetKobo, spentThisMonthKobo: spent.get(d.id) ?? 0,
    leads: d.members.filter((m) => m.isLead).map((m) => ({ userId: m.userId, name: name(m.userId) })),
  }));
});

api.post("/departments", { summary: "Add a department for another service", status: 201, body: z.object({ name: filled(60), description: text(500).optional() }) }, async ({ user, body }) => {
  await opsActor(user, ["departments.manage"]);
  const code = body.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!code) throw new HttpError(400, "Give the department a name using letters or numbers.");
  return prisma.$transaction(async (tx) => {
    const twin = await tx.department.findFirst({ where: { OR: [{ code }, { name: { equals: body.name, mode: "insensitive" } }] }, select: { name: true } });
    if (twin) throw new HttpError(409, `There is already a department called ${twin.name}.`, "DEPARTMENT_EXISTS");
    const row = await tx.department.create({ data: { code, name: body.name, description: body.description } });
    await audit(tx, user, { action: "DEPARTMENT_CREATED", entityType: "department", entityId: row.id, detail: { name: row.name } });
    return { id: row.id, name: row.name };
  });
});

api.patch("/departments/:id", { summary: "Set a department's description and monthly budget", body: z.object({ description: text(500).optional(), monthlyBudgetKobo: kobo.nullable().optional() }) }, async ({ user, params, body }) => {
  await opsActor(user, ["departments.manage"]);
  await prisma.department.update({ where: { id: params.id }, data: body });
  await audit(prisma, user, { action: "DEPARTMENT_UPDATED", entityType: "department", entityId: params.id, detail: body });
  return { success: true };
});

api.put("/departments/:id/pages", { summary: "Choose the pages everyone in a department may open", body: z.object({ pages: z.array(z.string()).max(50) }) }, async ({ user, params, body }) => {
  await need(user, "roles.manage");
  if (body.pages.some((p) => !isPage(p) || p === "roles.manage")) throw new HttpError(400, "A department cannot be given that page.");
  const pages = [...new Set(body.pages)];
  return prisma.$transaction(async (tx) => {
    await tx.department.update({ where: { id: params.id }, data: { pages } });
    await audit(tx, user, { action: "DEPARTMENT_PAGES_SET", entityType: "department", entityId: params.id, detail: { pages } });
    return { pages };
  });
});

/** Joining a department that grants pages grants access, so only a super admin may change who is in it. */
async function guardMembership(user: Parameters<typeof need>[0], departmentId: string) {
  await opsActor(user, ["departments.manage"]);
  const dept = await prisma.department.findUnique({ where: { id: departmentId }, select: { pages: true } });
  if (dept?.pages.length) await need(user, "roles.manage");
}

api.get("/departments/:id/members", { summary: "People in a department" }, async ({ user, params }) => {
  const { actor } = await opsActor(user, ["departments.manage", "requests.approve"]);
  if (!actor.isManager && !actor.leadOf.includes(params.id)) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const rows = await prisma.departmentMember.findMany({ where: { departmentId: params.id }, orderBy: { createdAt: "asc" } });
  const ids = rows.map((m) => m.userId);
  const [name, staff] = await Promise.all([namesOf(ids), prisma.fitdeskAssignment.findMany({ where: { userId: { in: ids } }, select: { userId: true, role: true, active: true } })]);
  const of = new Map(staff.map((s) => [s.userId, s]));
  return rows.map((m) => ({ userId: m.userId, name: name(m.userId), isLead: m.isLead, role: of.get(m.userId)?.role ?? null, active: of.get(m.userId)?.active ?? false }));
});

api.put(
  "/departments/:id/members/:userId",
  { summary: "Put someone in a department, as a lead or as staff", body: z.object({ isLead: z.boolean().default(false) }) },
  async ({ user, params, body }) => {
    await guardMembership(user, params.id);
    const staff = await prisma.fitdeskAssignment.findFirst({ where: { userId: params.userId, active: true } });
    if (!staff) throw new HttpError(400, "That person is not active FitDesk staff.");
    return prisma.$transaction(async (tx) => {
      const dept = await tx.department.findUnique({ where: { id: params.id } });
      if (!dept) throw new HttpError(404, "Department not found.");
      const row = await tx.departmentMember.upsert({
        where: { departmentId_userId: { departmentId: dept.id, userId: params.userId } },
        create: { departmentId: dept.id, userId: params.userId, isLead: body.isLead }, update: { isLead: body.isLead },
      });
      await audit(tx, user, { action: "DEPARTMENT_MEMBER_SET", entityType: "department", entityId: dept.id, detail: { userId: params.userId, isLead: body.isLead } });
      await notify(tx, [params.userId], { type: "DEPARTMENT", title: `You are ${body.isLead ? "the lead of" : "in"} ${dept.name}` }, user.id);
      return { userId: row.userId, isLead: row.isLead };
    });
  },
);

api.delete("/departments/:id/members/:userId", { summary: "Take someone out of a department" }, async ({ user, params }) => {
  await guardMembership(user, params.id);
  const { count } = await prisma.departmentMember.deleteMany({ where: { departmentId: params.id, userId: params.userId } });
  if (count) await audit(prisma, user, { action: "DEPARTMENT_MEMBER_REMOVED", entityType: "department", entityId: params.id, detail: { userId: params.userId } });
  return { success: true };
});

/* ---------------- deliverables ---------------- */

api.post(
  "/deliverables",
  { summary: "Give someone a deliverable to track", status: 201, body: z.object({ departmentId: filled(40), title: filled(140), description: text(2000).optional(), assigneeId: filled(60), dueOn: day.optional(), priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"), definitionOfDone: text(1000).optional() }) },
  async ({ user, body }) => {
    const { actor } = await opsActor(user, ["departments.manage", "requests.approve"]);
    if (!actor.isManager && !actor.leadOf.includes(body.departmentId)) throw new HttpError(403, "Only the department's lead can set deliverables.", "FORBIDDEN");
    const inDept = await prisma.departmentMember.findUnique({ where: { departmentId_userId: { departmentId: body.departmentId, userId: body.assigneeId } } });
    if (!inDept) throw new HttpError(400, "The assignee is not in that department.");
    if (!(await activeStaff(prisma, [body.assigneeId])).size) throw new HttpError(400, "That person's account is deactivated.");
    return prisma.$transaction(async (tx) => {
      const { dueOn, ...rest } = body;
      const row = await tx.deliverable.create({ data: { ...rest, dueOn: dueOn ? asDate(dueOn) : null, createdBy: user.id } });
      await audit(tx, user, { action: "DELIVERABLE_CREATED", entityType: "deliverable", entityId: row.id, detail: { departmentId: row.departmentId } });
      await notify(tx, [row.assigneeId], { type: "DELIVERABLE_ASSIGNED", title: `New deliverable: ${row.title}`, body: dueOn ? `Due ${dueOn}` : undefined, link: "/admin/operations?tab=deliverables" }, user.id);
      return { id: row.id };
    });
  },
);

api.get("/deliverables", { summary: "Deliverables: mine, or a department's if you lead it", query: z.object({ scope: z.enum(["mine", "department"]).default("mine"), departmentId: z.string().optional() }) }, async ({ user, query: q }) => {
  const { actor } = await opsActor(user, ["requests.create", "departments.manage"]);
  let where: { assigneeId?: string; departmentId?: string | { in: string[] } } = { assigneeId: user.id };
  if (q.scope === "department") {
    if (q.departmentId) {
      if (!actor.isManager && !actor.leadOf.includes(q.departmentId)) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
      where = { departmentId: q.departmentId };
    } else if (actor.isManager) where = {};
    else if (actor.leadOf.length) where = { departmentId: { in: actor.leadOf } };
    else return [];
  }
  const rows = await prisma.deliverable.findMany({ where, orderBy: [{ status: "asc" }, { dueOn: "asc" }], include: { department: { select: { name: true } } }, take: 300 });
  const name = await namesOf(rows.map((d) => d.assigneeId));
  const today = lagosParts(new Date()).day;
  return rows.map((d) => ({
    id: d.id, title: d.title, description: d.description, department: d.department.name, assignee: name(d.assigneeId), assigneeId: d.assigneeId,
    dueOn: d.dueOn ? asDay(d.dueOn) : null, status: d.status, progress: d.progress, priority: d.priority, definitionOfDone: d.definitionOfDone, overdue: isOverdue({ status: d.status, dueOn: d.dueOn ? asDay(d.dueOn) : null }, today),
  }));
});

api.post(
  "/deliverables/:id/status",
  { summary: "Move a deliverable: start, block or finish it", body: z.object({ status: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]), note: text(500).optional() }) },
  async ({ user, params, body }) => {
    const { actor } = await opsActor(user, ["requests.create", "departments.manage"]);
    return prisma.$transaction(async (tx) => {
      await lock(tx, "deliverable", params.id);
      const d = await tx.deliverable.findUnique({ where: { id: params.id } });
      if (!d) throw new HttpError(404, "Deliverable not found.");
      const mine = d.assigneeId === user.id;
      if (!mine && !actor.isManager && !actor.leadOf.includes(d.departmentId)) throw new HttpError(404, "Deliverable not found.");
      if (!canMoveDeliverable(d.status, body.status)) throw new HttpError(409, "That change is not allowed from the current status.", "BAD_TRANSITION");
      await tx.deliverable.update({ where: { id: d.id }, data: { status: body.status, completedAt: body.status === "DONE" ? new Date() : null, ...(body.status === "DONE" && { progress: 100 }) } });
      await audit(tx, user, { action: `DELIVERABLE_${body.status}`, entityType: "deliverable", entityId: d.id });
      if (["DONE", "BLOCKED"].includes(body.status) && d.createdBy !== user.id) {
        await notify(tx, [d.createdBy], { type: "DELIVERABLE_UPDATED", title: `${body.status === "DONE" ? "Done" : "Blocked"}: ${d.title}`, body: body.note }, user.id);
      }
      return { success: true };
    });
  },
);

api.post("/deliverables/:id/progress", { summary: "Record how far along a deliverable is", body: z.object({ progress: z.number().int().min(0).max(99) }) }, async ({ user, params, body }) => {
  const { actor } = await opsActor(user, ["requests.create", "departments.manage"]);
  const d = await prisma.deliverable.findUnique({ where: { id: params.id } });
  if (!d || (d.assigneeId !== user.id && !actor.isManager && !actor.leadOf.includes(d.departmentId))) throw new HttpError(404, "Deliverable not found.");
  if (d.status === "DONE") throw new HttpError(409, "This deliverable is finished.", "BAD_TRANSITION");
  await prisma.deliverable.update({ where: { id: d.id }, data: { progress: body.progress } });
  return { success: true };
});

export default api.router;
