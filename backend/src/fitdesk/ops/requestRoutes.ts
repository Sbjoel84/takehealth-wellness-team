import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { audit, lock } from "../../lib/audit.js";
import { apiGroup, day, filled, kobo, HttpError, meta, paging, reference, skipTake, text } from "../../lib/http.js";
import { asDate, has, namesOf, opsActor } from "./common.js";
import { leadsOf, notify, peopleWith } from "./notify.js";
import { canMove, laneOf, mayDecide, mayMove, nextSteps, REQUEST_TYPES, type Actor } from "./rules.js";

const api = apiGroup("/api/fitdesk", "FitDesk: requests", "user");

/** Everyone who should hear about a new request. */
async function approversFor(db: Prisma.TransactionClient | typeof prisma, req: { type: string; departmentId: string }) {
  const lane = laneOf(req.type);
  return lane === "dept_lead" ? [...(await leadsOf(db, req.departmentId)), ...(await peopleWith(db, []))] : peopleWith(db, [lane]);
}

/** A database filter for "requests this person is allowed to decide". */
const inboxWhere = (a: Actor): Prisma.OpsRequestWhereInput | null => {
  const base: Prisma.OpsRequestWhereInput = { requesterId: { not: a.userId }, status: "SUBMITTED" };
  if (a.isManager) return base;
  if (!a.canApprove) return null;
  if (a.role === "procurement_reviewer") return { ...base, type: "PURCHASE" };
  if (a.role === "facilities_reviewer") return { ...base, type: "FACILITY" };
  if (a.role === "dept_lead") return { ...base, type: { notIn: ["PURCHASE", "FACILITY"] }, departmentId: { in: a.leadOf } };
  return null;
};

const shape = async (rows: Prisma.OpsRequestGetPayload<{ include: { department: true } }>[]) => {
  const name = await namesOf(rows.flatMap((r) => [r.requesterId, r.assigneeId]));
  return rows.map((r) => ({
    id: r.id, reference: r.reference, department: r.department.name, departmentId: r.departmentId, type: r.type, title: r.title, description: r.description,
    priority: r.priority, status: r.status, neededBy: r.neededBy, quantity: r.quantity, specification: r.specification, estimatedCostKobo: r.estimatedCostKobo, sharedService: r.sharedService, requester: name(r.requesterId), assignee: name(r.assigneeId), createdAt: r.createdAt, decidedAt: r.decidedAt,
  }));
};

api.post(
  "/requests",
  {
    summary: "Raise a request: a service ticket, purchase, facilities or HR request", status: 201,
    body: z.object({ departmentId: filled(40), type: z.enum(REQUEST_TYPES), title: filled(140), description: text(3000).optional(), priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
      neededBy: day.optional(), quantity: z.number().int().min(1).max(1_000_000).optional(), specification: text(3000).optional(), estimatedCostKobo: kobo.optional(),
      sharedService: z.enum(["PROCUREMENT", "FACILITIES", "FINANCE", "ADMIN_HR"]).optional(),
    }),
  },
  async ({ user, body }) => {
    await opsActor(user, ["requests.create"]);
    const dept = await prisma.department.findUnique({ where: { id: body.departmentId } });
    if (!dept?.active) throw new HttpError(400, "Choose an active department.");
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.opsRequest.create({
        data: { ...body, neededBy: body.neededBy ? asDate(body.neededBy) : null, reference: reference("REQ", 8), requesterId: user.id, events: { create: { toStatus: "SUBMITTED", actorId: user.id, actorName: user.name } } },
        include: { department: true },
      });
      await audit(tx, user, { action: "REQUEST_SUBMITTED", entityType: "ops_request", entityId: row.id, detail: { type: row.type, department: dept.code } });
      await notify(tx, await approversFor(tx, row), { type: "REQUEST_SUBMITTED", title: `New ${row.type.toLowerCase()} request: ${row.title}`, body: `${dept.name}, ${row.priority.toLowerCase()} priority`, link: "/admin/operations?tab=requests" }, user.id);
      return row;
    });
    return (await shape([saved]))[0];
  },
);

api.get(
  "/requests",
  { summary: "Requests: mine, waiting for my decision, or all", query: z.object({ ...paging, scope: z.enum(["mine", "inbox", "all"]).default("mine"), status: z.string().optional(), search: text(100).optional() }) },
  async ({ user, query: q }) => {
    const { actor } = await opsActor(user, ["requests.create", "requests.approve", "departments.manage"]);
    let where: Prisma.OpsRequestWhereInput;
    if (q.scope === "mine") where = { requesterId: user.id };
    else if (q.scope === "inbox") {
      const inbox = inboxWhere(actor);
      if (!inbox) return { data: [], meta: meta(q, 0) };
      where = inbox;
    } else {
      if (!actor.isManager) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
      where = {};
    }
    if (q.status && q.scope !== "inbox") where = { ...where, status: q.status };
    if (q.search) where = { ...where, OR: [{ title: has(q.search) }, { reference: has(q.search) }] };
    const [rows, total] = await Promise.all([
      prisma.opsRequest.findMany({ where, orderBy: { createdAt: "desc" }, ...skipTake(q), include: { department: true } }),
      prisma.opsRequest.count({ where }),
    ]);
    return { data: await shape(rows), meta: meta(q, total) };
  },
);

api.get("/requests/:id", { summary: "One request with its history" }, async ({ user, params }) => {
  const { actor } = await opsActor(user, ["requests.create", "requests.approve", "departments.manage"]);
  const r = await prisma.opsRequest.findUnique({ where: { id: params.id }, include: { department: true, events: { orderBy: { createdAt: "asc" } } } });
  const seen = r && (r.requesterId === user.id || r.assigneeId === user.id || mayDecide({ ...actor }, { ...r, requesterId: "" }));
  if (!r || !seen) throw new HttpError(404, "Request not found."); // not yours looks the same as not there
  const [shaped] = await shape([r]);
  const canDecide = mayDecide(actor, r);
  const steps = nextSteps(r.status).filter((to) => mayMove(to, { isRequester: r.requesterId === user.id, mayDecide: canDecide, isAssignee: r.assigneeId === user.id }));
  return { ...shaped, nextSteps: steps, events: r.events.map((e) => ({ id: e.id, from: e.fromStatus, to: e.toStatus, by: e.actorName, note: e.note, at: e.createdAt })) };
});

api.post(
  "/requests/:id/transition",
  {
    summary: "Move a request along: approve, reject, ask for information, start, complete or cancel",
    body: z.object({ to: z.enum(["SUBMITTED", "NEEDS_INFO", "APPROVED", "REJECTED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]), note: text(1000).optional(), assigneeId: z.string().optional() }),
  },
  async ({ user, params, body }) => {
    const { actor } = await opsActor(user, ["requests.create", "requests.approve", "departments.manage"]);
    const saved = await prisma.$transaction(async (tx) => {
      await lock(tx, "ops_request", params.id);
      const r = await tx.opsRequest.findUnique({ where: { id: params.id }, include: { department: true } });
      if (!r) throw new HttpError(404, "Request not found.");
      const who = { isRequester: r.requesterId === user.id, mayDecide: mayDecide(actor, r), isAssignee: r.assigneeId === user.id };
      if (!who.isRequester && !who.mayDecide && !who.isAssignee) throw new HttpError(404, "Request not found.");
      if (!canMove(r.status, body.to)) throw new HttpError(409, `A request that is ${r.status.toLowerCase().replace("_", " ")} cannot be moved to ${body.to.toLowerCase().replace("_", " ")}.`, "BAD_TRANSITION");
      if (!mayMove(body.to, who)) throw new HttpError(403, r.requesterId === user.id && ["APPROVED", "REJECTED"].includes(body.to) ? "You cannot decide your own request." : "You cannot make this change.", "FORBIDDEN");
      if (["REJECTED", "NEEDS_INFO"].includes(body.to) && !body.note?.trim()) throw new HttpError(400, "Say why, so the requester knows what to do next.");
      if (body.assigneeId) {
        const ok = await tx.fitdeskAssignment.findFirst({ where: { userId: body.assigneeId, active: true } });
        if (!ok) throw new HttpError(400, "The assignee is not an active staff member.");
      }
      const decided = ["APPROVED", "REJECTED"].includes(body.to);
      const updated = await tx.opsRequest.update({
        where: { id: r.id },
        data: { status: body.to, ...(decided && { decidedBy: user.id, decidedAt: new Date() }), ...(body.assigneeId && { assigneeId: body.assigneeId }) },
        include: { department: true },
      });
      await tx.requestEvent.create({ data: { requestId: r.id, fromStatus: r.status, toStatus: body.to, actorId: user.id, actorName: user.name, note: body.note?.trim() || null } });
      await audit(tx, user, { action: `REQUEST_${body.to}`, entityType: "ops_request", entityId: r.id, detail: { from: r.status } });
      const label = body.to.toLowerCase().replace("_", " ");
      if (body.to === "SUBMITTED") await notify(tx, await approversFor(tx, r), { type: "REQUEST_RESUBMITTED", title: `Request answered: ${r.title}`, link: "/admin/operations?tab=requests" }, user.id);
      else {
        await notify(tx, [r.requesterId], { type: "REQUEST_UPDATED", title: `Your request was ${label}: ${r.title}`, body: body.note?.trim(), link: "/admin/operations?tab=requests" }, user.id);
        if (body.assigneeId) await notify(tx, [body.assigneeId], { type: "REQUEST_ASSIGNED", title: `Assigned to you: ${r.title}`, link: "/admin/operations?tab=requests" }, user.id);
      }
      return updated;
    });
    return (await shape([saved]))[0];
  },
);

api.post("/requests/:id/comments", { summary: "Add a note to a request's history", body: z.object({ note: filled(1000) }), status: 201 }, async ({ user, params, body }) => {
  const { actor } = await opsActor(user, ["requests.create", "requests.approve", "departments.manage"]);
  const r = await prisma.opsRequest.findUnique({ where: { id: params.id } });
  if (!r || (r.requesterId !== user.id && r.assigneeId !== user.id && !mayDecide(actor, { ...r, requesterId: "" }))) throw new HttpError(404, "Request not found.");
  await prisma.requestEvent.create({ data: { requestId: r.id, fromStatus: r.status, toStatus: r.status, actorId: user.id, actorName: user.name, note: body.note } });
  await notify(prisma, [r.requesterId, ...(r.assigneeId ? [r.assigneeId] : [])], { type: "REQUEST_COMMENT", title: `New note on: ${r.title}`, link: "/admin/operations?tab=requests" }, user.id);
  return { success: true };
});

export default api.router;
