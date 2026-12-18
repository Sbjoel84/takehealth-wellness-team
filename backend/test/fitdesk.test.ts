/**
 * FitDesk: the pure rules need nothing; the attendance tests need an empty Postgres database
 * (TEST_DATABASE_URL, name containing "test"), which they fill and leave behind.
 */
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";

process.env.BETTER_AUTH_SECRET ||= "a-secret-used-only-in-tests-000000";
const DB = process.env.TEST_DATABASE_URL ?? "";
if (DB) process.env.DATABASE_URL = DB;

const { gateToken, verifyGateToken, passToken, verifyPassToken, hashPin, isPin } = await import("../src/fitdesk/credentials.js");
const { minutesLate, lagosDayRange } = await import("../src/fitdesk/lateness.js");
const { effectiveStatus, remainingDays, nextStart, discountOf, afterFreeze, DAY } = await import("../src/fitdesk/membership.js");
const { seal, open } = await import("../src/fitdesk/vault.js");
const { SECTIONS, bmi, headline, parqFlagged, problemsBeforeCompleting } = await import("../src/fitdesk/assessment.js");
const { weekdayOf, countWeekday, scheduledCount, addDay } = await import("../src/fitdesk/schedule.js");
const { parseAfitCsv, parseAppleHealth, parseHealthConnect, parseWhen, toKg, classifyHeader } = await import("../src/fitdesk/afitParsers.js");
const { nameMatches, initialStatus } = await import("../src/fitdesk/afit.js");
const ops = await import("../src/fitdesk/ops/rules.js");
const { windowFor } = await import("../src/fitdesk/ops/reportRoutes.js");
const { currentStreak, longestStreak, achievements, heatmap, hourly, lagosStamp } = await import("../src/fitdesk/insights.js");
const { signedChange } = await import("../src/fitdesk/ops/rules.js");
const { resolveAccess, can, ROLES, DEFAULT_PAGES, isRole } = await import("../src/fitdesk/permissions.js");
/** Someone whose department was given the usual pages of their role. */
const staffAs = (role: string) => resolveAccess({ role: "STAFF", assignment: { role, active: true }, departmentPages: isRole(role) ? DEFAULT_PAGES[role] : [] });

describe("permissions", () => {
  it("denies by default", () => {
    const none = resolveAccess({ role: "CLIENT" });
    assert.equal(none.role, null);
    assert.deepEqual(none.pages, []);
  });
  it("maps TakeHealth admins in without a second account system", () => {
    assert.equal(resolveAccess({ role: "ADMIN" }).role, "super_admin");
    assert.ok(can(resolveAccess({ role: "ADMIN" }), "roles.manage"));
    assert.ok(!can(resolveAccess({ role: "STAFF_ADMIN" }), "roles.manage"));
  });
  it("lets a receptionist run the kiosk but not manage roles", () => {
    const a = staffAs("receptionist");
    assert.ok(can(a, "attendance.kiosk") && !can(a, "roles.manage") && !can(a, "staff.manage"));
  });
  it("never lets a granted page escalate to roles.manage", () => {
    const a = resolveAccess({ role: "STAFF", assignment: { role: "gym_admin", active: true }, departmentPages: ["roles.manage"] });
    assert.ok(!can(a, "roles.manage"));
  });
  it("an inactive assignment gives nothing", () => {
    const a = resolveAccess({ role: "STAFF", assignment: { role: "gym_admin", active: false }, departmentPages: ["dashboard.view"] });
    assert.deepEqual(a.pages, []);
  });
  it("keeps the dashboard to management", () => {
    const has = (role: string) => can(staffAs(role), "dashboard.view");
    assert.ok(has("gym_admin") && has("org_admin") && has("super_admin"));
    assert.ok(!has("receptionist") && !has("trainer") && !has("member"));
  });
  it("gives staff only their departments' pages, whatever their role", () => {
    const manager = { role: "gym_admin", active: true };
    assert.deepEqual(resolveAccess({ role: "STAFF", assignment: manager }).pages, []);
    assert.deepEqual(resolveAccess({ role: "STAFF", assignment: manager, departmentPages: ["inventory.view", "inventory.view"] }).pages, ["inventory.view"]);
  });
  it("has the 12 roles", () => assert.equal(ROLES.length, 12));
});

describe("membership rules", () => {
  const now = new Date("2026-06-10T12:00:00Z");
  const run = (days: number) => ({ status: "ACTIVE", expiresAt: new Date(now.getTime() + days * DAY), frozenAt: null });
  it("counts days by the calendar, not by visits", () => {
    assert.equal(remainingDays(run(10), now), 10);
    assert.equal(remainingDays(run(10), new Date(now.getTime() + 2 * DAY)), 8);
    assert.equal(remainingDays(run(10), new Date(now.getTime() + 2 * DAY + 3600_000)), 8); // hours later the same day
  });
  it("works out expiry from the date", () => {
    assert.equal(effectiveStatus(run(-1), now), "EXPIRED");
    assert.equal(effectiveStatus(run(1), now), "ACTIVE");
    assert.equal(effectiveStatus(null, now), "NONE");
    assert.equal(remainingDays(run(-3), now), 0);
  });
  it("holds days while frozen and gives the frozen time back", () => {
    const frozen = { status: "FROZEN", expiresAt: new Date(now.getTime() + 10 * DAY), frozenAt: new Date(now.getTime() - 4 * DAY) };
    assert.equal(remainingDays(frozen, now), 14);
    assert.equal(afterFreeze(frozen.expiresAt, frozen.frozenAt, now).getTime(), frozen.expiresAt.getTime() + 4 * DAY);
  });
  it("renews from the expiry while running, from today otherwise", () => {
    assert.equal(nextStart(run(5), now).getTime(), now.getTime() + 5 * DAY);
    assert.equal(nextStart(run(-5), now).getTime(), now.getTime());
    assert.equal(nextStart(null, now).getTime(), now.getTime());
  });
  it("takes a percentage or an amount off, never more than the price", () => {
    assert.equal(discountOf(2_000_000, { percentBps: 1000 }), 200_000);
    assert.equal(discountOf(2_000_000, { amountKobo: 50_000 }), 50_000);
    assert.equal(discountOf(2_000_000), 0);
    assert.throws(() => discountOf(100, { amountKobo: 101 }));
    assert.throws(() => discountOf(100, { percentBps: 10, amountKobo: 1 }));
  });
});

describe("health records", () => {
  it("encrypts and reopens, and the stored text hides the contents", () => {
    const sealed = seal({ vitals: { weightKg: 81.5 } }, "rec1");
    assert.ok(!sealed.includes("81.5") && !sealed.includes("vitals"));
    assert.deepEqual(open(sealed, "rec1"), { vitals: { weightKg: 81.5 } });
    assert.notEqual(seal({ a: 1 }, "rec1"), seal({ a: 1 }, "rec1")); // a fresh nonce every time
  });
  it("refuses a payload moved to another record or altered", () => {
    const sealed = seal({ a: 1 }, "rec1");
    assert.throws(() => open(sealed, "rec2"));
    const parts = sealed.split(".");
    parts[3] = Buffer.from("{\"a\":2}").toString("base64url");
    assert.throws(() => open(parts.join("."), "rec1"));
    assert.throws(() => open("garbage", "rec1"));
  });
  it("rejects out-of-range and unknown fields", () => {
    assert.ok(!SECTIONS.vitals.safeParse({ weightKg: -5 }).success);
    assert.ok(!SECTIONS.vitals.safeParse({ weightKg: 70, secret: 1 }).success);
    assert.ok(!SECTIONS.parq.safeParse({ answers: [true] }).success);
    assert.ok(SECTIONS.vitals.safeParse({ heightCm: 170, weightKg: 70 }).success);
  });
  it("computes BMI on the server and never invents missing numbers", () => {
    assert.equal(bmi(170, 72.25), 25);
    assert.equal(bmi(undefined, 70), null);
    assert.equal(headline({}).bodyFatPercent, null);
  });
  const ready = { session: {}, parq: { answers: Array(7).fill(false) }, summary: { summary: "Good" }, consent: { consentGiven: true, clientSignature: "A", assessorSignature: "B" } };
  it("will not complete without consent, both signatures and a summary", () => {
    assert.deepEqual(problemsBeforeCompleting(ready), []);
    assert.ok(problemsBeforeCompleting({ ...ready, consent: { consentGiven: false, clientSignature: "A", assessorSignature: "B" } }).length);
    assert.ok(problemsBeforeCompleting({ ...ready, consent: { consentGiven: true, clientSignature: "A" } }).length);
    assert.ok(problemsBeforeCompleting({ ...ready, summary: {} }).length);
  });
  it("treats a PAR-Q yes as a reason to see a doctor, and needs risk notes", () => {
    const flagged = { ...ready, parq: { answers: [false, true, false, false, false, false, false] } };
    assert.ok(parqFlagged(flagged.parq.answers));
    assert.match(problemsBeforeCompleting(flagged).join(" "), /risk notes/);
    assert.deepEqual(problemsBeforeCompleting({ ...flagged, summary: { summary: "x", riskNotes: "Advised to see a doctor" } }), []);
  });
  it("keeps health records from org admins by default, and from receptionists", () => {
    const has = (role: string, page: "assessments.view" | "assessments.write") => can(staffAs(role), page);
    assert.ok(has("trainer", "assessments.write") && has("gym_admin", "assessments.view") && has("super_admin", "assessments.view"));
    assert.ok(!has("org_admin", "assessments.view") && !has("receptionist", "assessments.view") && !has("member", "assessments.view"));
    assert.ok(!can(resolveAccess({ role: "STAFF_ADMIN" }), "assessments.view"));
  });
});

describe("workout schedule", () => {
  it("numbers weekdays Monday 1 to Sunday 7", () => {
    assert.equal(weekdayOf("2026-03-02"), 1); // a Monday
    assert.equal(weekdayOf("2026-03-08"), 7);
    assert.equal(addDay("2026-03-01", -1), "2026-02-28");
  });
  it("counts matching weekdays inclusively", () => {
    assert.equal(countWeekday("2026-03-02", "2026-03-29", 1), 4);
    assert.equal(countWeekday("2026-03-02", "2026-03-02", 1), 1);
    assert.equal(countWeekday("2026-03-03", "2026-03-08", 1), 0);
    assert.equal(countWeekday("2026-03-10", "2026-03-02", 1), 0);
  });
  it("only schedules inside the program's own dates", () => {
    const items = [{ dayOfWeek: 1, programStart: "2026-03-16", programEnd: null }, { dayOfWeek: 3, programStart: "2026-03-01", programEnd: "2026-03-11" }];
    // window 3 Mar to 29 Mar: Mondays on/after the 16th (16, 23) + Wednesdays up to the 11th (4, 11)
    assert.equal(scheduledCount(items, "2026-03-03", "2026-03-29"), 4);
  });
  it("gives trainers workouts but not the manager permissions", () => {
    const t = staffAs("trainer");
    assert.ok(can(t, "workouts.write") && !can(t, "trainers.manage") && !can(t, "trainers.report"));
    assert.ok(can(staffAs("gym_admin"), "trainers.manage"));
  });
});

describe("AFit and phone health files", () => {
  const csv = (rows: string[]) => ["Date,Weight(kg),Body Fat(%),Muscle(kg),Water(%),Bone(kg),Visceral Fat,BMR(kcal),BMI,User", ...rows].join("\r\n");
  it("reads a CSV into canonical metrics", () => {
    const p = parseAfitCsv(csv(["2026-03-02 07:30,81.4,24.5,36.2,55.1,3.1,9,1780,26.3,Ada Obi"]));
    assert.equal(p.problems.length, 0);
    assert.deepEqual(p.measurements[0].metrics, { weightKg: 81.4, bodyFatPercent: 24.5, muscleMassKg: 36.2, bodyWaterPercent: 55.1, boneMassKg: 3.1, visceralFat: 9, bmrKcal: 1780, bmi: 26.3 });
    assert.equal(p.measurements[0].profile, "Ada Obi");
    assert.equal(p.measurements[0].measuredAt.toISOString(), "2026-03-02T06:30:00.000Z"); // no zone: Lagos time
  });
  it("converts pounds and leaves unmeasured values empty", () => {
    const p = parseAfitCsv("Date,Weight (lb),Body Fat (%)\n2026-03-02 07:30,180,--");
    assert.equal(p.measurements[0].metrics.weightKg, 81.65);
    assert.equal(p.measurements[0].metrics.bodyFatPercent, undefined);
  });
  it("will not guess a weight unit, a slash date order or an impossible value", () => {
    const noUnit = parseAfitCsv("Date,Weight\n2026-03-02 07:30,80");
    assert.equal(noUnit.measurements.length, 0);
    assert.match(noUnit.problems[0].reason, /kg or lb/);
    assert.equal(parseAfitCsv("Date,Weight\n2026-03-02 07:30,80", { weightUnit: "kg" }).measurements.length, 1);
    assert.equal(parseWhen("03/04/2026 08:00"), null);
    assert.equal(parseWhen("03/04/2026 08:00", "DMY")?.toISOString(), "2026-04-03T07:00:00.000Z");
    assert.equal(parseWhen("2026-02-31 08:00"), null);
    const bad = parseAfitCsv(csv(["2026-03-02 07:30,8,24.5,,,,,,,", "2026-03-02 08:30,80,0.25,,,,,,,", "2026-03-02 09:30,80,25,,,,,,,"]));
    assert.equal(bad.measurements.length, 1);
    assert.equal(bad.problems.length, 2);
  });
  it("handles quoted cells, semicolons and a byte-order mark", () => {
    const p = parseAfitCsv('\uFEFFDate;Weight (kg);User\n2026-03-02 07:30;"80,5";"Obi, Ada"');
    assert.equal(p.measurements[0].metrics.weightKg, 80.5);
    assert.equal(p.measurements[0].profile, "Obi, Ada");
  });
  it("rejects files with no date or measurements", () => {
    assert.equal(parseAfitCsv("Foo,Bar\n1,2").measurements.length, 0);
    assert.equal(parseAfitCsv("Date,Foo\n2026-03-02,2").measurements.length, 0);
    assert.equal(classifyHeader("Body Fat (%)"), "bodyFatPercent");
    assert.equal(classifyHeader("Skeletal Muscle Mass"), "skeletalMuscleMassKg");
  });
  it("reads Apple Health records, grouping by time and converting body fat", () => {
    const xml = `<HealthData>
      <Record type="HKQuantityTypeIdentifierBodyMass" sourceName="AFit" unit="lb" startDate="2026-03-02 07:30:00 +0100" value="180"/>
      <Record type="HKQuantityTypeIdentifierBodyFatPercentage" sourceName="AFit" unit="%" startDate="2026-03-02 07:30:00 +0100" value="0.245"/>
      <Record type="HKQuantityTypeIdentifierStepCount" unit="count" startDate="2026-03-02 07:30:00 +0100" value="900"/>
      <Record type="HKQuantityTypeIdentifierBodyMass" sourceName="Other" unit="kg" startDate="2026-03-03 07:30:00 +0100" value="70"/></HealthData>`;
    const all = parseAppleHealth(xml);
    assert.equal(all.measurements.length, 2);
    assert.deepEqual(all.measurements[0].metrics, { weightKg: 81.65, bodyFatPercent: 24.5 });
    assert.equal(parseAppleHealth(xml, { sourceName: "afit" }).measurements.length, 1);
  });
  it("reads Health Connect JSON and refuses unknown units", () => {
    const json = JSON.stringify({ records: [
      { type: "WeightRecord", time: "2026-03-02T06:30:10Z", weight: { value: 81400, unit: "grams" } },
      { type: "BodyFatRecord", time: "2026-03-02T06:30:40Z", percentage: { value: 24.5 } },
      { type: "StepsRecord", time: "2026-03-02T06:30:00Z", count: 10 },
      { type: "BasalMetabolicRateRecord", time: "2026-03-03T06:30:00Z", basalMetabolicRate: { value: 80, unit: "watts" } },
    ] });
    const p = parseHealthConnect(json);
    assert.equal(p.measurements.length, 1);
    assert.deepEqual(p.measurements[0].metrics, { weightKg: 81.4, bodyFatPercent: 24.5 });
    assert.equal(p.problems.length, 1);
    assert.equal(parseHealthConnect("not json").measurements.length, 0);
    assert.equal(toKg(1, "stone"), 6.35);
    assert.equal(toKg(1, "furlong"), null);
  });
});

describe("whose reading it is", () => {
  it("needs both names, so a shared first name is not enough", () => {
    assert.ok(nameMatches("Ada Obi", "Ada", "Obi"));
    assert.ok(nameMatches("obi, ADA", "Ada", "Obi"));
    assert.ok(!nameMatches("Ada", "Ada", "Obi"));
    assert.ok(!nameMatches("Chidi Obi", "Ada", "Obi"));
  });
  it("trusts a member's own file but makes staff-imported guesses wait for confirmation", () => {
    assert.equal(initialStatus(true, "NO_PROFILE"), "CONFIRMED");
    assert.equal(initialStatus(true, "MATCH"), "CONFIRMED");
    assert.equal(initialStatus(true, "MISMATCH"), "PENDING_REVIEW");
    assert.equal(initialStatus(false, "MATCH"), "CONFIRMED");
    assert.equal(initialStatus(false, "NO_PROFILE"), "PENDING_REVIEW");
    assert.equal(initialStatus(false, "CHOSEN"), "PENDING_REVIEW");
  });
  it("keeps AFit imports from org admins and receptionists", () => {
    const has = (role: string) => can(staffAs(role), "afit.manage");
    assert.ok(has("trainer") && has("gym_admin") && has("super_admin"));
    assert.ok(!has("org_admin") && !has("receptionist") && !has("member"));
  });
});

describe("requests, approvals and expenses", () => {
  const person = (role: string, extra: Partial<import("../src/fitdesk/ops/rules.js").Actor> = {}) => ({
    userId: "u1", role, canApprove: ["dept_lead", "procurement_reviewer", "facilities_reviewer"].includes(role), isManager: false, leadOf: [], ...extra,
  });
  it("has a department for every service and shared team", () => assert.equal(ops.DEPARTMENTS.length, 12));
  it("only allows the defined request steps", () => {
    assert.ok(ops.canMove("SUBMITTED", "APPROVED") && ops.canMove("APPROVED", "IN_PROGRESS") && ops.canMove("IN_PROGRESS", "COMPLETED"));
    assert.ok(ops.canMove("NEEDS_INFO", "SUBMITTED"));
    for (const [a, b] of [["SUBMITTED", "COMPLETED"], ["REJECTED", "APPROVED"], ["COMPLETED", "IN_PROGRESS"], ["CANCELLED", "SUBMITTED"], ["APPROVED", "REJECTED"], ["IN_PROGRESS", "CANCELLED"]]) {
      assert.ok(!ops.canMove(a, b), a + " to " + b);
    }
    assert.deepEqual(ops.nextSteps("REJECTED"), []);
  });
  it("sends each request type to its own approver", () => {
    assert.equal(ops.laneOf("PURCHASE"), "procurement_reviewer");
    assert.equal(ops.laneOf("FACILITY"), "facilities_reviewer");
    assert.equal(ops.laneOf("SERVICE"), "dept_lead");
    const req = (type: string) => ({ type, departmentId: "d1", requesterId: "someone" });
    assert.ok(ops.mayDecide(person("procurement_reviewer"), req("PURCHASE")));
    assert.ok(!ops.mayDecide(person("procurement_reviewer"), req("FACILITY")));
    assert.ok(!ops.mayDecide(person("facilities_reviewer"), req("PURCHASE")));
    assert.ok(ops.mayDecide(person("dept_lead", { leadOf: ["d1"] }), req("SERVICE")));
    assert.ok(!ops.mayDecide(person("dept_lead", { leadOf: ["d2"] }), req("SERVICE")), "a lead decides only for their own department");
    assert.ok(!ops.mayDecide(person("dept_lead", { leadOf: ["d1"] }), req("PURCHASE")));
    assert.ok(!ops.mayDecide(person("ordinary_staff"), req("SERVICE")));
    assert.ok(ops.mayDecide(person("gym_admin", { isManager: true }), req("PURCHASE")));
  });
  it("never lets anyone decide their own request, even a manager", () => {
    const own = { type: "PURCHASE", departmentId: "d1", requesterId: "u1" };
    assert.ok(!ops.mayDecide(person("procurement_reviewer"), own));
    assert.ok(!ops.mayDecide(person("gym_admin", { isManager: true }), own));
  });
  it("says who may make each move", () => {
    const who = (o: Partial<{ isRequester: boolean; mayDecide: boolean; isAssignee: boolean }>) => ({ isRequester: false, mayDecide: false, isAssignee: false, ...o });
    assert.ok(ops.mayMove("APPROVED", who({ mayDecide: true })) && !ops.mayMove("APPROVED", who({ isRequester: true })));
    assert.ok(ops.mayMove("SUBMITTED", who({ isRequester: true })) && !ops.mayMove("SUBMITTED", who({ mayDecide: true })));
    assert.ok(ops.mayMove("CANCELLED", who({ isRequester: true })) && ops.mayMove("CANCELLED", who({ mayDecide: true })) && !ops.mayMove("CANCELLED", who({})));
    assert.ok(ops.mayMove("COMPLETED", who({ isAssignee: true })) && !ops.mayMove("COMPLETED", who({ isRequester: true })));
  });
  it("moves deliverables and finds the overdue ones", () => {
    assert.ok(ops.canMoveDeliverable("TODO", "IN_PROGRESS") && !ops.canMoveDeliverable("DONE", "TODO") && !ops.canMoveDeliverable("TODO", "DONE"));
    assert.ok(ops.isOverdue({ status: "TODO", dueOn: "2026-03-01" }, "2026-03-02"));
    assert.ok(!ops.isOverdue({ status: "DONE", dueOn: "2026-03-01" }, "2026-03-02") && !ops.isOverdue({ status: "TODO", dueOn: null }, "2026-03-02"));
  });
  it("moves expenses only along approve, then pay, and never for the claimant", () => {
    assert.ok(ops.canMoveExpense("SUBMITTED", "APPROVED") && ops.canMoveExpense("APPROVED", "PAID"));
    assert.ok(!ops.canMoveExpense("SUBMITTED", "PAID") && !ops.canMoveExpense("PAID", "PAID") && !ops.canMoveExpense("REJECTED", "APPROVED"));
    assert.ok(ops.mayReviewExpense("fin", "staff", true));
    assert.ok(!ops.mayReviewExpense("fin", "fin", true) && !ops.mayReviewExpense("x", "staff", false));
  });
  it("works out stock movements and refuses to go below zero", () => {
    assert.equal(ops.signedChange("RECEIVE", 5), 5);
    assert.equal(ops.signedChange("ISSUE", 5), -5);
    assert.equal(ops.signedChange("ADJUST", -2), -2);
    assert.throws(() => ops.signedChange("ISSUE", -1));
    assert.throws(() => ops.signedChange("RECEIVE", 0));
    assert.throws(() => ops.signedChange("RECEIVE", 1.5));
    assert.equal(ops.nextBalance(10, -10), 0);
    assert.throws(() => ops.nextBalance(3, -4), /Only 3 in stock/);
    assert.ok(ops.isLow(5, 5) && ops.isLow(0, 5) && !ops.isLow(6, 5) && !ops.isLow(0, 0));
  });
  it("checks that a receipt is really the kind of file it claims", () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0]);
    assert.ok(ops.matchesType(png, "image/png") && !ops.matchesType(png, "application/pdf") && !ops.matchesType(png, "image/jpeg"));
    assert.ok(ops.matchesType(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]), "application/pdf"));
    assert.ok(!ops.matchesType(Uint8Array.from([0x4d, 0x5a, 0x90]), "image/png"), "an executable renamed .png");
    assert.ok(!ops.matchesType(png, "text/html"));
  });
  it("gives report windows by calendar", () => {
    assert.deepEqual(windowFor("daily", "2026-03-04"), { from: "2026-03-04", to: "2026-03-04" });
    assert.deepEqual(windowFor("weekly", "2026-03-04"), { from: "2026-03-02", to: "2026-03-08" });
    assert.deepEqual(windowFor("monthly", "2026-02-10"), { from: "2026-02-01", to: "2026-02-28" });
    assert.deepEqual(windowFor("monthly", "2026-12-31"), { from: "2026-12-01", to: "2026-12-31" });
  });
  it("gives the review roles to the right people", () => {
    const pages = (role: string) => staffAs(role).pages;
    assert.ok(pages("finance_reviewer").includes("expenses.review") && !pages("finance_reviewer").includes("inventory.manage"));
    assert.ok(pages("procurement_reviewer").includes("inventory.manage") && !pages("procurement_reviewer").includes("expenses.review"));
    assert.ok(pages("ordinary_staff").includes("requests.create") && !pages("ordinary_staff").includes("requests.approve"));
    assert.ok(pages("dept_lead").includes("requests.approve") && !pages("dept_lead").includes("departments.manage"));
    assert.deepEqual(pages("member"), []);
    assert.ok(pages("org_admin").includes("departments.manage") && pages("org_admin").includes("reports.view"));
  });
});

describe("tokens and PINs", () => {
  it("accepts the current and previous gate code, then rejects", () => {
    const t0 = 1_700_000_000_000;
    const { token } = gateToken(t0);
    assert.ok(verifyGateToken(token, t0 + 1000));
    assert.ok(verifyGateToken(token, t0 + 60_000));
    assert.ok(!verifyGateToken(token, t0 + 130_000));
  });
  it("rejects a tampered gate code", () => {
    const { token } = gateToken();
    assert.ok(!verifyGateToken(token.slice(0, -2) + "xx"));
    assert.ok(!verifyGateToken("g1.1.abc"));
  });
  it("signs passes, expires them and rejects tampering", () => {
    const now = Date.now();
    const { token } = passToken({ kind: "MEMBER", patientId: "p1" }, "n1", now);
    assert.deepEqual(verifyPassToken(token, now + 1000)?.subject, { kind: "MEMBER", patientId: "p1" });
    assert.equal(verifyPassToken(token, now + 61_000), null);
    assert.equal(verifyPassToken(token.replace(".M.p1.", ".M.p2."), now), null);
    assert.equal(verifyPassToken(token.replace(".M.", ".S."), now), null);
  });
  it("hashes PINs without storing them", () => {
    assert.notEqual(hashPin("1234"), "1234");
    assert.equal(hashPin("1234"), hashPin("1234"));
    assert.ok(isPin("0042") && !isPin("42") && !isPin("12345"));
  });
});

describe("lateness", () => {
  it("is zero when early", () => assert.equal(minutesLate(new Date("2026-03-02T06:30:00Z"), "08:00"), 0));
  it("reports lateness", () => assert.equal(minutesLate(new Date("2026-03-02T07:25:00Z"), "08:00"), 25));
  it("ignores a malformed shift", () => assert.equal(minutesLate(new Date(), "late"), 0));
  it("gives a 24 hour Lagos day", () => {
    const { start, end } = lagosDayRange("2026-03-02");
    assert.equal(start.toISOString(), "2026-03-01T23:00:00.000Z");
    assert.equal(end.getTime() - start.getTime(), 86_400_000);
  });
});

describe("journey figures", () => {
  it("counts a streak that is still open today", () => {
    assert.equal(currentStreak(["2026-12-14", "2026-12-15", "2026-12-16"], "2026-12-17"), 3);
    assert.equal(currentStreak(["2026-12-14", "2026-12-15"], "2026-12-17"), 0);
    assert.equal(longestStreak(["2026-11-30", "2026-12-01", "2026-12-01", "2026-12-02", "2026-12-09"]), 3);
  });
  it("awards only what the records show", () => {
    const earned = (weights: number[], target: number | null) => achievements({ visitDays: ["2026-12-01"], weights, targetWeightKg: target }).filter((a) => a.earned).map((a) => a.code);
    assert.deepEqual(earned([], null), ["FIRST_VISIT"]);
    assert.deepEqual(earned([90, 79], 80), ["FIRST_VISIT", "TARGET_WEIGHT"]);
    assert.deepEqual(earned([90, 85], 80), ["FIRST_VISIT"]);
    assert.deepEqual(earned([79], 80), ["FIRST_VISIT"]);
  });
  it("buckets arrivals by Lagos day and hour", () => {
    const lateSunday = new Date("2026-12-13T23:30:00Z"); // 00:30 Monday in Lagos
    assert.equal(lagosStamp(lateSunday), "2026-12-14");
    assert.equal(heatmap([lateSunday])[0][0], 1);
    assert.equal(hourly([lateSunday])[0], 1);
  });
  it("gives announcement and report pages to the right roles", () => {
    const pages = (role: string) => staffAs(role).pages;
    assert.ok(pages("gym_admin").includes("announcements.publish"));
    assert.ok(!pages("receptionist").includes("announcements.publish"));
    assert.ok(pages("trainer").includes("reports.submit"));
  });
  it("treats wasted and transferred stock as stock going out", () => {
    assert.equal(signedChange("WASTAGE", 2), -2);
    assert.equal(signedChange("TRANSFER", 5), -5);
  });
});

describe("attendance (database)", { skip: !DB }, () => {
  let prisma: import("@prisma/client").PrismaClient;
  let punch: typeof import("../src/fitdesk/attendance.js").punch;
  let findByCode: typeof import("../src/fitdesk/attendance.js").findByCode;
  let spendPass: typeof import("../src/fitdesk/attendance.js").spendPass;
  let patientId: string;
  let staffId: string;
  let membershipId: string;
  before(async () => {
    if (!new URL(DB).pathname.includes("test")) throw new Error('TEST_DATABASE_URL must contain "test"');
    ({ prisma } = await import("../src/db.js"));
    ({ punch, findByCode, spendPass } = await import("../src/fitdesk/attendance.js"));
    const now = new Date();
    const user = await prisma.user.create({ data: { id: "fd-staff", name: "Ada Staff", email: "ada@example.test", emailVerified: true, createdAt: now, updatedAt: now, role: "STAFF" } });
    staffId = user.id;
    await prisma.fitdeskAssignment.create({ data: { userId: staffId, role: "trainer", staffCode: "THS-TEST01", pinHash: hashPin("4321"), shiftStart: "00:00" } });
    const p = await prisma.patient.create({ data: { firstName: "Bola", lastName: "Member", memberNumber: "THM-TEST01", pinHash: hashPin("1111") } });
    patientId = p.id;
    const membership = await prisma.membership.create({ data: { patientId, status: "ACTIVE", startsAt: now, expiresAt: new Date(Date.now() + 30 * DAY) } });
    membershipId = membership.id;
  });
  after(async () => {
    await prisma.attendance.deleteMany();
    await prisma.gymPayment.deleteMany();
    await prisma.membershipCycle.deleteMany();
    await prisma.gymPlan.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.passUse.deleteMany();
    await prisma.fitdeskAssignment.deleteMany();
    await prisma.patient.deleteMany({ where: { id: patientId } });
    await prisma.user.deleteMany({ where: { id: staffId } });
    await prisma.$disconnect();
  });

  it("finds people by PIN, member number and staff code", async () => {
    assert.deepEqual((await findByCode("1111"))?.subject, { kind: "MEMBER", patientId });
    assert.equal((await findByCode("thm-test01"))?.method, "MEMBER_NO");
    assert.deepEqual((await findByCode("4321"))?.subject, { kind: "STAFF", userId: staffId });
    assert.equal((await findByCode("THS-TEST01"))?.method, "STAFF_CODE");
    assert.equal(await findByCode("9999"), null);
  });

  it("clocks a member in, blocks a double scan, then clocks out", async () => {
    const subject = { kind: "MEMBER", patientId } as const;
    assert.equal((await punch(subject, "PIN", null)).action, "CLOCK_IN");
    await assert.rejects(punch(subject, "PIN", null), { code: "DUPLICATE_PUNCH" });
    await prisma.attendance.updateMany({ where: { patientId }, data: { checkInAt: new Date(Date.now() - 45 * 60_000) } });
    const out = await punch(subject, "PIN", null);
    assert.equal(out.action, "CLOCK_OUT");
    assert.ok((out.durationMinutes ?? 0) >= 44);
  });

  it("never opens two sessions when scans arrive together", async () => {
    await prisma.attendance.deleteMany();
    const subject = { kind: "MEMBER", patientId } as const;
    const results = await Promise.allSettled([punch(subject, "PIN", null), punch(subject, "PIN", null), punch(subject, "PIN", null)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await prisma.attendance.count({ where: { patientId, checkOutAt: null } }), 1);
  });

  it("starts fresh after a forgotten session, without inventing a clock-out", async () => {
    await prisma.attendance.updateMany({ where: { patientId }, data: { checkInAt: new Date(Date.now() - 20 * 3600_000) } });
    assert.equal((await punch({ kind: "MEMBER", patientId }, "PIN", null)).action, "CLOCK_IN");
    const stale = await prisma.attendance.findMany({ where: { patientId, autoClosed: true } });
    assert.equal(stale.length, 1);
    assert.equal(stale[0].checkOutAt, null);
  });

  it("records staff lateness on the server", async () => {
    const r = await punch({ kind: "STAFF", userId: staffId }, "STAFF_CODE", null);
    assert.equal(r.action, "CLOCK_IN");
    assert.ok((r.lateMinutes ?? -1) >= 0);
  });

  it("refuses inactive members", async () => {
    await prisma.patient.update({ where: { id: patientId }, data: { status: "SUSPENDED" } });
    await assert.rejects(punch({ kind: "MEMBER", patientId }, "PIN", null), { code: "NOT_ACTIVE" });
    await prisma.patient.update({ where: { id: patientId }, data: { status: "ACTIVE" } });
  });

  it("refuses entry on an expired, frozen or missing membership, but always lets people leave", async () => {
    await prisma.attendance.deleteMany();
    const subject = { kind: "MEMBER", patientId } as const;
    await prisma.membership.update({ where: { id: membershipId }, data: { expiresAt: new Date(Date.now() - DAY) } });
    await assert.rejects(punch(subject, "PIN", null), { code: "MEMBERSHIP_EXPIRED" });
    await prisma.membership.update({ where: { id: membershipId }, data: { status: "FROZEN", frozenAt: new Date() } });
    await assert.rejects(punch(subject, "PIN", null), { code: "MEMBERSHIP_FROZEN" });
    await prisma.membership.update({ where: { id: membershipId }, data: { status: "ACTIVE", frozenAt: null, expiresAt: new Date(Date.now() + DAY) } });
    assert.equal((await punch(subject, "PIN", null)).action, "CLOCK_IN");
    await prisma.membership.update({ where: { id: membershipId }, data: { expiresAt: new Date(Date.now() - DAY) } });
    await prisma.attendance.updateMany({ where: { patientId }, data: { checkInAt: new Date(Date.now() - 3600_000) } });
    assert.equal((await punch(subject, "PIN", null)).action, "CLOCK_OUT");
    await prisma.membership.delete({ where: { id: membershipId } });
    await prisma.attendance.deleteMany(); // or the departure just above counts as a double scan
    await assert.rejects(punch(subject, "PIN", null), { code: "NO_MEMBERSHIP" });
    membershipId = (await prisma.membership.create({ data: { patientId, status: "ACTIVE", expiresAt: new Date(Date.now() + 30 * DAY) } })).id;
  });

  it("lets a pass be scanned once", async () => {
    const { token } = passToken({ kind: "MEMBER", patientId }, "nonce-once");
    assert.deepEqual(await spendPass(token), { kind: "MEMBER", patientId });
    await assert.rejects(spendPass(token), { code: "PASS_USED" });
  });
});

describe("figures added for the FitDesk specification", () => {
  it("awards a personal record and consistency only from real records", () => {
    const earned = (days: string[], lifts: { exercise: string; kg: number }[]) => achievements({ visitDays: days, weights: [], targetWeightKg: null, lifts }).filter((a) => a.earned).map((a) => a.code);
    assert.ok(!earned([], [{ exercise: "squat", kg: 50 }]).includes("PERSONAL_RECORD"), "a first lift beats nothing");
    assert.ok(!earned([], [{ exercise: "squat", kg: 50 }, { exercise: "bench", kg: 60 }]).includes("PERSONAL_RECORD"));
    assert.ok(earned([], [{ exercise: "squat", kg: 50 }, { exercise: "squat", kg: 55 }]).includes("PERSONAL_RECORD"));
    const week = (monday: number) => [0, 2, 4].map((n) => `2026-06-${String(monday + n).padStart(2, "0")}`);
    assert.ok(earned([1, 8, 15, 22].flatMap(week), []).includes("CONSISTENCY"));
    assert.ok(!earned([1, 8, 22].flatMap(week), []).includes("CONSISTENCY"), "a missed week breaks the run");
  });
  it("keeps weights and shares apart in a body-composition file", () => {
    assert.deepEqual(["Fat Mass (kg)", "Body Fat (%)", "Fat Free Mass", "Body Water (kg)", "Water(%)", "Skeletal Muscle (%)", "Skeletal Muscle", "Muscle(kg)"].map(classifyHeader),
      ["fatMassKg", "bodyFatPercent", "leanBodyMassKg", "bodyWaterKg", "bodyWaterPercent", "skeletalMusclePercent", null, "muscleMassKg"]);
  });
});
