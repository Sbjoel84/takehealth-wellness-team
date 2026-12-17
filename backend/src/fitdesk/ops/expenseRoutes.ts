import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { audit, lock } from "../../lib/audit.js";
import { apiGroup, day, filled, HttpError, kobo, meta, paging, reference, skipTake, text, SENT } from "../../lib/http.js";
import { readFile, sendFile } from "../../lib/receipts.js";
import { lagosParts } from "../lateness.js";
import { can } from "../permissions.js";
import { accessOf } from "../access.js";
import { asDate, asDay, namesOf, opsActor } from "./common.js";
import { notify, peopleWith } from "./notify.js";
import { canMoveExpense, EXPENSE_CATEGORIES, matchesType, mayReviewExpense } from "./rules.js";

const api = apiGroup("/api/fitdesk", "FitDesk: expenses", "user");
const MAX_RECEIPTS = 3;
const receiptBody = z.object({ fileName: filled(120), mimeType: filled(60), data: filled(8_000_000) });

/** Checks type, size and that the bytes really are that kind of file. */
function checkReceipt(input: z.infer<typeof receiptBody>) {
  const up = readFile(input, "receipt");
  if (!up.file) throw new HttpError(up.status ?? 400, up.error ?? "Check the receipt file.");
  if (!matchesType(up.file.data, up.file.mimeType)) throw new HttpError(400, "That file is not really a " + up.file.mimeType.split("/")[1].toUpperCase() + ". Upload the original image or PDF.");
  return up.file;
}

const shape = async (rows: Prisma.ExpenseClaimGetPayload<{ include: { department: true; receipts: { select: { id: true; fileName: true; mimeType: true; size: true } } } }>[]) => {
  const name = await namesOf(rows.flatMap((r) => [r.claimantId, r.reviewedBy, r.paidBy]));
  return rows.map((r) => ({
    id: r.id, reference: r.reference, title: r.title, category: r.category, amountKobo: r.amountKobo, incurredOn: asDay(r.incurredOn), description: r.description, supplier: r.supplier,
    department: r.department.name, status: r.status, claimant: name(r.claimantId), claimantId: r.claimantId, reviewedBy: name(r.reviewedBy), reviewNote: r.reviewNote,
    paidBy: name(r.paidBy), paidAt: r.paidAt, paymentRef: r.paymentRef, createdAt: r.createdAt, receipts: r.receipts,
  }));
};
const include = { department: true, receipts: { select: { id: true, fileName: true, mimeType: true, size: true } } } as const;

api.post(
  "/expenses",
  {
    summary: "Claim an expense, with one receipt (add more afterwards)", status: 201,
    body: z.object({ departmentId: filled(40), title: filled(140), category: z.enum(EXPENSE_CATEGORIES), amountKobo: kobo.min(1, "Enter an amount"), incurredOn: day, description: text(2000).optional(), supplier: text(120).optional(), receipt: receiptBody.optional() }),
  },
  async ({ user, body }) => {
    await opsActor(user, ["expenses.create"]);
    if (body.incurredOn > lagosParts(new Date()).day) throw new HttpError(400, "An expense cannot be dated in the future.");
    const dept = await prisma.department.findUnique({ where: { id: body.departmentId } });
    if (!dept?.active) throw new HttpError(400, "Choose an active department.");
    const file = body.receipt ? checkReceipt(body.receipt) : null;
    const { receipt: _r, incurredOn, ...rest } = body;
    void _r;
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.expenseClaim.create({
        data: { ...rest, incurredOn: asDate(incurredOn), reference: reference("EXP", 8), claimantId: user.id, ...(file && { receipts: { create: { fileName: file.fileName, mimeType: file.mimeType, size: file.size, data: file.data, uploadedBy: user.id } } }) },
        include,
      });
      await audit(tx, user, { action: "EXPENSE_SUBMITTED", entityType: "expense", entityId: row.id, detail: { amountKobo: row.amountKobo, category: row.category } });
      await notify(tx, await peopleWith(tx, ["finance_reviewer"]), { type: "EXPENSE_SUBMITTED", title: `New expense claim: ${row.title}`, body: row.reference, link: "/admin/operations?tab=expenses" }, user.id);
      return row;
    });
    return (await shape([saved]))[0];
  },
);

api.post("/expenses/:id/receipts", { summary: "Attach another receipt to my claim while it is waiting for review", body: receiptBody, status: 201 }, async ({ user, params, body }) => {
  await opsActor(user, ["expenses.create"]);
  const file = checkReceipt(body);
  return prisma.$transaction(async (tx) => {
    await lock(tx, "expense", params.id);
    const e = await tx.expenseClaim.findUnique({ where: { id: params.id }, include: { receipts: { select: { id: true } } } });
    if (!e || e.claimantId !== user.id) throw new HttpError(404, "Claim not found.");
    if (e.status !== "SUBMITTED") throw new HttpError(409, "Receipts can only be added while the claim is waiting for review.", "LOCKED");
    if (e.receipts.length >= MAX_RECEIPTS) throw new HttpError(400, `A claim can have at most ${MAX_RECEIPTS} receipts.`);
    const r = await tx.expenseReceipt.create({ data: { claimId: e.id, fileName: file.fileName, mimeType: file.mimeType, size: file.size, data: file.data, uploadedBy: user.id }, select: { id: true } });
    return r;
  });
});

api.get(
  "/expenses",
  { summary: "Expense claims: mine, waiting for review, or all", query: z.object({ ...paging, scope: z.enum(["mine", "review", "all"]).default("mine"), status: z.string().optional() }) },
  async ({ user, query: q }) => {
    const { access } = await opsActor(user, ["expenses.create", "expenses.review", "departments.manage"]);
    const reviewer = can(access, "expenses.review") || can(access, "departments.manage");
    let where: Prisma.ExpenseClaimWhereInput;
    if (q.scope === "mine") where = { claimantId: user.id };
    else {
      if (!reviewer) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
      where = q.scope === "review" ? { status: { in: ["SUBMITTED", "APPROVED"] }, claimantId: { not: user.id } } : {};
    }
    if (q.status) where = { ...where, status: q.status };
    const [rows, total] = await Promise.all([
      prisma.expenseClaim.findMany({ where, orderBy: { createdAt: "desc" }, ...skipTake(q), include }),
      prisma.expenseClaim.count({ where }),
    ]);
    return { data: await shape(rows), meta: meta(q, total) };
  },
);

api.get("/expenses/summary", { summary: "Expense totals: everyone's for reviewers, otherwise my own" }, async ({ user }) => {
  const { access } = await opsActor(user, ["expenses.create", "expenses.review", "departments.manage"]);
  const all = can(access, "expenses.review") || can(access, "departments.manage");
  const mineOnly = all ? {} : { claimantId: user.id };
  const total = async (statuses: string[]) =>
    (await prisma.expenseClaim.aggregate({ _sum: { amountKobo: true }, where: { ...mineOnly, status: { in: statuses } } }))._sum.amountKobo ?? 0;
  const [settledKobo, pendingKobo, revenue] = await Promise.all([
    total(["APPROVED", "PAID"]),
    total(["SUBMITTED"]),
    // Takings are part of the executive overview, so only those who may see that get them.
    can(access, "dashboard.view") ? prisma.gymPayment.aggregate({ _sum: { amountKobo: true } }) : null,
  ]);
  return { scope: all ? "all" : "mine", settledKobo, pendingKobo, revenueKobo: revenue ? revenue._sum.amountKobo ?? 0 : null };
});

/** The claimant and finance/management may read a claim. Anyone else gets "not found". */
async function readable(userId: string, user: Parameters<typeof accessOf>[0], claimantId: string) {
  if (claimantId === userId) return true;
  const { access } = await accessOf(user);
  return can(access, "expenses.review") || can(access, "departments.manage");
}

api.get("/expenses/:id/receipts/:receiptId", { summary: "Download a receipt" }, async ({ user, params, res }) => {
  const r = await prisma.expenseReceipt.findFirst({ where: { id: params.receiptId, claimId: params.id }, include: { claim: { select: { claimantId: true } } } });
  if (!r || !(await readable(user.id, user, r.claim.claimantId))) throw new HttpError(404, "Receipt not found.");
  await audit(prisma, user, { action: "EXPENSE_RECEIPT_VIEWED", entityType: "expense", entityId: params.id });
  sendFile(res, { data: r.data, mimeType: r.mimeType, fileName: r.fileName });
  return SENT;
});

api.get("/expenses/:id", { summary: "One expense claim" }, async ({ user, params }) => {
  const e = await prisma.expenseClaim.findUnique({ where: { id: params.id }, include });
  if (!e || !(await readable(user.id, user, e.claimantId))) throw new HttpError(404, "Claim not found.");
  return (await shape([e]))[0];
});

api.post(
  "/expenses/:id/review",
  { summary: "Approve or reject a claim. Never your own", body: z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: text(500).optional() }) },
  async ({ user, params, body }) => {
    const { access } = await opsActor(user, ["expenses.review"]);
    if (body.decision === "REJECTED" && !body.note?.trim()) throw new HttpError(400, "Say why, so the claimant knows what to fix.");
    const saved = await prisma.$transaction(async (tx) => {
      await lock(tx, "expense", params.id);
      const e = await tx.expenseClaim.findUnique({ where: { id: params.id }, include });
      if (!e) throw new HttpError(404, "Claim not found.");
      if (!mayReviewExpense(user.id, e.claimantId, can(access, "expenses.review"))) throw new HttpError(403, "You cannot review your own claim.", "OWN_CLAIM");
      if (!canMoveExpense(e.status, body.decision)) throw new HttpError(409, "This claim has already been decided.", "BAD_TRANSITION");
      if (body.decision === "APPROVED" && e.receipts.length === 0) throw new HttpError(409, "A claim needs a receipt before it can be approved.", "NO_RECEIPT");
      const row = await tx.expenseClaim.update({ where: { id: e.id }, data: { status: body.decision, reviewedBy: user.id, reviewedAt: new Date(), reviewNote: body.note?.trim() || null }, include });
      await audit(tx, user, { action: `EXPENSE_${body.decision}`, entityType: "expense", entityId: e.id, detail: { amountKobo: e.amountKobo } });
      await notify(tx, [e.claimantId], { type: "EXPENSE_DECIDED", title: `Your expense claim was ${body.decision.toLowerCase()}: ${e.title}`, body: body.note?.trim(), link: "/admin/operations?tab=expenses" }, user.id);
      return row;
    });
    return (await shape([saved]))[0];
  },
);

api.post(
  "/expenses/:id/pay",
  { summary: "Record that an approved claim was paid out. Never your own", body: z.object({ paymentRef: text(80).optional() }) },
  async ({ user, params, body }) => {
    const { access } = await opsActor(user, ["expenses.review"]);
    const saved = await prisma.$transaction(async (tx) => {
      await lock(tx, "expense", params.id);
      const e = await tx.expenseClaim.findUnique({ where: { id: params.id }, include });
      if (!e) throw new HttpError(404, "Claim not found.");
      if (!mayReviewExpense(user.id, e.claimantId, can(access, "expenses.review"))) throw new HttpError(403, "You cannot pay out your own claim.", "OWN_CLAIM");
      // Pressing twice must not pay twice: the second request finds it already paid.
      if (!canMoveExpense(e.status, "PAID")) throw new HttpError(409, e.status === "PAID" ? "This claim has already been paid." : "Only an approved claim can be paid.", e.status === "PAID" ? "ALREADY_PAID" : "BAD_TRANSITION");
      const row = await tx.expenseClaim.update({ where: { id: e.id }, data: { status: "PAID", paidBy: user.id, paidAt: new Date(), paymentRef: body.paymentRef?.trim() || null }, include });
      await audit(tx, user, { action: "EXPENSE_PAID", entityType: "expense", entityId: e.id, detail: { amountKobo: e.amountKobo, paymentRef: body.paymentRef ?? null } });
      await notify(tx, [e.claimantId], { type: "EXPENSE_PAID", title: `Your expense claim was paid: ${e.title}`, link: "/admin/operations?tab=expenses" }, user.id);
      return row;
    });
    return (await shape([saved]))[0];
  },
);

api.post("/expenses/:id/cancel", { summary: "Withdraw my claim while it is waiting for review" }, async ({ user, params }) => {
  await opsActor(user, ["expenses.create"]);
  return prisma.$transaction(async (tx) => {
    await lock(tx, "expense", params.id);
    const e = await tx.expenseClaim.findUnique({ where: { id: params.id } });
    if (!e || e.claimantId !== user.id) throw new HttpError(404, "Claim not found.");
    if (!canMoveExpense(e.status, "CANCELLED")) throw new HttpError(409, "This claim can no longer be withdrawn.", "BAD_TRANSITION");
    await tx.expenseClaim.update({ where: { id: e.id }, data: { status: "CANCELLED" } });
    await audit(tx, user, { action: "EXPENSE_CANCELLED", entityType: "expense", entityId: e.id });
    return { success: true };
  });
});

export default api.router;
