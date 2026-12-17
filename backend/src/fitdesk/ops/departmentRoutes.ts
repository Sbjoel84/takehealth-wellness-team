import { z } from "zod";
import { prisma } from "../../db.js";
import { audit, lock } from "../../lib/audit.js";
import { apiGroup, day, filled, HttpError, text } from "../../lib/http.js";
import { lagosParts } from "../lateness.js";
import { asDate, asDay, namesOf, opsActor } from "./common.js";
import { notify } from "./notify.js";
import { canMoveDeliverable, isOverdue } from "./rules.js";
import { DEPARTMENTS } from "./rules.js";

const api = apiGroup("/api/fitdesk", "FitDesk: departments", "user");

/** The eight departments exist from the start. Safe to run at every start. */
export async function ensureDepartments() {
  for (const [code, name] of DEPARTMENTS) {
    await prisma.department.upsert({ where: { code }, create: { code, name }, update: {} });
  }
}

api.get("/departments", { summary: "Departments with their leads and headcount" }, async ({ user }) => {
  await opsActor(user, ["requests.create", "departments.manage"]);
  const rows = await prisma.department.findMany({ orderBy: { name: "asc" }, include: { members: true } });
  const name = await namesOf(rows.flatMap((d) => d.members.filter((m) => m.isLead).map((m) => m.userId)));
  return rows.map((d) => ({
    id: d.id, code: d.code, name: d.name, active: d.active, headcount: d.members.length,
    leads: d.members.filter((m) => m.isLead).map((m) => ({ userId: m.userId, name: name(m.userId) })),
  }));
});

api.get("/departments/:id/members", { summary: "People in a department" }, async ({ user, params }) => {
  const { actor } = await opsActor(user, ["departments.manage", "requests.approve"]);
  if (!actor.isManager && !actor.leadOf.includes(params.id)) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const rows = await prisma.departmentMember.findMany({ where: { departmentId: params.id }, orderBy: { createdAt: "asc" } });
  const name = await namesOf(rows.map((m) => m.userId));
  return rows.map((m) => ({ userId: m.userId, name: name(m.userId), isLead: m.isLead }));
});

api.put(
  "/departments/:id/members/:userId",
  { summary: "Put someone in a department, as a lead or as staff", body: z.object({ isLead: z.boolean().default(false) }) },
  async ({ user, params, body }) => {
    await opsActor(user, ["departments.manage"]);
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
  await opsActor(user, ["departments.manage"]);
  const { count } = await prisma.departmentMember.deleteMany({ where: { departmentId: params.id, userId: params.userId } });
  if (count) await audit(prisma, user, { action: "DEPARTMENT_MEMBER_REMOVED", entityType: "department", entityId: params.id, detail: { userId: params.userId } });
  return { success: true };
});

/* ---------------- deliverables ---------------- */

api.post(
  "/deliverables",
  { summary: "Give someone a deliverable to track", status: 201, body: z.object({ departmentId: filled(40), title: filled(140), description: text(2000).optional(), assigneeId: filled(60), dueOn: day.optional() }) },
  async ({ user, body }) => {
    const { actor } = await opsActor(user, ["departments.manage", "requests.approve"]);
    if (!actor.isManager && !actor.leadOf.includes(body.departmentId)) throw new HttpError(403, "Only the department's lead can set deliverables.", "FORBIDDEN");
    const inDept = await prisma.departmentMember.findUnique({ where: { departmentId_userId: { departmentId: body.departmentId, userId: body.assigneeId } } });
    if (!inDept) throw new HttpError(400, "The assignee is not in that department.");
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
    dueOn: d.dueOn ? asDay(d.dueOn) : null, status: d.status, overdue: isOverdue({ status: d.status, dueOn: d.dueOn ? asDay(d.dueOn) : null }, today),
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
      await tx.deliverable.update({ where: { id: d.id }, data: { status: body.status, completedAt: body.status === "DONE" ? new Date() : null } });
      await audit(tx, user, { action: `DELIVERABLE_${body.status}`, entityType: "deliverable", entityId: d.id });
      if (["DONE", "BLOCKED"].includes(body.status) && d.createdBy !== user.id) {
        await notify(tx, [d.createdBy], { type: "DELIVERABLE_UPDATED", title: `${body.status === "DONE" ? "Done" : "Blocked"}: ${d.title}`, body: body.note }, user.id);
      }
      return { success: true };
    });
  },
);

export default api.router;
