import { z } from "zod";
import { prisma } from "../db.js";
import { audit, lock } from "../lib/audit.js";
import { apiGroup, filled, HttpError, SENT, text } from "../lib/http.js";
import { readFile, sendFile } from "../lib/receipts.js";
import { accessOf, need } from "./access.js";
import { namesOf } from "./ops/common.js";
import { notify, peopleWith } from "./ops/notify.js";
import { matchesType } from "./ops/rules.js";
import { can } from "./permissions.js";

const api = apiGroup("/api/fitdesk", "FitDesk: announcements and reports", "user");

/* ---------------- official announcements ---------------- */

api.get("/announcements", { summary: "Official announcements meant for me" }, async ({ user }) => {
  const { access } = await accessOf(user);
  if (!access.role) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const audience = access.role === "member" ? ["ALL", "MEMBERS"] : can(access, "announcements.publish") ? ["ALL", "MEMBERS", "STAFF"] : ["ALL", "STAFF"];
  const rows = await prisma.announcement.findMany({ where: { audience: { in: audience } }, orderBy: { createdAt: "desc" }, take: 30 });
  return rows.map((a) => ({ id: a.id, title: a.title, message: a.message, priority: a.priority, audience: a.audience, by: a.createdByName, at: a.createdAt }));
});

api.post(
  "/announcements",
  {
    summary: "Publish an official announcement to staff, members or both", status: 201,
    body: z.object({ title: filled(160), message: filled(4000), priority: z.enum(["STANDARD", "ADVISORY", "GOOD_NEWS", "URGENT"]).default("STANDARD"), audience: z.enum(["ALL", "STAFF", "MEMBERS"]).default("ALL") }),
  },
  async ({ user, body }) => {
    await need(user, "announcements.publish");
    return prisma.$transaction(async (tx) => {
      const row = await tx.announcement.create({ data: { ...body, createdBy: user.id, createdByName: user.name } });
      await audit(tx, user, { action: "ANNOUNCEMENT_PUBLISHED", entityType: "announcement", entityId: row.id, detail: { audience: row.audience, priority: row.priority } });
      if (row.audience !== "MEMBERS") {
        const staff = await tx.fitdeskAssignment.findMany({ where: { active: true }, select: { userId: true } });
        await notify(tx, staff.map((s) => s.userId), { type: "ANNOUNCEMENT", title: row.title, body: row.message.slice(0, 200), link: "/admin/announcements" }, user.id);
      }
      return { id: row.id };
    });
  },
);

api.delete("/announcements/:id", { summary: "Withdraw an announcement" }, async ({ user, params }) => {
  await need(user, "announcements.publish");
  await prisma.announcement.deleteMany({ where: { id: params.id } });
  await audit(prisma, user, { action: "ANNOUNCEMENT_WITHDRAWN", entityType: "announcement", entityId: params.id });
  return { success: true };
});

/* ---------------- organisation profile ---------------- */

const ORG_KEY = "fitdeskOrganisation";
const orgBody = z.object({ headquarters: text(300).default(""), operatingHours: text(300).default(""), healthDataPolicy: text(4000).default("") });

api.get("/organisation", { summary: "Organisation profile and health-data boundary policy" }, async () => {
  const row = await prisma.platformSetting.findUnique({ where: { key: ORG_KEY } });
  return orgBody.parse(row?.value ?? {});
});

api.put("/organisation", { summary: "Edit the organisation profile", body: orgBody }, async ({ user, body }) => {
  await need(user, "roles.manage");
  await prisma.platformSetting.upsert({ where: { key: ORG_KEY }, create: { key: ORG_KEY, value: body, updatedBy: user.id }, update: { value: body, updatedBy: user.id } });
  await audit(prisma, user, { action: "ORGANISATION_UPDATED", entityType: "platform_setting", entityId: ORG_KEY });
  return body;
});

/* ---------------- department reports sent for review ---------------- */

const fileBody = z.object({ fileName: filled(120), mimeType: filled(60), data: filled(8_000_000) });

api.post(
  "/department-reports",
  {
    summary: "Send a daily, weekly or monthly report for review, with an optional PDF or image", status: 201,
    body: z.object({ departmentId: filled(40), type: z.enum(["DAILY", "WEEKLY", "MONTHLY"]), periodLabel: filled(60), highlights: filled(4000), challenges: text(4000).optional(), summary: text(2000).optional(), attachment: fileBody.optional() }),
  },
  async ({ user, body }) => {
    await need(user, "reports.submit");
    const { attachment, ...rest } = body;
    let file: { fileName: string; mimeType: string; data: Buffer } | null = null;
    if (attachment) {
      const up = readFile(attachment, "document");
      if (!up.file) throw new HttpError(up.status ?? 400, up.error ?? "Check the file.");
      if (!matchesType(up.file.data, up.file.mimeType)) throw new HttpError(400, "That file does not match its type. Upload the original PDF or image.");
      file = up.file;
    }
    if (!(await prisma.department.findUnique({ where: { id: body.departmentId } }))?.active) throw new HttpError(400, "Choose an active department.");
    return prisma.$transaction(async (tx) => {
      const row = await tx.deptReport.create({ data: { ...rest, submittedBy: user.id, ...(file && { fileName: file.fileName, fileMimeType: file.mimeType, fileData: file.data }) } });
      await audit(tx, user, { action: "DEPT_REPORT_SUBMITTED", entityType: "department_report", entityId: row.id });
      await notify(tx, await peopleWith(tx, ["org_admin"]), { type: "REPORT_SUBMITTED", title: `${rest.type.toLowerCase()} report: ${rest.periodLabel}`, body: user.name, link: "/admin/approvals?tab=reports" }, user.id);
      return { id: row.id };
    });
  },
);

api.get("/department-reports", { summary: "Department reports: mine, or all for reviewers", query: z.object({ scope: z.enum(["mine", "review"]).default("mine") }) }, async ({ user, query: q }) => {
  const { access } = await accessOf(user);
  if (q.scope === "review") await need(user, "reports.view");
  else if (!can(access, "reports.submit")) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  const rows = await prisma.deptReport.findMany({
    where: q.scope === "mine" ? { submittedBy: user.id } : {},
    orderBy: { createdAt: "desc" }, take: 100,
    select: { id: true, departmentId: true, type: true, periodLabel: true, highlights: true, challenges: true, summary: true, status: true, submittedBy: true, reviewedBy: true, feedback: true, fileName: true, createdAt: true },
  });
  const [name, depts] = await Promise.all([namesOf(rows.flatMap((r) => [r.submittedBy, r.reviewedBy])), prisma.department.findMany({ select: { id: true, name: true } })]);
  const dept = new Map(depts.map((d) => [d.id, d.name]));
  return rows.map((r) => ({ ...r, department: dept.get(r.departmentId) ?? "", submitter: name(r.submittedBy), reviewer: name(r.reviewedBy), mine: r.submittedBy === user.id }));
});

api.get("/department-reports/:id/file", { summary: "Download a report's attachment" }, async ({ user, params, res }) => {
  const { access } = await accessOf(user);
  const r = await prisma.deptReport.findUnique({ where: { id: params.id } });
  if (!r?.fileData || (r.submittedBy !== user.id && !can(access, "reports.view"))) throw new HttpError(404, "File not found.");
  sendFile(res, { data: r.fileData, mimeType: r.fileMimeType!, fileName: r.fileName! });
  return SENT;
});

api.post("/department-reports/:id/review", { summary: "Approve a report or return it with feedback", body: z.object({ status: z.enum(["APPROVED", "RETURNED"]), feedback: text(2000).optional() }) }, async ({ user, params, body }) => {
  await need(user, "reports.view");
  if (body.status === "RETURNED" && !body.feedback) throw new HttpError(400, "Say what needs to change.");
  return prisma.$transaction(async (tx) => {
    await lock(tx, "department_report", params.id);
    const r = await tx.deptReport.findUnique({ where: { id: params.id }, select: { id: true, status: true, submittedBy: true, periodLabel: true } });
    if (!r) throw new HttpError(404, "Report not found.");
    if (r.submittedBy === user.id) throw new HttpError(403, "You cannot review your own report.", "FORBIDDEN");
    if (r.status !== "SUBMITTED") throw new HttpError(409, "This report was already reviewed.", "BAD_TRANSITION");
    await tx.deptReport.update({ where: { id: r.id }, data: { status: body.status, feedback: body.feedback, reviewedBy: user.id, reviewedAt: new Date() } });
    await audit(tx, user, { action: `DEPT_REPORT_${body.status}`, entityType: "department_report", entityId: r.id });
    await notify(tx, [r.submittedBy], { type: "REPORT_REVIEWED", title: `Report ${body.status.toLowerCase()}: ${r.periodLabel}`, body: body.feedback, link: "/admin/operations?tab=reports" }, user.id);
    return { success: true };
  });
});

export default api.router;
