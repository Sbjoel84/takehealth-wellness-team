/**
 * Runs the real server against a real, empty Postgres database, with a stand-in for Paystack.
 *
 *   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/takehealth_test npm test
 *
 * Everything in that database is erased, so its name has to contain "test".
 */
import assert from "node:assert/strict";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB = process.env.TEST_DATABASE_URL ?? "";
if (!new URL(DB || "x://x/none").pathname.includes("test")) {
  throw new Error('Set TEST_DATABASE_URL to a database with "test" in its name. It will be erased.');
}
const PORT = 5077;
const PAY_PORT = 5078;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = "sk_test_only";
const env = {
  ...process.env,
  DATABASE_URL: DB,
  PORT: String(PORT),
  BETTER_AUTH_SECRET: "a-secret-used-only-in-tests-000000",
  BETTER_AUTH_URL: BASE,
  FRONTEND_URL: "http://localhost:8080",
  PAYSTACK_SECRET_KEY: SECRET,
  PAYSTACK_BASE_URL: `http://127.0.0.1:${PAY_PORT}`,
};
process.env.DATABASE_URL = DB;
const prisma = new PrismaClient();

/* ---------------- a stand-in for Paystack ---------------- */

const charges = new Map<string, { amount: number; status: string; currency: string }>();
let refuseRefunds = false;
let gateway: Server;
const startGateway = () =>
  new Promise<void>((ready) => {
    gateway = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const reply = (code: number, data: unknown, message = "ok") => {
          res.writeHead(code, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: code < 400, message, data }));
        };
        if (req.headers.authorization !== `Bearer ${SECRET}`) return reply(401, null, "Invalid key");
        const body = raw ? JSON.parse(raw) : {};
        if (req.url === "/transaction/initialize") {
          charges.set(body.reference, { amount: body.amount, status: "abandoned", currency: "NGN" });
          return reply(200, { authorization_url: `https://checkout.test/${body.reference}` });
        }
        if (req.url?.startsWith("/transaction/verify/")) {
          const c = charges.get(req.url.split("/").pop()!);
          return c ? reply(200, { id: 1, ...c }) : reply(404, null, "Unknown");
        }
        if (req.url === "/refund") {
          return refuseRefunds ? reply(400, null, "Not allowed") : reply(200, { id: 9, status: "pending" });
        }
        reply(404, null);
      });
    }).listen(PAY_PORT, ready);
  });

const webhook = (event: string, data: object, secret = SECRET) => {
  const raw = JSON.stringify({ event, data });
  return fetch(`${BASE}/api/webhooks/paystack`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": createHmac("sha512", secret).update(raw).digest("hex"),
    },
    body: raw,
  });
};

/* ---------------- talking to the server ---------------- */

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Origin: "takehealth://",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: Json = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  return { status: res.status, json };
}
/** Expects success and returns the body. */
async function ok(token: string | null, method: string, path: string, body?: unknown): Promise<Json> {
  const r = await call(token, method, path, body);
  assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}
async function fails(status: number, token: string | null, method: string, path: string, body?: unknown) {
  const r = await call(token, method, path, body);
  assert.equal(r.status, status, `${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

const PASSWORD = "long-enough-password";
const signIn = async (email: string) =>
  (await ok(null, "POST", "/api/auth/sign-in/email", { email, password: PASSWORD })).token as string;
const partner = async (name: string, email: string) =>
  (await ok(null, "POST", "/api/partner/account", { name, email, password: PASSWORD })).token as string;
const client = async (fullName: string, email: string) =>
  (await ok(null, "POST", "/api/app/register", { fullName, email, phone: "08030000000", password: PASSWORD, consent: true }))
    .token as string;

const PDF = Buffer.from("%PDF-1.4 test").toString("base64");
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const everyDay = Array.from({ length: 7 }, (_, day) => ({ day, open: "08:00", close: "12:00" }));
const AGREEMENT = { version: "2026-12", providerAgreement: "Terms", serviceLevelAgreement: "Service levels" };

async function uploadAll(token: string, base: string) {
  const { checklist } = await ok(token, "GET", base);
  for (const item of checklist.filter((i: Json) => i.kind !== "FIELD" && i.required)) {
    await ok(token, "POST", `${base}/documents`, {
      requirementKey: item.key,
      fileName: "file.pdf",
      mimeType: "application/pdf",
      data: PDF,
      ...(item.kind === "LICENCE" ? { licenceNumber: "L-1", expiresAt: inDays(200) } : {}),
    });
  }
}
async function verifyAll(base: string) {
  const { documents } = await ok(admin, "GET", base);
  for (const d of documents.filter((x: Json) => x.status === "PENDING")) {
    await ok(admin, "POST", `/api/admin/documents/${d.id}`, { status: "VERIFIED" });
  }
}

let server: ChildProcess;
let admin = "";
let staffAdmin = "";
let owner = "";
let rival = "";
let ada = "";
let bola = "";
const ids: Record<string, string> = {};

const details = (name: string, lat: number, lng: number) => ({
  name,
  registrationNumber: "RC1",
  categoryCode: "CLINIC",
  type: "Primary care clinic",
  ownershipType: "Private",
  ownerName: "Owner",
  contactName: "Contact",
  contactPhone: "08011111111",
  contactEmail: "private-contact@example.com",
  phone: "08022222222",
  address: "1 Test Road",
  city: "Yaba",
  lga: "Lagos Mainland",
  state: "Lagos",
  lat,
  lng,
  hours: everyDay,
  answers: { lead_practitioner: "Dr Test" },
  acceptsPlatform: true,
});

before(async () => {
  execSync("npx prisma db push --force-reset --skip-generate", {
    env,
    stdio: "pipe",
  });
  await startGateway();
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env, stdio: ["ignore", "pipe", "inherit"] });
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}/health`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error("The server did not start");
    await new Promise((r) => setTimeout(r, 250));
  }
  for (const [email, role] of [["admin@example.com", "ADMIN"], ["staff@example.com", "STAFF_ADMIN"]] as const) {
    await partner(role, email);
    await prisma.user.update({ where: { email }, data: { role } });
  }
  admin = await signIn("admin@example.com");
  staffAdmin = await signIn("staff@example.com");
  owner = await partner("Olu Owner", "owner@example.com");
  rival = await partner("Remi Rival", "rival@example.com");
  ada = await client("Ada Client", "ada@example.com");
  bola = await client("Bola Client", "bola@example.com");
});
after(async () => {
  server?.kill();
  gateway?.close();
  await prisma.$disconnect();
});

const listed = async (query = "") => (await ok(null, "GET", `/api/directory/facilities?${query}`)).data as Json[];

describe("registration and verification", () => {
  it("asks for different documents by category and state", async () => {
    const keys = async (q: string) =>
      (await ok(owner, "GET", `/api/partner/requirements?${q}`)).data.map((r: Json) => r.label) as string[];
    assert.ok((await keys("category=HOSPITAL&state=Lagos")).includes("HEFAMAA registration"));
    assert.ok(!(await keys("category=HOSPITAL&state=Kano")).includes("HEFAMAA registration"));
    assert.ok((await keys("category=HOSPITAL&state=Kano")).includes("State operating licence"));
    assert.ok(!(await keys("category=GYM&state=Lagos")).some((l) => /licence|HEFAMAA/i.test(l)));
  });

  it("keeps a client's email from being taken by a partner account", async () => {
    await ok(null, "POST", "/api/registrations", { fullName: "Web Client", email: "web@example.com", phone: "08000000000", password: PASSWORD });
    const r = await fails(409, null, "POST", "/api/partner/account", { name: "X", email: "WEB@example.com", password: PASSWORD });
    assert.equal(r.code, "REGISTRATION_EXISTS");
  });

  it("saves a draft, resumes it and says what is missing", async () => {
    ids.facility = (await ok(owner, "POST", "/api/partner/facilities", { name: "Yaba Clinic" })).id;
    await ok(owner, "PATCH", `/api/partner/facilities/${ids.facility}`, { state: "Lagos" });
    const draft = await ok(owner, "GET", `/api/partner/facilities/${ids.facility}`);
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.state, "Lagos");
    assert.ok(draft.missing.includes("Opening hours") && draft.missing.includes("CAC registration certificate"));
  });

  it("cannot be sent before an agreement exists, or while incomplete", async () => {
    const send = { agreementVersion: AGREEMENT.version, accepted: true };
    const path = `/api/partner/facilities/${ids.facility}/submit`;
    assert.equal((await fails(409, owner, "POST", path, send)).code, "NO_AGREEMENT");
    await fails(403, staffAdmin, "PUT", "/api/admin/settings/agreement", AGREEMENT);
    await ok(admin, "PUT", "/api/admin/settings/agreement", AGREEMENT);
    await fails(409, admin, "PUT", "/api/admin/settings/agreement", { ...AGREEMENT, providerAgreement: "Changed" });
    assert.equal((await fails(409, owner, "POST", path, send)).code, "INCOMPLETE");
  });

  it("checks uploaded files", async () => {
    const path = `/api/partner/facilities/${ids.facility}/documents`;
    await ok(owner, "PATCH", `/api/partner/facilities/${ids.facility}`, details("Yaba Clinic", 6.5095, 3.3711));
    const file = { requirementKey: "cac_certificate", fileName: "x.pdf", mimeType: "application/pdf", data: PDF };
    await fails(400, owner, "POST", path, { ...file, data: Buffer.from("<html>").toString("base64") });
    await fails(400, owner, "POST", path, { ...file, mimeType: "text/html" });
    await fails(400, owner, "POST", path, { ...file, requirementKey: "operating_licence" });
    await fails(400, owner, "POST", path, { ...file, requirementKey: "operating_licence", licenceNumber: "1", expiresAt: "2020-01-01" });
    const big = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5.1 * 1024 * 1024)]).toString("base64");
    await fails(413, owner, "POST", path, { ...file, data: big });
  });

  it("is submitted, reviewed and approved only once every document is verified", async () => {
    const base = `/api/partner/facilities/${ids.facility}`;
    ids.service = (await ok(owner, "POST", `${base}/services`, { name: "Consultation", priceKobo: 1_000_033, durationMinutes: 30 })).id;
    await uploadAll(owner, base);
    await ok(owner, "POST", `${base}/submit`, { agreementVersion: AGREEMENT.version, accepted: true });
    await fails(409, owner, "PATCH", base, { name: "Changed during review" });
    assert.equal((await listed()).length, 0);

    const decision = `/api/admin/facilities/${ids.facility}/decision`;
    await fails(403, owner, "POST", decision, { action: "APPROVE" });
    assert.equal((await fails(409, admin, "POST", decision, { action: "APPROVE" })).code, "NOT_VERIFIED");
    await fails(400, admin, "POST", decision, { action: "REQUEST_INFO" });
    await ok(admin, "POST", decision, { action: "REQUEST_INFO", message: "Send a clearer licence" });
    assert.equal((await ok(owner, "GET", base)).reviewMessage, "Send a clearer licence");
    await ok(owner, "POST", `${base}/submit`, { agreementVersion: AGREEMENT.version, accepted: true });
    await verifyAll(`/api/admin/facilities/${ids.facility}`);
    await ok(staffAdmin, "POST", decision, { action: "APPROVE" });
    assert.deepEqual((await listed()).map((f) => f.name), ["Yaba Clinic"]);
    const actions = (await ok(admin, "GET", `/api/admin/facilities/${ids.facility}`)).history.map((h: Json) => h.action);
    for (const a of ["FACILITY_CREATED", "DOCUMENT_UPLOADED", "DOCUMENT_VERIFIED", "FACILITY_APPROVE"]) assert.ok(actions.includes(a), a);
  });

  it("locks verified details once approved, but not everyday ones", async () => {
    const base = `/api/partner/facilities/${ids.facility}`;
    assert.equal((await fails(409, owner, "PATCH", base, { name: "Another name" })).code, "LOCKED");
    await ok(owner, "PATCH", base, { description: "Open every day" });
  });
});

describe("privacy", () => {
  it("shows the public nothing private", async () => {
    const f = await ok(null, "GET", `/api/directory/facilities/${ids.facility}`);
    const all = JSON.stringify(f);
    for (const secret of ["private-contact@example.com", "RC1", "Dr Test", "bankAccount", "adminNotes", "ownerName"]) {
      assert.ok(!all.includes(secret), secret);
    }
  });

  it("keeps facilities out of each other's records", async () => {
    const base = `/api/partner/facilities/${ids.facility}`;
    const doc = (await ok(owner, "GET", base)).checklist.find((i: Json) => i.document).document.id;
    for (const path of ["", "/services", "/bookings", "/finance", "/staff", "/insurance", "/subscription", `/documents/${doc}`]) {
      await fails(404, rival, "GET", base + path);
      await fails(401, null, "GET", base + path);
    }
    await fails(404, rival, "PATCH", base, { description: "x" });
    const mine = (await ok(rival, "POST", "/api/partner/facilities", { name: "Rival Clinic" })).id;
    ids.rival = mine;
    await fails(404, rival, "GET", `/api/partner/facilities/${mine}/documents/${doc}`);
    await fails(404, rival, "PATCH", `/api/partner/facilities/${mine}/services/${ids.service}`, { priceKobo: 1 });
    for (const path of ["/api/admin/facilities", `/api/admin/documents/${doc}`, "/api/admin/money/transactions", "/api/admin/audit"]) {
      await fails(403, owner, "GET", path);
    }
    const before = await prisma.auditLog.count({ where: { action: "DOCUMENT_VIEWED" } });
    await ok(owner, "GET", `${base}/documents/${doc}`);
    assert.equal(await prisma.auditLog.count({ where: { action: "DOCUMENT_VIEWED" } }), before + 1);
  });

  it("limits staff to the permissions they were given", async () => {
    const base = `/api/partner/facilities/${ids.facility}`;
    const desk = await partner("Dayo Desk", "desk@example.com");
    await ok(owner, "POST", `${base}/staff`, { email: "desk@example.com", permissions: ["BOOKINGS", "STAFF"] });
    await ok(desk, "GET", `${base}/bookings`);
    await fails(403, desk, "GET", `${base}/finance`);
    await fails(403, desk, "PATCH", base, { description: "x" });
    await fails(403, desk, "POST", `${base}/staff`, { email: "rival@example.com", permissions: ["FINANCE"] });
    const { data } = await ok(owner, "GET", `${base}/staff`);
    const self = data.find((s: Json) => s.user.email === "desk@example.com").id;
    await fails(403, desk, "PATCH", `${base}/staff/${self}`, { permissions: ["FINANCE"] });
    await ok(owner, "DELETE", `${base}/staff/${self}`);
    await fails(404, desk, "GET", `${base}/bookings`);
  });
});

describe("discovery", () => {
  it("finds facilities by name, place, category, service, distance and day, without signing in", async () => {
    const base = `/api/partner/facilities/${ids.rival}`;
    await ok(rival, "PATCH", base, { ...details("Ikeja Clinic", 6.6018, 3.3515), city: "Ikeja", lga: "Ikeja", hours: [{ day: 1, open: "09:00", close: "10:00" }] });
    await ok(rival, "POST", `${base}/services`, { name: "Eye test" });
    await uploadAll(rival, base);
    await ok(rival, "POST", `${base}/submit`, { agreementVersion: AGREEMENT.version, accepted: true });
    await verifyAll(`/api/admin/facilities/${ids.rival}`);
    await ok(admin, "POST", `/api/admin/facilities/${ids.rival}/decision`, { action: "APPROVE" });

    const names = async (q: string) => (await listed(q)).map((f) => f.name);
    assert.deepEqual(await names("q=yaba"), ["Yaba Clinic"]);
    assert.deepEqual(await names("place=ikeja"), ["Ikeja Clinic"]);
    assert.deepEqual(await names("category=GYM"), []);
    assert.deepEqual(await names("service=eye"), ["Ikeja Clinic"]);
    assert.deepEqual(await names("lat=6.60&lng=3.35"), ["Ikeja Clinic", "Yaba Clinic"]);
    assert.deepEqual(await names("lat=6.60&lng=3.35&radiusKm=5"), ["Ikeja Clinic"]);
    const tuesday = Array.from({ length: 7 }, (_, i) => inDays(i + 1)).find((d) => new Date(d).getUTCDay() === 2)!;
    assert.deepEqual(await names(`availableOn=${tuesday}`), ["Yaba Clinic"]);
    await fails(400, null, "GET", "/api/directory/facilities?radiusKm=5");
  });

  it("hides a facility the moment a licence runs out or it is suspended", async () => {
    const f = { where: { id: ids.rival } };
    await prisma.facility.update({ ...f, data: { licenceValidUntil: new Date(Date.now() - 1000) } });
    await fails(404, null, "GET", `/api/directory/facilities/${ids.rival}`);
    await prisma.facility.update({ ...f, data: { licenceValidUntil: new Date(Date.now() + 1e9) } });
    const decision = `/api/admin/facilities/${ids.rival}/decision`;
    await ok(admin, "POST", decision, { action: "SUSPEND", message: "Complaint" });
    await fails(404, null, "GET", `/api/directory/facilities/${ids.rival}`);
    await ok(admin, "POST", decision, { action: "REACTIVATE" });
    await ok(null, "GET", `/api/directory/facilities/${ids.rival}`);
  });
});

const slots = async (n: number) =>
  (await ok(null, "GET", `/api/directory/facilities/${ids.facility}/slots?date=${inDays(n)}&serviceId=${ids.service}`)).data as string[];
const bookingBody = (scheduledAt: string, paymentMethod = "DIRECT") => ({
  facilityId: ids.facility,
  serviceId: ids.service,
  scheduledAt,
  paymentMethod,
  phone: "08030000000",
});

describe("booking and paying at the facility", () => {
  it("gives the last place to one person only", async () => {
    const [first] = await slots(3);
    const results = await Promise.all([
      call(ada, "POST", "/api/client/bookings", bookingBody(first!)),
      call(bola, "POST", "/api/client/bookings", bookingBody(first!)),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.ok(!(await slots(3)).includes(first!));
    const won = results.findIndex((r) => r.status === 201);
    ids.direct = results[won]!.json.id;
    ids.directToken = [ada, bola][won]!;
    await fails(401, null, "POST", "/api/client/bookings", bookingBody(first!));
    await fails(409, ada, "POST", "/api/client/bookings", bookingBody(`${inDays(3)}T23:00:00+01:00`));
  });

  it("records a direct payment without commission or a balance", async () => {
    const base = `/api/partner/facilities/${ids.facility}`;
    const mine = ids.directToken!;
    await fails(404, mine === ada ? bola : ada, "POST", `/api/client/bookings/${ids.direct}/cancel`, {});
    await ok(owner, "POST", `${base}/bookings/${ids.direct}/status`, { action: "CONFIRM" });
    await ok(owner, "POST", `${base}/bookings/${ids.direct}/direct-payment`, { amountKobo: 1_000_033 });
    await fails(409, owner, "POST", `${base}/bookings/${ids.direct}/direct-payment`, { amountKobo: 1_000_033 });
    const finance = await ok(owner, "GET", `${base}/finance`);
    assert.equal(finance.owedKobo, 0);
    assert.equal(finance.transactions[0].method, "DIRECT");
    const [receipt] = (await ok(mine, "GET", "/api/client/payments")).data;
    assert.equal(receipt.status, "SUCCESS");
    assert.ok(receipt.receiptNumber);
  });

  it("appears in the existing admin list, portal and app feed", async () => {
    const list = await ok(admin, "GET", "/api/appointments");
    assert.ok(list.data.some((a: Json) => a.id === ids.direct && a.provider.name === "Yaba Clinic"));
    const mine = await ok(ids.directToken!, "GET", "/api/me/appointments");
    assert.equal(mine.data[0].provider.name, "Yaba Clinic");
    const state = await ok(ids.directToken!, "GET", "/api/app/state");
    assert.ok(state.activity.some((a: Json) => a.type === "APPOINTMENT_CONFIRMED"));
  });

  it("completes the client record when their registration is approved later", async () => {
    const before = await prisma.patient.findFirstOrThrow({ where: { email: "ada@example.com" } }).catch(() => null);
    const reg = await prisma.clientRegistration.findFirstOrThrow({ where: { email: "ada@example.com" } });
    await ok(admin, "POST", `/api/registrations/${reg.id}/approve`, {});
    const after = await prisma.patient.findMany({ where: { email: "ada@example.com" } });
    assert.equal(after.length, 1);
    assert.equal(after[0]!.status, "ACTIVE");
    if (before) assert.equal(after[0]!.id, before.id);
  });
});

describe("paying through TakeHealth", () => {
  const finance = () => ok(owner, "GET", `/api/partner/facilities/${ids.facility}/finance`);
  const pay = async (token: string, day: number) => {
    const [slot] = await slots(day);
    const booking = await ok(token, "POST", "/api/client/bookings", bookingBody(slot!, "PLATFORM"));
    const payment = await ok(token, "POST", `/api/client/bookings/${booking.id}/pay`, {});
    return { booking: booking.id as string, ref: payment.reference as string };
  };
  const transactionId = async (reference: string) => (await prisma.transaction.findUniqueOrThrow({ where: { reference } })).id;

  it("is offered only once a commission is agreed", async () => {
    const [slot] = await slots(4);
    const r = await fails(409, ada, "POST", "/api/client/bookings", bookingBody(slot!, "PLATFORM"));
    assert.equal(r.code, "PAYMENT_METHOD");
    const rule = { purpose: "APPOINTMENT", percentBps: 2000, fixedKobo: 0 };
    await fails(403, staffAdmin, "POST", "/api/admin/money/commission", rule);
    await ok(admin, "POST", "/api/admin/money/commission", rule);
    await ok(admin, "POST", "/api/admin/money/commission", { ...rule, percentBps: 1000, facilityId: ids.facility });
  });

  it("does not believe the client, a forged webhook, or a wrong amount", async () => {
    const { booking, ref } = await pay(ada, 4);
    assert.equal((await ok(ada, "POST", `/api/client/payments/${ref}/verify`)).status, "PENDING");
    await fails(404, bola, "POST", `/api/client/payments/${ref}/verify`);
    await fails(409, owner, "POST", `/api/partner/facilities/${ids.facility}/bookings/${booking}/status`, { action: "CONFIRM" });
    assert.equal((await webhook("charge.success", { reference: ref, amount: 1_000_033 }, "wrong")).status, 401);
    // Properly signed, but the provider itself says it is not paid.
    assert.equal((await webhook("charge.success", { reference: ref, amount: 1_000_033 })).status, 200);
    assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { reference: ref } })).status, "PENDING");
    charges.set(ref, { amount: 100, status: "success", currency: "NGN" });
    assert.equal((await ok(ada, "POST", `/api/client/payments/${ref}/verify`)).status, "MISMATCH");
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: booking } })).paymentStatus, "UNPAID");
    assert.equal((await finance()).owedKobo, 0);
  });

  it("applies a payment once, using the facility's own commission", async () => {
    const { booking, ref } = await pay(ada, 5);
    const again = await ok(ada, "POST", `/api/client/bookings/${booking}/pay`, {});
    assert.equal(again.reference, ref, "reopens the same payment");
    charges.get(ref)!.status = "success";
    await Promise.all([
      ok(ada, "POST", `/api/client/payments/${ref}/verify`),
      webhook("charge.success", { reference: ref, amount: 1_000_033, n: 1 }),
      webhook("charge.success", { reference: ref, amount: 1_000_033, n: 2 }),
      ok(ada, "POST", `/api/client/payments/${ref}/verify`),
    ]);
    const t = await prisma.transaction.findUniqueOrThrow({ where: { reference: ref }, include: { ledger: true } });
    assert.equal(t.commissionKobo, 100_003);
    assert.equal(t.payableKobo, 900_030);
    assert.equal(t.ledger.length, 2);
    assert.equal((await finance()).owedKobo, 900_030);
    ids.paid = t.id;
    ids.paidRef = ref;
    ids.paidBooking = booking;
    await ok(owner, "POST", `/api/partner/facilities/${ids.facility}/bookings/${booking}/status`, { action: "CONFIRM" });
    const view = JSON.stringify(await ok(ada, "GET", `/api/client/payments/${ref}`));
    assert.ok(!view.includes("commission"));
  });

  it("refunds in parts without losing a kobo, and undoes a refused refund", async () => {
    const path = `/api/admin/money/transactions/${ids.paid}/refund`;
    await fails(403, staffAdmin, "POST", path, { amountKobo: 1, reason: "x" });
    refuseRefunds = true;
    await fails(502, admin, "POST", path, { amountKobo: 333_333, reason: "Test" });
    assert.equal((await finance()).owedKobo, 900_030);
    refuseRefunds = false;
    for (const amountKobo of [333_333, 333_333]) {
      await ok(admin, "POST", path, { amountKobo, reason: "Part" });
      await webhook("refund.processed", { transaction_reference: ids.paidRef, amount: amountKobo, n: Math.random() });
    }
    await fails(409, admin, "POST", path, { amountKobo: 333_368, reason: "Too much" });
    await ok(admin, "POST", path, { amountKobo: 333_367, reason: "Rest" });
    assert.equal((await finance()).owedKobo, 0);
    const t = await prisma.transaction.findUniqueOrThrow({ where: { id: ids.paid } });
    assert.equal(t.status, "REFUNDED");
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: ids.paidBooking } })).paymentStatus, "REFUNDED");
  });

  it("flags a visit cancelled after payment", async () => {
    const { booking, ref } = await pay(bola, 6);
    charges.get(ref)!.status = "success";
    await webhook("charge.success", { reference: ref });
    const r = await ok(bola, "POST", `/api/client/bookings/${booking}/cancel`, {});
    assert.equal(r.refundReview, true);
    const { data } = await ok(admin, "GET", "/api/admin/money/transactions?attention=true");
    assert.ok(data.some((t: Json) => t.reference === ref));
    await ok(admin, "POST", `/api/admin/money/transactions/${await transactionId(ref)}/reverse`, { reason: "Dispute lost" });
    assert.equal((await finance()).owedKobo, 0);
  });

  it("settles what is owed once, then reconciles to zero differences", async () => {
    const { ref } = await pay(bola, 7);
    charges.get(ref)!.status = "success";
    await webhook("charge.success", { reference: ref });
    const payee = { facilityId: ids.facility };
    await fails(409, admin, "POST", "/api/admin/money/settlements", payee); // no bank details yet
    await ok(owner, "PUT", `/api/partner/facilities/${ids.facility}/bank`, { bankName: "Test Bank", bankAccountName: "Yaba Clinic", bankAccountNumber: "0123456789" });
    const seen = JSON.stringify(await ok(owner, "GET", `/api/partner/facilities/${ids.facility}`));
    assert.ok(!seen.includes("0123456789") && seen.includes("6789"));

    const results = await Promise.all([1, 2].map(() => call(admin, "POST", "/api/admin/money/settlements", payee)));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const s = results.find((r) => r.status === 201)!.json;
    assert.equal(s.amountKobo, 900_030);
    await ok(admin, "POST", `/api/admin/money/settlements/${s.id}`, { status: "CANCELLED" });
    assert.equal((await finance()).owedKobo, 900_030);
    const next = await ok(admin, "POST", "/api/admin/money/settlements", payee);
    await fails(400, admin, "POST", `/api/admin/money/settlements/${next.id}`, { status: "PAID" });
    await ok(admin, "POST", `/api/admin/money/settlements/${next.id}`, { status: "PAID", bankReference: "BANK-1" });
    assert.equal((await finance()).owedKobo, 0);
    const report = await ok(admin, "GET", "/api/admin/money/reconciliation");
    assert.deepEqual(report.outOfBalance, []);
    assert.equal(report.owedNowKobo, 0);
  });

  it("gives an unpaid booking's time back", async () => {
    const { booking } = await pay(ada, 8);
    const b = await prisma.appointment.findUniqueOrThrow({ where: { id: booking } });
    assert.ok(!(await slots(8)).includes(b.scheduledAt.toISOString()));
    await prisma.appointment.update({ where: { id: booking }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    assert.ok((await slots(8)).includes(b.scheduledAt.toISOString()));
  });
});

describe("paying by bank transfer", () => {
  // The same database, served without a payment provider's key, as on the live site.
  let noGateway: ChildProcess;
  const URL2 = "http://127.0.0.1:5079";
  const at = async (status: number, token: string, method: string, path: string, body?: unknown): Promise<Json> => {
    const res = await fetch(URL2 + path, {
      method,
      headers: { Origin: "takehealth://", "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: Json = await res.json();
    assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(json)}`);
    return json;
  };
  const receipt = { fileName: "receipt.pdf", mimeType: "application/pdf", data: PDF };
  const start = async (token: string, day: number) => {
    const [slot] = await slots(day);
    const booking = await at(201, token, "POST", "/api/client/bookings", bookingBody(slot!, "PLATFORM"));
    const payment = await at(200, token, "POST", `/api/client/bookings/${booking.id}/pay`, {});
    const { id } = await prisma.transaction.findUniqueOrThrow({ where: { reference: payment.reference } });
    return { booking, payment, slot: slot!, pay: `/api/client/payments/${payment.reference}`, admin: `/api/admin/money/transactions/${id}` };
  };

  before(async () => {
    noGateway = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      env: { ...env, PORT: "5079", PAYSTACK_SECRET_KEY: "" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    for (let i = 0; !(await fetch(`${URL2}/health`).then((r) => r.ok, () => false)); i++) {
      if (i > 120) throw new Error("The server did not start");
      await new Promise((r) => setTimeout(r, 250));
    }
  });
  after(() => void noGateway?.kill());

  it("shows the account, takes a receipt, and is paid only once an administrator confirms the money", async () => {
    const owedBefore = (await ok(owner, "GET", `/api/partner/facilities/${ids.facility}/finance`)).owedKobo;
    const t = await start(ada, 9);
    assert.equal(t.payment.status, "PENDING");
    assert.equal(t.payment.checkoutUrl, null);
    assert.match(t.payment.transfer.accountNumber, /^\d{10}$/);
    assert.equal((await at(200, ada, "POST", `/api/client/bookings/${t.booking.id}/pay`, {})).reference, t.payment.reference);

    await at(400, ada, "POST", `${t.pay}/receipt`, { ...receipt, mimeType: "text/html" });
    await at(404, bola, "POST", `${t.pay}/receipt`, receipt);
    const sent = await at(200, ada, "POST", `${t.pay}/receipt`, receipt);
    assert.equal(sent.status, "PENDING");
    assert.ok(sent.transfer.proofSentAt);
    assert.equal((await at(200, ada, "POST", `${t.pay}/verify`, {})).status, "PENDING", "a receipt is not a payment");
    const mine = (await at(200, ada, "GET", "/api/client/bookings")).data.find((b: Json) => b.id === t.booking.id);
    assert.equal(mine.checkingPayment, true);
    const waiting = await at(200, admin, "GET", "/api/admin/money/transactions?attention=true");
    assert.ok(waiting.data.some((x: Json) => x.reference === t.payment.reference));

    // Only staff see the receipt, and only an ADMIN can say the money came.
    assert.equal((await fetch(`${URL2}${t.admin}/receipt`, { headers: { Authorization: `Bearer ${ada}` } })).status, 403);
    const file = await fetch(`${URL2}${t.admin}/receipt`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(Buffer.from(await file.arrayBuffer()).toString("base64"), PDF);
    const money = { amountKobo: 1_000_033, bankReference: "FBN-1" };
    await at(403, staffAdmin, "POST", `${t.admin}/received`, money);
    await at(403, ada, "POST", `${t.admin}/received`, money);
    const both = await Promise.all([1, 2].map(() =>
      fetch(`${URL2}${t.admin}/received`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin}` }, body: JSON.stringify(money) })));
    assert.ok(both.some((r) => r.status === 200));
    const paid = await at(200, ada, "GET", t.pay);
    assert.equal(paid.status, "SUCCESS");
    assert.ok(paid.receiptNumber && paid.byTransfer);
    assert.equal(paid.transfer, null);
    assert.equal(await prisma.ledgerEntry.count({ where: { transaction: { reference: t.payment.reference } } }), 2);
    assert.equal((await ok(owner, "GET", `/api/partner/facilities/${ids.facility}/finance`)).owedKobo - owedBefore, 900_030);

    // One bank transfer can't pay for two things.
    const other = await start(bola, 9);
    assert.equal((await at(409, admin, "POST", `${other.admin}/received`, money)).code, "REFERENCE_USED");

    await at(400, admin, "POST", `${t.admin}/refund`, { amountKobo: 1_000_033, reason: "Asked" });
    await at(200, admin, "POST", `${t.admin}/refund`, { amountKobo: 1_000_033, reason: "Asked", bankReference: "FBN-BACK" });
    assert.equal((await at(200, ada, "GET", t.pay)).status, "REFUNDED");
    assert.deepEqual((await at(200, admin, "GET", "/api/admin/money/reconciliation")).outOfBalance, []);
  });

  it("lets a declined or short transfer be put right", async () => {
    const t = await start(ada, 10);
    await at(200, ada, "POST", `${t.pay}/receipt`, receipt);
    await at(200, admin, "POST", `${t.admin}/decline`, { reason: "The money hasn't arrived." });
    const declined = await at(200, ada, "POST", `/api/client/bookings/${t.booking.id}/pay`, {});
    assert.equal(declined.reference, t.payment.reference);
    assert.equal(declined.transfer.declinedBecause, "The money hasn't arrived.");
    await at(200, ada, "POST", `${t.pay}/receipt`, receipt);
    const short = await at(200, admin, "POST", `${t.admin}/received`, { amountKobo: 500_000, bankReference: "FBN-2" });
    assert.equal(short.status, "MISMATCH");
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: t.booking.id } })).paymentStatus, "UNPAID");
    assert.equal((await at(200, admin, "POST", `${t.admin}/received`, { amountKobo: 1_000_033, bankReference: "FBN-2" })).status, "SUCCESS");
    const saved = await prisma.transaction.findUniqueOrThrow({ where: { reference: t.payment.reference } });
    assert.equal(saved.attention, null);
    await at(409, ada, "POST", `${t.pay}/receipt`, receipt);
  });

  it("keeps the time while a receipt is checked, and flags one that arrives too late", async () => {
    const t = await start(ada, 11);
    const old = { createdAt: new Date(Date.now() - 31 * 60_000) };
    await prisma.appointment.update({ where: { id: t.booking.id }, data: old });
    assert.ok((await slots(11)).includes(t.slot), "free again when nothing was sent");
    await at(200, ada, "POST", `${t.pay}/receipt`, receipt);
    assert.ok(!(await slots(11)).includes(t.slot));

    const late = await start(bola, 12);
    await prisma.appointment.update({ where: { id: late.booking.id }, data: old });
    await at(201, ada, "POST", "/api/client/bookings", bookingBody(late.slot, "DIRECT"));
    await at(200, admin, "POST", `${late.admin}/received`, { amountKobo: 1_000_033, bankReference: "FBN-3" });
    const saved = await prisma.transaction.findUniqueOrThrow({ where: { reference: late.payment.reference } });
    assert.match(saved.attention ?? "", /no longer free/);
  });

  it("starts a plan once its transfer is confirmed, and asks for one transfer only", async () => {
    const [basic] = (await at(200, admin, "GET", "/api/admin/money/plans")).plans.filter((p: Json) => p.code === "BASIC" && p.audience === "CLIENT");
    await ok(admin, "PUT", `/api/admin/money/plans/${basic.id}`, {
      name: basic.name, active: true, graceDays: 3, reminderDays: 5, entitlements: [], prices: [{ cycle: "MONTHLY", amountKobo: 100_000 }],
    });
    const cleo = await client("Cleo Client", "cleo@example.com");
    const buy = async () => (await at(200, cleo, "POST", "/api/client/subscription", { planId: basic.id, cycle: "MONTHLY" })).payment;
    const payment = await buy();
    assert.equal((await buy()).reference, payment.reference);
    await at(200, cleo, "POST", `/api/client/payments/${payment.reference}/receipt`, receipt);
    assert.equal((await buy()).reference, payment.reference);
    assert.equal((await at(200, cleo, "GET", "/api/client/subscription")).subscription, null);
    const { id } = await prisma.transaction.findUniqueOrThrow({ where: { reference: payment.reference } });
    await at(200, admin, "POST", `/api/admin/money/transactions/${id}/received`, { amountKobo: 100_000, bankReference: "FBN-4" });
    assert.equal((await at(200, cleo, "GET", "/api/client/subscription")).subscription.status, "ACTIVE");
    await prisma.planPrice.deleteMany({ where: { planId: basic.id } });
  });
});

describe("subscriptions", () => {
  const plans = async (audience: string) => (await ok(null, "GET", `/api/directory/plans?audience=${audience}`)).data as Json[];
  const price = (plan: Json, monthly: number, extra = {}) =>
    ok(admin, "PUT", `/api/admin/money/plans/${plan.id}`, {
      name: plan.name,
      active: true,
      graceDays: 3,
      reminderDays: 5,
      entitlements: [],
      prices: [{ cycle: "MONTHLY", amountKobo: monthly }, { cycle: "ANNUAL", amountKobo: monthly * 10 }],
      ...extra,
    });
  const complete = async (token: string, body: object) => {
    const { payment, quote } = await ok(token, "POST", "/api/client/subscription", body);
    if (payment?.status === "PENDING") {
      charges.get(payment.reference)!.status = "success";
      await ok(token, "POST", `/api/client/payments/${payment.reference}/verify`);
    }
    return quote;
  };
  const current = async (token: string) => (await ok(token, "GET", "/api/client/subscription")).subscription;

  it("sells nothing until an administrator sets a price", async () => {
    const [basic, premium] = await plans("CLIENT");
    assert.deepEqual((await plans("CLIENT")).map((p) => p.code), ["BASIC", "PREMIUM", "ELITE", "ENTERPRISE"]);
    assert.equal((await fails(409, ada, "POST", "/api/client/subscription", { planId: basic.id, cycle: "MONTHLY" })).code, "NO_PRICE");
    await fails(403, staffAdmin, "PUT", `/api/admin/money/plans/${basic.id}`, {});
    await price(basic, 100_000);
    await price(premium, 300_000);
  });

  it("activates after payment, upgrades with credit, and delays a downgrade", async () => {
    const [basic, premium] = await plans("CLIENT");
    const started = await ok(ada, "POST", "/api/client/subscription", { planId: basic.id, cycle: "MONTHLY" });
    assert.equal(await current(ada), null, "nothing before payment");
    charges.get(started.payment.reference)!.status = "success";
    await webhook("charge.success", { reference: started.payment.reference });
    assert.equal((await current(ada)).plan.code, "BASIC");

    const q = await ok(ada, "POST", "/api/client/subscription/quote", { planId: premium.id, cycle: "MONTHLY" });
    assert.equal(q.kind, "UPGRADE");
    assert.ok(q.creditKobo > 99_000 && q.creditKobo <= 100_000);
    await complete(ada, { planId: premium.id, cycle: "MONTHLY" });
    assert.equal((await current(ada)).plan.code, "PREMIUM");

    const down = await ok(ada, "POST", "/api/client/subscription", { planId: basic.id, cycle: "MONTHLY" });
    assert.equal(down.quote.kind, "CHANGE_AT_RENEWAL");
    assert.equal(down.payment, null);
    const s = await current(ada);
    assert.equal(s.plan.code, "PREMIUM");
    assert.equal(s.nextPlan.name, "Basic");
    await complete(ada, { planId: basic.id, cycle: "MONTHLY" });
    const renewed = await current(ada);
    assert.equal(renewed.plan.code, "BASIC");
    assert.equal(renewed.nextPlan, null);
    assert.ok(new Date(renewed.currentPeriodEnd) > new Date(s.currentPeriodEnd));
  });

  it("reminds, then moves through grace to expiry", async () => {
    const s = await current(ada);
    const set = (end: number, grace: number) =>
      prisma.subscription.update({
        where: { id: s.id },
        data: { currentPeriodEnd: new Date(Date.now() + end), graceEndsAt: new Date(Date.now() + grace), remindedAt: null },
      });
    await set(86_400_000, 4 * 86_400_000);
    assert.equal((await ok(admin, "POST", "/api/admin/money/jobs/run")).renewalReminders, 1);
    assert.equal((await ok(admin, "POST", "/api/admin/money/jobs/run")).renewalReminders, 0);
    await set(-1000, 86_400_000);
    assert.equal((await current(ada)).status, "GRACE");
    await set(-2000, -1000);
    assert.equal(await current(ada), null);
  });

  it("applies discounts within their limit, and free plans need no payment", async () => {
    const [basic] = await plans("CLIENT");
    await ok(admin, "POST", "/api/admin/money/discounts", { code: "welcome", percentBps: 10_000, maxUses: 1 });
    const { payment } = await ok(ada, "POST", "/api/client/subscription", { planId: basic.id, cycle: "MONTHLY", discountCode: "WELCOME" });
    assert.equal(payment.method, "FREE");
    assert.equal((await current(ada)).status, "ACTIVE");
    const r = await fails(400, bola, "POST", "/api/client/subscription/quote", { planId: basic.id, cycle: "MONTHLY", discountCode: "WELCOME" });
    assert.equal(r.code, "BAD_DISCOUNT");
  });

  it("enforces plan limits and lets an administrator grant a plan", async () => {
    const [basic, , elite] = await plans("FACILITY");
    const limit = (n: number) => ({ entitlements: [{ key: "max_branches", label: "Branches", limit: n }] });
    await price(basic, 500_000, limit(0));
    await price(elite, 900_000, limit(1));
    const branch = { name: "Yaba Clinic Surulere", parentId: ids.facility };
    assert.equal((await fails(403, owner, "POST", "/api/partner/facilities", branch)).code, "PLAN_LIMIT");
    await ok(admin, "POST", "/api/admin/money/subscriptions/grant", {
      facilityId: ids.facility,
      planId: elite.id,
      cycle: "ANNUAL",
      endsAt: new Date(Date.now() + 1e10).toISOString(),
      reason: "Pilot partner",
    });
    const made = await ok(owner, "POST", "/api/partner/facilities", branch);
    assert.equal(made.status, "DRAFT");
    assert.equal(made.categoryCode, "CLINIC");
    await fails(403, owner, "POST", "/api/partner/facilities", { ...branch, name: "Second" });
    await fails(404, rival, "POST", "/api/partner/facilities", branch);
  });
});

describe("insurance and merchants", () => {
  const register = async (token: string, kind: string, name: string) => {
    const { id } = await ok(token, "POST", "/api/partner/organisations", { kind, name });
    const base = `/api/partner/organisations/${id}`;
    await ok(token, "PATCH", base, { registrationNumber: "RC9", contactName: "C", contactPhone: "080", contactEmail: "c@example.com", address: "2 Road", state: "Lagos" });
    await uploadAll(token, base);
    await ok(token, "POST", `${base}/submit`, { agreementVersion: AGREEMENT.version, accepted: true });
    return { id: id as string, base };
  };
  const approve = async (id: string) => {
    await verifyAll(`/api/admin/organisations/${id}`);
    await ok(admin, "POST", `/api/admin/organisations/${id}/decision`, { action: "APPROVE" });
  };

  it("registers an HMO, and shows accreditation only with evidence", async () => {
    const hmo = await partner("Hana HMO", "hmo@example.com");
    const { id, base } = await register(hmo, "HMO", "Test HMO");
    assert.equal((await fails(403, hmo, "GET", `${base}/insurance`)).code, "NOT_APPROVED");
    assert.equal((await ok(null, "GET", "/api/directory/insurers")).data.length, 0);
    await approve(id);
    await ok(hmo, "POST", `${base}/plans`, { name: "Family", coverage: ["Consultation"] });
    await fails(404, rival, "GET", `${base}/insurance`);

    await ok(owner, "POST", `/api/partner/facilities/${ids.facility}/networks`, { partnerId: id, accreditationNumber: "ACC-1" });
    const insurers = async () => (await ok(null, "GET", `/api/directory/facilities/${ids.facility}`)).insurers;
    assert.deepEqual(await insurers(), []);
    const { networks } = await ok(hmo, "GET", `${base}/insurance`);
    await fails(400, hmo, "POST", `${base}/networks/${networks[0].id}`, { status: "VERIFIED" });
    await ok(hmo, "POST", `${base}/networks/${networks[0].id}`, { status: "VERIFIED", evidence: "Letter of 1 Dec 2026" });
    assert.deepEqual((await insurers()).map((i: Json) => i.name), ["Test HMO"]);

    const mine = ids.directToken!;
    const own = await ok(mine, "PUT", "/api/client/insurance", { partnerId: id, memberNumber: "M1", holderName: "Client" });
    const check = await ok(mine, "POST", `/api/client/insurance/${own.id}/eligibility`, { facilityId: ids.facility, service: "Consultation" });
    const answer = { status: "ELIGIBLE" };
    await fails(409, hmo, "POST", `${base}/eligibility/${check.id}`, answer);
    await ok(hmo, "POST", `${base}/members/${own.id}`, { status: "VERIFIED" });
    await ok(hmo, "POST", `${base}/eligibility/${check.id}`, answer);

    const claim = { bookingId: ids.direct, amountKobo: 500_000 };
    await fails(409, owner, "POST", `/api/partner/facilities/${ids.facility}/claims`, claim);
    await prisma.appointment.update({ where: { id: ids.direct }, data: { scheduledAt: new Date(Date.now() - 1e7) } });
    await ok(owner, "POST", `/api/partner/facilities/${ids.facility}/bookings/${ids.direct}/status`, { action: "COMPLETE" });
    const made = await ok(owner, "POST", `/api/partner/facilities/${ids.facility}/claims`, claim);
    await fails(409, owner, "POST", `/api/partner/facilities/${ids.facility}/claims`, claim);
    await fails(409, hmo, "POST", `${base}/claims/${made.id}`, { status: "PAID" });
    await ok(hmo, "POST", `${base}/claims/${made.id}`, { status: "APPROVED", approvedKobo: 400_000 });
    const { report } = await ok(hmo, "GET", `${base}/insurance`);
    assert.deepEqual(report, [{ status: "APPROVED", count: 1, claimedKobo: 500_000, approvedKobo: 400_000 }]);
  });

  it("registers a merchant, checks products, and takes an order", async () => {
    const shop = await partner("Musa Merchant", "shop@example.com");
    const { id, base } = await register(shop, "MERCHANT", "Test Medical Supplies");
    await approve(id);
    const product = await ok(shop, "POST", `${base}/products`, { name: "BP monitor", category: "MEDICAL_EQUIPMENT", priceKobo: 2_500_000, stock: 2 });
    const shown = async () => (await ok(null, "GET", "/api/directory/products")).data.length;
    assert.equal(await shown(), 0);
    await ok(admin, "POST", `/api/admin/products/${product.id}`, { status: "ACTIVE" });
    assert.equal(await shown(), 1);

    const order = { items: [{ productId: product.id, quantity: 2 }], deliveryName: "Ada", deliveryPhone: "08030000000", deliveryAddress: "3 Road" };
    await fails(503, ada, "POST", "/api/client/orders", order);
    await ok(admin, "POST", "/api/admin/money/commission", { purpose: "PRODUCT_ORDER", percentBps: 500, fixedKobo: 10_000 });
    await fails(409, ada, "POST", "/api/client/orders", { ...order, items: [{ productId: product.id, quantity: 3 }] });
    const made = await ok(ada, "POST", "/api/client/orders", order);
    const { reference } = await ok(ada, "POST", `/api/client/orders/${made.id}/pay`, {});
    charges.get(reference)!.status = "success";
    await webhook("charge.success", { reference });
    const { orders, owedKobo, products } = await ok(shop, "GET", `${base}/shop`);
    assert.equal(orders[0].status, "PAID");
    assert.equal(owedKobo, 5_000_000 - 260_000);
    assert.equal(products[0].stock, 0);
    await fails(409, shop, "POST", `${base}/orders/${made.id}`, { status: "DELIVERED" });
    await ok(shop, "POST", `${base}/orders/${made.id}`, { status: "SHIPPED" });
    assert.deepEqual((await ok(admin, "GET", "/api/admin/money/reconciliation")).outOfBalance, []);
  });
});

describe("one set of data for the website and the app", () => {
  const registration = {
    fullName: "Wale Web",
    email: "wale@example.com",
    phone: "08031234567",
    dateOfBirth: "1990-04-02",
    gender: "male",
    address: "A".repeat(250),
    emergencyContact: "Tola Web",
    emergencyPhone: "08039999999",
    allergies: "Penicillin, Peanuts",
    medicalHistory: "Asthma",
    preferredTimes: "Weekday mornings",
    password: PASSWORD,
  };
  let wale = "";
  let patientId = "";
  let providerId = "";
  const state = () => ok(wale, "GET", "/api/app/state");

  it("gives the app what a person told the website, in sizes it can send back", async () => {
    const { data } = await ok(null, "POST", "/api/registrations", registration);
    patientId = (await ok(admin, "POST", `/api/registrations/${data.id}/approve`, {})).patient.id;
    wale = await signIn("wale@example.com");
    const { record, registration: reg } = await state();
    assert.equal(reg.status, "APPROVED");
    assert.deepEqual(record.profile, {
      phone: "08031234567",
      dateOfBirth: "1990-04-02",
      gender: "male",
      area: "A".repeat(200),
      emergencyContactName: "Tola Web",
      emergencyContactPhone: "08039999999",
    });
    assert.equal(record.appointmentTimes, "Weekday mornings");
    assert.deepEqual(record.allergies, ["Penicillin", "Peanuts"]);
    assert.deepEqual(record.history, ["Asthma"]);
  });

  it("shows visits arranged on the website in the app, to that person only", async () => {
    providerId = (await ok(admin, "POST", "/api/health-service-providers", { name: "Dr Team", type: "DOCTOR" })).id;
    const made = await ok(admin, "POST", "/api/appointments", {
      patientId,
      providerId,
      serviceId: "gym",
      scheduledAt: "2099-01-05T09:00:00.000Z",
    });
    const before = (await state()).visits;
    assert.equal(before.length, 1);
    assert.equal(before[0].id, made.id);
    assert.equal(before[0].providerName, "Dr Team");
    assert.equal(before[0].serviceTitle, "Gym Services");
    await ok(admin, "PATCH", `/api/appointments/${made.id}/cancel`, { reason: "Trainer away" });
    const after = (await state()).visits[0];
    assert.equal(after.status, "cancelled");
    assert.equal(after.cancelReason, "Trainer away");
    const other = await ok(ada, "GET", "/api/app/state");
    assert.ok(!other.visits.some((v: Json) => v.id === made.id));
  });

  it("lists a visit asked for in the app once, not twice", async () => {
    const now = new Date().toISOString();
    const visit = {
      id: "apt-1", facilityId: "service-gym", facilityName: "TakeHealth Gym", reason: "Trial",
      preferredDate: "2099-01-06", preferredTime: "9:00 AM", cancelled: false, createdAt: now, idempotencyKey: "k",
    };
    await ok(wale, "POST", "/api/app/sync", {
      items: [{ kind: "APPOINTMENT_REQUEST", ref: "apt-1", capturedAt: now, data: visit }],
    });
    const submission = await prisma.appSubmission.findFirstOrThrow({ where: { ref: "apt-1" } });
    await ok(admin, "POST", `/api/app-submissions/${submission.id}/confirm`, {
      providerId,
      scheduledAt: "2099-01-06T09:00:00.000Z",
    });
    const { visits, submissions } = await state();
    assert.equal(visits.length, 1);
    assert.equal(submissions[0].visit.status, "confirmed");
  });

  it("counts unread messages until the app opens them", async () => {
    const { id } = await prisma.user.findUniqueOrThrow({ where: { email: "wale@example.com" } });
    await ok(admin, "POST", `/api/messaging/conversations/${id}/messages`, { content: "Welcome" });
    assert.equal((await state()).unreadMessages, 1);
    assert.equal((await ok(wale, "GET", "/api/me/messages")).data[0].content, "Welcome");
    assert.equal((await state()).unreadMessages, 0);
  });
});

describe("licence reminders and documentation", () => {
  it("reminds once per step, and renewing keeps the listing up", async () => {
    const where = { facilityId: ids.facility, requirementKey: "operating_licence", status: "VERIFIED" };
    await prisma.onboardingDocument.updateMany({ where, data: { expiresAt: new Date(Date.now() + 20 * 86_400_000) } });
    assert.equal((await ok(admin, "POST", "/api/admin/money/jobs/run")).licenceReminders, 1);
    assert.equal((await ok(admin, "POST", "/api/admin/money/jobs/run")).licenceReminders, 0);
    const doc = await ok(owner, "POST", `/api/partner/facilities/${ids.facility}/documents`, {
      requirementKey: "operating_licence",
      fileName: "new.pdf",
      mimeType: "application/pdf",
      data: PDF,
      licenceNumber: "L-2",
      expiresAt: inDays(400),
    });
    await ok(null, "GET", `/api/directory/facilities/${ids.facility}`);
    await ok(admin, "POST", `/api/admin/documents/${doc.id}`, { status: "VERIFIED" });
    const f = await prisma.facility.findUniqueOrThrow({ where: { id: ids.facility } });
    assert.ok(f.licenceValidUntil! > new Date(Date.now() + 100 * 86_400_000));
  });

  it("documents every endpoint", async () => {
    const spec = await ok(null, "GET", "/api-json");
    assert.ok(Object.keys(spec.paths).length > 90);
    assert.ok(spec.paths["/api/client/bookings"].post.requestBody.content["application/json"].schema.properties.facilityId);
    assert.equal((await fetch(`${BASE}/api/docs/`)).status, 200);
  });
});
