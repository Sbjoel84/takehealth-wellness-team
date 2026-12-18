/**
 * The FitDesk workflows end to end, each step taken by the person who would really take it,
 * against the real server and a real, empty Postgres database.
 *
 * Everything in that database is erased, so its name has to contain "test".
 */
import assert from "node:assert/strict";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { after, before, describe, it } from "node:test";

const { DEFAULT_PAGES } = await import("../src/fitdesk/permissions.js");

const DB = process.env.TEST_DATABASE_URL ?? "";
if (!new URL(DB || "x://x/none").pathname.includes("test")) {
  throw new Error('Set TEST_DATABASE_URL to a database with "test" in its name. It will be erased.');
}
const PORT = 5081;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = "http://localhost:8080";
const PASSWORD = "Workflow-Test-Passw0rd!";
const env = {
  ...process.env, DATABASE_URL: DB, PORT: String(PORT), FRONTEND_URL: ORIGIN, BETTER_AUTH_URL: BASE,
  BETTER_AUTH_SECRET: "a-secret-used-only-in-tests-000000", ADMIN_EMAIL: "boss@example.test", ADMIN_PASSWORD: PASSWORD,
};

let server: ChildProcess;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
interface Person { id: string; token: string }

async function call(who: Person, method: string, path: string, body?: object, expect = 200): Promise<Json> {
  const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", Origin: ORIGIN, Authorization: `Bearer ${who.token}` }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  assert.ok(r.status === expect || (expect === 200 && r.status === 201), `${method} ${path} gave ${r.status}: ${JSON.stringify(json)}`);
  return json;
}

async function signIn(email: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ email, password: PASSWORD }) });
  const token = r.headers.get("set-auth-token");
  assert.ok(token, `${email} could not sign in (${r.status})`);
  return token;
}

let boss: Person;
const accessDepts = new Map<string, string>();
/** Pages come from departments, so each role gets one holding its usual pages. Named to sort last. */
async function givePagesOf(userId: string, role: keyof typeof DEFAULT_PAGES) {
  let id = accessDepts.get(role);
  if (!id) {
    id = (await call(boss, "POST", "/api/fitdesk/departments", { name: `Zz ${role}` })).id as string;
    accessDepts.set(role, id);
    await call(boss, "PUT", `/api/fitdesk/departments/${id}/pages`, { pages: DEFAULT_PAGES[role].filter((x) => x !== "roles.manage") });
  }
  await call(boss, "PUT", `/api/fitdesk/departments/${id}/members/${userId}`, {});
}
async function hire(name: string, role: keyof typeof DEFAULT_PAGES): Promise<Person> {
  const email = `${name.toLowerCase()}@example.test`;
  const made = await call(boss, "POST", "/api/fitdesk/staff/accounts", { name, email, password: PASSWORD, role });
  await givePagesOf(made.userId, role);
  return { id: made.userId, token: await signIn(email) };
}
const inbox = async (who: Person, scope: string): Promise<string[]> => (await call(who, "GET", `/api/fitdesk/requests?scope=${scope}`)).data.map((r: Json) => r.title);
const notices = async (who: Person): Promise<Json[]> => (await call(who, "GET", "/api/fitdesk/notifications")).data;

before(async () => {
  execSync("npx prisma db push --force-reset --skip-generate", { env, stdio: "pipe" });
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env, stdio: ["ignore", "pipe", "inherit"] });
  for (let i = 0; ; i++) {
    const token = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ email: env.ADMIN_EMAIL, password: PASSWORD }) })
      .then((r) => r.headers.get("set-auth-token"), () => null);
    if (token) { boss = { id: "boss", token }; break; }
    if (i > 120) throw new Error("The server did not start");
    await new Promise((r) => setTimeout(r, 250));
  }
});
after(() => void server?.kill());

describe("a request from raising it to finishing it", () => {
  let lead: Person, worker: Person, asker: Person, deptId: string, requestId: string;
  before(async () => {
    [lead, worker, asker] = [await hire("Lead", "dept_lead"), await hire("Worker", "dept_staff"), await hire("Asker", "ordinary_staff")];
    deptId = (await call(boss, "GET", "/api/fitdesk/departments"))[0].id;
    await call(boss, "PUT", `/api/fitdesk/departments/${deptId}/members/${lead.id}`, { isLead: true });
  });

  it("reaches the lead, who is sent to the list it is waiting in", async () => {
    requestId = (await call(asker, "POST", "/api/fitdesk/requests", { departmentId: deptId, type: "SERVICE", title: "Fix the fan" })).id;
    assert.deepEqual(await inbox(lead, "inbox"), ["Fix the fan"]);
    assert.equal((await notices(lead)).find((n) => n.type === "REQUEST_SUBMITTED").link, "/admin/approvals?tab=requests");
  });

  it("can be approved and given to someone, who can then find it and finish it", async () => {
    assert.equal((await call(lead, "GET", `/api/fitdesk/requests/${requestId}`)).canAssign, true);
    await call(asker, "POST", `/api/fitdesk/requests/${requestId}/transition`, { to: "CANCELLED", assigneeId: worker.id }, 403);
    await call(lead, "POST", `/api/fitdesk/requests/${requestId}/transition`, { to: "APPROVED", assigneeId: worker.id });
    assert.deepEqual(await inbox(lead, "work"), ["Fix the fan"], "the approver can still see it through");
    assert.deepEqual(await inbox(worker, "work"), ["Fix the fan"]);
    assert.deepEqual(await inbox(asker, "work"), []);
    assert.equal((await notices(worker)).find((n) => n.type === "REQUEST_ASSIGNED").link, "/admin/operations?tab=requests&scope=work");
    await call(worker, "POST", `/api/fitdesk/requests/${requestId}/transition`, { to: "IN_PROGRESS" });
    await call(worker, "POST", `/api/fitdesk/requests/${requestId}/transition`, { to: "COMPLETED" });
  });

  it("ties stock that was handed out to the request it was for", async () => {
    const item = await call(boss, "POST", "/api/fitdesk/inventory", { sku: "FAN-1", name: "Fan belt", departmentId: deptId });
    assert.ok(item.department);
    await call(boss, "POST", `/api/fitdesk/inventory/${item.id}/movements`, { type: "RECEIVE", quantity: 3 });
    await call(boss, "POST", `/api/fitdesk/inventory/${item.id}/movements`, { type: "ISSUE", quantity: 1, requestId: "no-such-request" }, 400);
    await call(boss, "POST", `/api/fitdesk/inventory/${item.id}/movements`, { type: "ISSUE", quantity: 1, requestId, departmentId: deptId });
    const [issued] = (await call(boss, "GET", `/api/fitdesk/inventory/${item.id}/movements`)).data;
    assert.match(issued.request, /^REQ-/);
    assert.ok(issued.department);
  });

  it("stops counting a lead once their account is deactivated", async () => {
    await call(boss, "PUT", `/api/fitdesk/staff/${lead.id}`, { active: false });
    const dept = (await call(boss, "GET", "/api/fitdesk/departments")).find((d: Json) => d.id === deptId);
    assert.deepEqual([dept.headcount, dept.leads], [0, []]);
    const [left] = await call(boss, "GET", `/api/fitdesk/departments/${deptId}/members`);
    assert.equal(left.active, false, "still listed, so they can be removed");
  });
});

describe("departments", () => {
  it("covers every service, and lets a manager add another once", async () => {
    const names = (await call(boss, "GET", "/api/fitdesk/departments")).map((d: Json) => d.name);
    for (const n of ["Gym & Fitness", "Spa & Massage", "Dental Clinic", "Skin Care", "Counselling"]) assert.ok(names.includes(n), n);
    await call(boss, "POST", "/api/fitdesk/departments", { name: "Physiotherapy" });
    await call(boss, "POST", "/api/fitdesk/departments", { name: "physiotherapy" }, 409);
    const staff = await hire("Plain", "ordinary_staff");
    await call(staff, "POST", "/api/fitdesk/departments", { name: "Not allowed" }, 403);
  });
});

describe("a member from the desk to their trainer", () => {
  let desk: Person, coach: Person, member: string;
  before(async () => {
    [desk, coach] = [await hire("Desk", "receptionist"), await hire("Coach", "trainer")];
  });

  it("is registered, sold a plan, checked in and given a trainer, all on one record", async () => {
    const plan = await call(boss, "POST", "/api/fitdesk/plans", { name: "Monthly", priceKobo: 2_000_000, durationDays: 30 });
    member = (await call(desk, "POST", "/api/fitdesk/members", { firstName: "Ada", lastName: "Sample", phone: "08000000001" })).id;
    await call(desk, "POST", `/api/fitdesk/members/${member}/membership/cycles`, { planId: plan.id, amountPaidKobo: 2_000_000, method: "CASH", idempotencyKey: "workflow-sale-1" });
    await call(desk, "POST", "/api/fitdesk/attendance/punch", { patientId: member });
    await call(boss, "POST", `/api/fitdesk/members/${member}/trainer`, { trainerUserId: coach.id });
    const profile = await call(coach, "GET", `/api/fitdesk/members/${member}/profile`);
    assert.deepEqual([profile.trainer, profile.membership.status], ["Coach", "ACTIVE"]);
  });

  it("gives the coach the client's adherence, and the desk its summary", async () => {
    const [client] = await call(coach, "GET", "/api/fitdesk/trainers/me/clients");
    assert.deepEqual([client.remainingDays > 0, client.visitDays, client.completionPercent], [true, 1, null]);
    const summary = await call(desk, "GET", "/api/fitdesk/front-desk");
    assert.deepEqual([summary.checkInsToday, summary.inside, summary.activeMembers, summary.expiringSoon.length], [1, 1, 1, 0]);
    await call(coach, "GET", "/api/fitdesk/front-desk", undefined, 403);
  });

  it("records the new assessment measurements, and refuses a NIN that is not 11 digits", async () => {
    const a = await call(coach, "POST", `/api/fitdesk/members/${member}/assessments`);
    const put = (section: string, data: object, expect = 200) => call(coach, "PUT", `/api/fitdesk/assessments/${a.id}/sections/${section}`, { data }, expect);
    await put("session", { nin: "123" }, 400);
    await put("session", { nin: "12345678901", maritalStatus: "SINGLE" });
    await put("vitals", { waistCm: 80, hipCm: 100, spo2Percent: 98, temperatureC: 36.6 });
    await put("cardio", { test: "ROCKPORT_WALK", result: 15 });
    await put("summary", { summary: "Fit", retestDate: "2027-01-15" });
    assert.equal((await call(coach, "GET", `/api/fitdesk/assessments/${a.id}`)).sections.vitals.spo2Percent, 98);
  });

  it("keeps the starting and ending weight of a membership period", async () => {
    const [cycle] = (await call(desk, "GET", `/api/fitdesk/members/${member}/membership`)).cycles;
    await call(desk, "PUT", `/api/fitdesk/membership-cycles/${cycle.id}/weights`, { startWeightKg: 82.5 });
    await call(desk, "PUT", `/api/fitdesk/membership-cycles/${cycle.id}/weights`, { endWeightKg: 78 });
    const [after_] = (await call(desk, "GET", `/api/fitdesk/members/${member}/membership`)).cycles;
    assert.deepEqual([after_.startWeightKg, after_.endWeightKg], [82.5, 78]);
  });

  it("is given a member number, PIN and portal sign-in at registration, never on someone else's account", async () => {
    const made = await call(desk, "POST", "/api/fitdesk/members", { firstName: "Bola", lastName: "Sample", phone: "08000000002", email: "bola@example.test", portalLogin: true });
    assert.match(made.memberNumber, /^THM/);
    assert.ok(made.pin && made.portal.temporaryPassword);
    const signedIn = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ email: "bola@example.test", password: made.portal.temporaryPassword }) });
    const bola = { id: "bola", token: signedIn.headers.get("set-auth-token")! };
    assert.equal((await call(bola, "GET", "/api/fitdesk/me/overview")).profile.memberNumber, made.memberNumber);
    await call(desk, "POST", "/api/fitdesk/members", { firstName: "No", lastName: "Email", phone: "08000000003", portalLogin: true }, 400);
    const staffEmail = await call(desk, "POST", "/api/fitdesk/members", { firstName: "Cee", lastName: "Sample", phone: "08000000004", email: env.ADMIN_EMAIL, portalLogin: true });
    assert.ok(staffEmail.portalNote && !staffEmail.portal);
  });

  it("is released when the trainer changes to another role", async () => {
    const saved = await call(boss, "PUT", `/api/fitdesk/staff/${coach.id}`, { role: "dept_staff" });
    assert.equal(saved.releasedClients, 1);
    assert.equal((await call(boss, "GET", `/api/fitdesk/members/${member}/profile`)).trainer, null);
  });
});

describe("an equipment request from draft to complete", () => {
  it("is private while a draft, then goes to procurement and through every stage", async () => {
    const [buyer, clerk] = [await hire("Buyer", "procurement_reviewer"), await hire("Clerk", "ordinary_staff")];
    const departmentId = (await call(boss, "GET", "/api/fitdesk/departments"))[0].id;
    const { id, status } = await call(clerk, "POST", "/api/fitdesk/requests", { departmentId, type: "EQUIPMENT", title: "New bench", draft: true });
    const move = (who: Person, to: string, expect = 200) => call(who, "POST", `/api/fitdesk/requests/${id}/transition`, { to }, expect);
    assert.equal(status, "DRAFT");
    await call(buyer, "GET", `/api/fitdesk/requests/${id}`, undefined, 404);
    await move(boss, "SUBMITTED", 404);
    assert.ok(!(await inbox(boss, "all")).includes("New bench"), "a draft is nobody else's business");
    await move(clerk, "SUBMITTED");
    assert.deepEqual(await inbox(buyer, "inbox"), ["New bench"]);
    await move(buyer, "IN_REVIEW");
    assert.deepEqual(await inbox(buyer, "inbox"), ["New bench"], "still waiting for the decision");
    await move(clerk, "APPROVED", 403);
    for (const to of ["APPROVED", "IN_PROGRESS", "FULFILLED", "COMPLETED"]) await move(buyer, to);
  });
});

describe("staff who sign up from the shared link", () => {
  const trySignIn = (email: string) => fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ email, password: PASSWORD }) });
  const register = (email: string, expect = 201) => call({ id: "", token: "" }, "POST", "/api/fitdesk/staff/register", { name: "New Person", email, password: PASSWORD }, expect);
  const waiting = async () => (await call(boss, "GET", "/api/fitdesk/staff/requests")) as { id: string; email: string }[];

  it("cannot sign in until an administrator approves them", async () => {
    await register("joiner@example.test");
    const before = await trySignIn("joiner@example.test");
    assert.equal(before.status, 403);
    assert.equal(before.headers.get("set-auth-token"), null);
    assert.match((await before.json()).message, /waiting for an administrator/);

    const [asked] = await waiting();
    assert.equal(asked.email, "joiner@example.test");
    await call(boss, "PUT", `/api/fitdesk/staff/${asked.id}`, { role: "trainer" });
    assert.deepEqual(await waiting(), []);
    const me = await call({ id: asked.id, token: await signIn("joiner@example.test") }, "GET", "/api/fitdesk/me");
    assert.equal(me.role, "trainer");
    assert.deepEqual(me.pages, [], "a role alone opens nothing");
    await call(boss, "DELETE", `/api/fitdesk/staff/requests/${asked.id}`, undefined, 404);
  });

  it("are removed when declined, and only an administrator may decide", async () => {
    await register("stranger@example.test");
    await register("stranger@example.test", 409);
    const [asked] = await waiting();
    const other = await hire("Reception", "receptionist");
    await call(other, "DELETE", `/api/fitdesk/staff/requests/${asked.id}`, undefined, 403);
    await call(boss, "DELETE", `/api/fitdesk/staff/requests/${asked.id}`);
    assert.deepEqual(await waiting(), []);
    assert.equal((await trySignIn("stranger@example.test")).status, 401);
  });
});

describe("pages come from the department", () => {
  it("opens exactly the department's pages, and only a super admin can change who gets them", async () => {
    const person = await hire("Solo", "ordinary_staff");
    const manager = await hire("Manager", "gym_admin");
    const dept = (await call(boss, "POST", "/api/fitdesk/departments", { name: "Zz only stock" })).id;
    await call(manager, "PUT", `/api/fitdesk/departments/${dept}/pages`, { pages: ["inventory.view"] }, 403);
    await call(boss, "PUT", `/api/fitdesk/departments/${dept}/pages`, { pages: ["roles.manage"] }, 400);
    await call(boss, "PUT", `/api/fitdesk/departments/${dept}/pages`, { pages: ["inventory.view"] });
    await call(manager, "PUT", `/api/fitdesk/departments/${dept}/members/${manager.id}`, {}, 403);

    await call(boss, "DELETE", `/api/fitdesk/departments/${accessDepts.get("ordinary_staff")}/members/${person.id}`);
    await call(boss, "PUT", `/api/fitdesk/departments/${dept}/members/${person.id}`, {});
    assert.deepEqual((await call(person, "GET", "/api/fitdesk/me")).pages, ["inventory.view"]);
    await call(person, "GET", "/api/fitdesk/inventory");
    await call(person, "POST", "/api/fitdesk/departments", { name: "Not mine to add" }, 403);

    await call(boss, "DELETE", `/api/fitdesk/departments/${dept}/members/${person.id}`);
    assert.deepEqual((await call(person, "GET", "/api/fitdesk/me")).pages, []);
    await call(person, "GET", "/api/fitdesk/inventory", undefined, 403);
  });
});
