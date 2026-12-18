import { prisma } from "../db.js";
import { apiGroup } from "../lib/http.js";
import { need } from "./access.js";
import { lagosDayRange, lagosParts } from "./lateness.js";
import { addDays, remainingDays } from "./membership.js";
import { departmentFigures, stockFigures } from "./ops/reportRoutes.js";
import { AWAITING_DECISION, OPEN_STATUSES } from "./ops/rules.js";
import { addDay } from "./schedule.js";

const api = apiGroup("/api/fitdesk", "FitDesk: dashboard", "user");

const startOf = (stamp: string) => new Date(`${stamp}T00:00:00+01:00`); // Lagos has no daylight saving
const FITDESK_ACTIONS = [
  "MEMBERSHIP_STARTED", "MEMBERSHIP_RENEWED", "MEMBERSHIP_FROZEN", "MEMBERSHIP_REACTIVATED", "GYM_PAYMENT_RECORDED",
  "GYM_PLAN_CREATED", "GYM_PLAN_CHANGED", "FITDESK_ACCESS_CHANGED", "MEMBER_PIN_ISSUED", "MEMBER_NUMBER_ISSUED", "STAFF_LATE",
];
/** A staff member with no clock-in this long after their shift began is shown as absent. */
const ABSENT_AFTER_MINUTES = 30;

/**
 * Every figure is counted from the database when asked. There is nothing cached or estimated.
 * Amounts are payments actually received, in kobo.
 */
api.get("/dashboard", { summary: "Gym overview: members, attendance, revenue, renewals and staff alerts" }, async ({ user }) => {
  await need(user, "dashboard.view");
  const now = new Date();
  const { day, minutes } = lagosParts(now);
  const { start: dayStart, end: dayEnd } = lagosDayRange(day);
  const monthStart = startOf(`${day.slice(0, 7)}-01`);
  const yearStart = startOf(`${day.slice(0, 4)}-01-01`);
  // The first day of the month eleven months back, so the chart shows twelve months including this one.
  const back = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 - 11;
  const twelveAgo = startOf(`${Math.floor(back / 12)}-${String((back % 12) + 1).padStart(2, "0")}-01`);
  const soon = addDays(now, 7);

  const sum = async (from: Date) =>
    (await prisma.gymPayment.aggregate({ _sum: { amountKobo: true }, where: { createdAt: { gte: from } } }))._sum.amountKobo ?? 0;

  const [active, expired, frozen, pending, inNow, staffIn, todayVisits, today, month, year, byMonth, plans, expiring7, expiringRows, expiring30, lateRows, staff, staffToday, audits] =
    await Promise.all([
      prisma.membership.count({ where: { status: "ACTIVE", expiresAt: { gt: now } } }),
      prisma.membership.count({ where: { status: "ACTIVE", expiresAt: { lte: now } } }),
      prisma.membership.count({ where: { status: "FROZEN" } }),
      prisma.membership.count({ where: { status: "PENDING" } }),
      prisma.attendance.count({ where: { kind: "MEMBER", checkOutAt: null, autoClosed: false, checkInAt: { gt: addDays(now, -0.67) } } }),
      prisma.attendance.count({ where: { kind: "STAFF", checkOutAt: null, autoClosed: false, checkInAt: { gt: addDays(now, -0.67) } } }),
      prisma.attendance.findMany({ where: { kind: "MEMBER", checkInAt: { gte: dayStart, lt: dayEnd } }, distinct: ["patientId"], select: { patientId: true } }),
      sum(dayStart),
      sum(monthStart),
      sum(yearStart),
      prisma.$queryRaw<{ month: string; total: bigint }[]>`
        SELECT to_char(date_trunc('month', "createdAt" AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM') AS month, SUM("amountKobo")::bigint AS total
        FROM "gym_payment" WHERE "createdAt" >= ${twelveAgo} GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw<{ name: string; members: number }[]>`
        SELECT c."planName" AS name, COUNT(*)::int AS members
        FROM "membership" m
        JOIN LATERAL (SELECT "planName" FROM "membership_cycle" WHERE "membershipId" = m.id AND status = 'PAID' ORDER BY "startsAt" DESC LIMIT 1) c ON true
        WHERE m.status = 'ACTIVE' AND m."expiresAt" > now() GROUP BY 1 ORDER BY 2 DESC`,
      prisma.membership.count({ where: { status: "ACTIVE", expiresAt: { gt: now, lte: soon } } }),
      prisma.membership.findMany({
        where: { status: "ACTIVE", expiresAt: { gt: now, lte: soon } }, orderBy: { expiresAt: "asc" }, take: 10,
        include: { patient: { select: { firstName: true, lastName: true, phone: true } } },
      }),
      prisma.membership.count({ where: { status: "ACTIVE", expiresAt: { gt: now, lte: addDays(now, 30) } } }),
      prisma.attendance.findMany({
        where: { kind: "STAFF", lateMinutes: { gt: 0 }, checkInAt: { gte: dayStart, lt: dayEnd } }, orderBy: { checkInAt: "asc" },
        include: { user: { select: { name: true } } },
      }),
      prisma.fitdeskAssignment.findMany({ where: { active: true }, include: { user: { select: { name: true } } } }),
      prisma.attendance.findMany({ where: { kind: "STAFF", checkInAt: { gte: dayStart, lt: dayEnd } }, select: { userId: true } }),
      prisma.auditLog.findMany({ where: { action: { in: FITDESK_ACTIONS } }, orderBy: { createdAt: "desc" }, take: 10 }),
    ]);

  const [holiday, lastMonth, newMembers, renewedCycles] = await Promise.all([
    prisma.holiday.findUnique({ where: { day: new Date(`${day}T00:00:00Z`) } }),
    prisma.gymPayment.aggregate({ _sum: { amountKobo: true }, where: { createdAt: { gte: startOf(`${lagosParts(new Date(monthStart.getTime() - 86_400_000)).day.slice(0, 7)}-01`), lt: monthStart } } }),
    prisma.membership.count({ where: { createdAt: { gte: monthStart } } }),
    prisma.membershipCycle.count({ where: { startsAt: { gte: monthStart } } }),
  ]);
  const endingBy = (days: number) => prisma.membership.count({ where: { status: "ACTIVE", expiresAt: { gt: now, lte: addDays(now, days) } } });
  const [expiring5, expiring1] = await Promise.all([endingBy(5), endingBy(1)]);
  const clockedIn = new Set(staffToday.map((a) => a.userId));
  const absent = holiday ? [] : staff.filter((s) => {
    const [h, m] = s.shiftStart.split(":").map(Number);
    return !clockedIn.has(s.userId) && minutes >= h * 60 + m + ABSENT_AFTER_MINUTES;
  });

  // Operations: everything here is counted from requests, claims, deliverables and the stock ledger.
  const [pendingRequests, claimsToReview, claimsToPay, approvedThisMonth, departments, stock] = await Promise.all([
    prisma.opsRequest.count({ where: { status: { in: AWAITING_DECISION } } }),
    prisma.expenseClaim.count({ where: { status: "SUBMITTED" } }),
    prisma.expenseClaim.aggregate({ where: { status: "APPROVED" }, _count: true, _sum: { amountKobo: true } }),
    prisma.expenseClaim.aggregate({ where: { status: { in: ["APPROVED", "PAID"] }, reviewedAt: { gte: monthStart } }, _sum: { amountKobo: true } }),
    departmentFigures(addDay(day, -29), day),
    stockFigures(day, day),
  ]);

  const todayRange = { gte: dayStart, lt: dayEnd };
  const [checkInsToday, checkOutsToday, openRequests, reportsAwaiting] = await Promise.all([
    prisma.attendance.count({ where: { kind: "MEMBER", checkInAt: todayRange } }),
    prisma.attendance.count({ where: { kind: "MEMBER", checkOutAt: todayRange } }),
    prisma.opsRequest.count({ where: { status: { in: OPEN_STATUSES } } }),
    prisma.deptReport.count({ where: { status: "SUBMITTED" } }),
  ]);

  return {
    asOf: now,
    floor: {
      staff: staff.filter((s) => s.role !== "member").length,
      coaches: staff.filter((s) => s.role === "trainer").length,
      checkInsToday, checkOutsToday, openRequests, reportsAwaiting,
    },
    operations: {
      pendingApprovals: { requests: pendingRequests, expenseClaims: claimsToReview },
      expenses: { awaitingPaymentCount: claimsToPay._count, awaitingPaymentKobo: claimsToPay._sum.amountKobo ?? 0, approvedThisMonthKobo: approvedThisMonth._sum.amountKobo ?? 0 },
      lowStockItems: stock.lowStockItemsNow,
      // The last 30 days, per department.
      departmentPerformance: departments.map((x) => ({ department: x.department, requestsSubmitted: x.requests.submitted, requestsOpen: x.requests.openNow, requestsCompleted: x.requests.completed, averageDecisionHours: x.requests.averageDecisionHours, deliverablesOverdue: x.deliverables.overdueNow })),
    },
    members: { active, expired, frozen, pending, checkedInNow: inNow },
    attendance: {
      visitorsToday: todayVisits.length,
      // Of the members whose memberships are running, how many came today.
      ratePercent: active ? Math.min(100, Math.round((todayVisits.length / active) * 100)) : null,
      staffCheckedInNow: staffIn,
    },
    revenue: {
      lastMonthKobo: lastMonth._sum.amountKobo ?? 0, todayKobo: today, monthToDateKobo: month, yearToDateKobo: year,
      byMonth: byMonth.map((r) => ({ month: r.month, totalKobo: Number(r.total) })),
    },
    planDistribution: plans,
    growth: { newMembersThisMonth: newMembers, periodsStartedThisMonth: renewedCycles, activeSharePercent: active + expired ? Math.round((active / (active + expired)) * 100) : null },
    renewals: {
      endingWithin24Hours: expiring1,
      endingWithin5Days: expiring5,
      endingWithin7Days: expiring7,
      endingWithin30Days: expiring30,
      soonest: expiringRows.map((m) => ({
        patientId: m.patientId, name: `${m.patient.firstName} ${m.patient.lastName}`.trim(), phone: m.patient.phone,
        expiresAt: m.expiresAt, remainingDays: remainingDays(m, now),
      })),
    },
    staffAlerts: {
      late: lateRows.map((a) => ({ userId: a.userId, name: a.user?.name ?? "", lateMinutes: a.lateMinutes, at: a.checkInAt })),
      // There is no rota yet, so this assumes everyone with a shift works every day.
      absent: absent.map((s) => ({ userId: s.userId, name: s.user.name, shiftStart: s.shiftStart })),
      absenceBasis: `No clock-in ${ABSENT_AFTER_MINUTES} minutes after the shift start. Days off are not recorded yet.`,
    },
    recentActivity: audits.map((a) => ({ id: a.id, action: a.action, by: a.actorName, at: a.createdAt })),
  };
});

export default api.router;
