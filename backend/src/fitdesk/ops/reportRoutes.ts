import { z } from "zod";
import { prisma } from "../../db.js";
import { apiGroup, day } from "../../lib/http.js";
import { lagosParts } from "../lateness.js";
import { addDay, weekdayOf } from "../schedule.js";
import { asDay, opsActor } from "./common.js";
import { isOverdue } from "./rules.js";

const api = apiGroup("/api/fitdesk", "FitDesk: reports", "user");
const startOf = (d: string) => new Date(`${d}T00:00:00+01:00`);

/** The window a report covers, as Lagos calendar days (both ends included). */
export function windowFor(period: "daily" | "weekly" | "monthly", date: string) {
  if (period === "daily") return { from: date, to: date };
  if (period === "weekly") {
    const from = addDay(date, -(weekdayOf(date) - 1));
    return { from, to: addDay(from, 6) };
  }
  const from = `${date.slice(0, 7)}-01`;
  const next = Number(date.slice(5, 7)) === 12 ? `${Number(date.slice(0, 4)) + 1}-01-01` : `${date.slice(0, 4)}-${String(Number(date.slice(5, 7)) + 1).padStart(2, "0")}-01`;
  return { from, to: addDay(next, -1) };
}

/** Per department, counted from the records for a window. */
export async function departmentFigures(from: string, to: string) {
  const start = startOf(from), end = startOf(addDay(to, 1));
  const today = lagosParts(new Date()).day;
  const [depts, requests, deliverables, expenses] = await Promise.all([
    prisma.department.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    prisma.opsRequest.findMany({ where: { OR: [{ createdAt: { gte: start, lt: end } }, { decidedAt: { gte: start, lt: end } }, { status: { in: ["SUBMITTED", "NEEDS_INFO", "APPROVED", "IN_PROGRESS"] } }] }, select: { departmentId: true, status: true, createdAt: true, decidedAt: true, updatedAt: true } }),
    prisma.deliverable.findMany({ select: { departmentId: true, status: true, dueOn: true, completedAt: true } }),
    prisma.expenseClaim.findMany({ where: { OR: [{ createdAt: { gte: start, lt: end } }, { reviewedAt: { gte: start, lt: end } }, { paidAt: { gte: start, lt: end } }] }, select: { departmentId: true, amountKobo: true, status: true, createdAt: true, reviewedAt: true, paidAt: true } }),
  ]);
  const within = (d: Date | null) => !!d && d >= start && d < end;
  return depts.map((d) => {
    const rq = requests.filter((r) => r.departmentId === d.id);
    const decided = rq.filter((r) => within(r.decidedAt));
    const hours = decided.filter((r) => r.decidedAt).map((r) => (r.decidedAt!.getTime() - r.createdAt.getTime()) / 3_600_000);
    const dl = deliverables.filter((x) => x.departmentId === d.id);
    const ex = expenses.filter((x) => x.departmentId === d.id);
    return {
      departmentId: d.id, department: d.name,
      requests: {
        submitted: rq.filter((r) => within(r.createdAt)).length,
        approved: decided.filter((r) => r.status !== "REJECTED" && r.status !== "CANCELLED").length,
        rejected: decided.filter((r) => r.status === "REJECTED").length,
        completed: rq.filter((r) => r.status === "COMPLETED" && within(r.updatedAt)).length,
        openNow: rq.filter((r) => ["SUBMITTED", "NEEDS_INFO", "APPROVED", "IN_PROGRESS"].includes(r.status)).length,
        averageDecisionHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
      },
      deliverables: {
        completed: dl.filter((x) => within(x.completedAt)).length,
        openNow: dl.filter((x) => x.status !== "DONE").length,
        overdueNow: dl.filter((x) => isOverdue({ status: x.status, dueOn: x.dueOn ? asDay(x.dueOn) : null }, today)).length,
      },
      expenses: {
        claimedCount: ex.filter((x) => within(x.createdAt)).length,
        claimedKobo: ex.filter((x) => within(x.createdAt)).reduce((t, x) => t + x.amountKobo, 0),
        approvedKobo: ex.filter((x) => within(x.reviewedAt) && ["APPROVED", "PAID"].includes(x.status)).reduce((t, x) => t + x.amountKobo, 0),
        paidKobo: ex.filter((x) => within(x.paidAt) && x.status === "PAID").reduce((t, x) => t + x.amountKobo, 0),
      },
    };
  });
}

export async function stockFigures(from: string, to: string) {
  const start = startOf(from), end = startOf(addDay(to, 1));
  const [moves, low] = await Promise.all([
    prisma.inventoryMovement.groupBy({ by: ["type"], where: { createdAt: { gte: start, lt: end } }, _count: true, _sum: { quantity: true } }),
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM "inventory_item" WHERE active AND "reorderLevel" > 0 AND "onHand" <= "reorderLevel"`,
  ]);
  return { lowStockItemsNow: low[0]?.n ?? 0, movements: moves.map((m) => ({ type: m.type, count: m._count, netQuantity: m._sum.quantity ?? 0 })) };
}

api.get(
  "/ops/reports",
  { summary: "Daily, weekly or monthly operations report with department performance", query: z.object({ period: z.enum(["daily", "weekly", "monthly"]).default("daily"), date: day.optional() }) },
  async ({ user, query: q }) => {
    await opsActor(user, ["reports.view", "departments.manage"]);
    const date = q.date ?? lagosParts(new Date()).day;
    const { from, to } = windowFor(q.period, date);
    const [departments, stock] = await Promise.all([departmentFigures(from, to), stockFigures(from, to)]);
    const sum = (f: (d: (typeof departments)[number]) => number) => departments.reduce((t, d) => t + f(d), 0);
    return {
      period: q.period, from, to, departments, stock,
      totals: {
        requestsSubmitted: sum((d) => d.requests.submitted), requestsOpenNow: sum((d) => d.requests.openNow),
        expensesClaimedKobo: sum((d) => d.expenses.claimedKobo), expensesPaidKobo: sum((d) => d.expenses.paidKobo),
        deliverablesCompleted: sum((d) => d.deliverables.completed), deliverablesOverdue: sum((d) => d.deliverables.overdueNow),
      },
    };
  },
);

export default api.router;
