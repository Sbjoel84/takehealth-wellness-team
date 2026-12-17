/**
 * Retries, versioning, two-step sign-in and data rights, against a real server and database.
 * Uses TEST_DATABASE_URL, which is erased, so its name has to contain "test".
 */
import assert from "node:assert/strict";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createOTP } from "@better-auth/utils/otp";

const DB = process.env.TEST_DATABASE_URL ?? "";
if (!new URL(DB || "x://x/none").pathname.includes("test")) {
  throw new Error('Set TEST_DATABASE_URL to a database with "test" in its name. It will be erased.');
}
const PORT = 5079;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: "admin@example.com", password: randomBytes(12).toString("hex") };
const env = {
  ...process.env,
  DATABASE_URL: DB,
  PORT: String(PORT),
  BETTER_AUTH_SECRET: "a-secret-used-only-in-tests-000000",
  BETTER_AUTH_URL: BASE,
  ADMIN_EMAIL: ADMIN.email,
  ADMIN_PASSWORD: ADMIN.password,
  REQUIRE_STAFF_MFA: "true",
  REQUEST_LOG: "off",
};
process.env.DATABASE_URL = DB;
const prisma = new PrismaClient();

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Origin: "takehealth://", "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

/** The authenticator app's half: the code for the secret inside an otpauth address. */
const codeFor = async (uri: string) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of new URL(uri).searchParams.get("secret")!) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  return createOTP(Buffer.from(bytes).toString("utf8"), { digits: 6, period: 30 }).totp();
};

let server: ChildProcess;
before(async () => {
  execSync("npx prisma db push --force-reset --skip-generate", { env, stdio: "pipe" });
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 100; i++) {
    const ready = await prisma.activityLog.findFirst({ where: { type: "ADMIN_SET_UP" } }).catch(() => null);
    if (ready && (await fetch(`${BASE}/health/ready`).catch(() => null))?.ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("The server did not start");
});
after(async () => {
  server?.kill();
  await prisma.$disconnect();
});

const registration = (email: string) => ({ fullName: "Ada Test", email, phone: "08000000000", password: "a-long-password" });

describe("versioning", () => {
  it("serves version 1 at both addresses", async () => {
    for (const path of ["/api/services", "/api/v1/services"]) {
      const res = await call("GET", path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get("api-version"), "1");
      assert.ok(res.headers.get("x-request-id"));
    }
    assert.equal((await call("POST", "/api/v1/auth/sign-up/email", {})).status, 403);
  });
});

describe("retries", () => {
  it("does a repeated request once and gives the same answer", async () => {
    const key = { "Idempotency-Key": randomUUID() };
    const body = registration("once@example.com");
    const first = await call("POST", "/api/registrations", body, key);
    const second = await call("POST", "/api/registrations", body, key);
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.headers.get("idempotent-replay"), "true");
    assert.deepEqual(second.data, first.data);
    assert.equal(await prisma.clientRegistration.count({ where: { email: body.email } }), 1);
  });

  it("refuses the same key for different details, and stores answers encrypted", async () => {
    const key = { "Idempotency-Key": randomUUID() };
    await call("POST", "/api/registrations", registration("two@example.com"), key);
    assert.equal((await call("POST", "/api/registrations", registration("three@example.com"), key)).status, 422);
    for (const row of await prisma.idempotencyKey.findMany()) assert.ok(!row.response?.includes("Registration"));
  });

  it("lets only one of two simultaneous copies act", async () => {
    const key = { "Idempotency-Key": randomUUID() };
    const body = registration("race@example.com");
    const both = await Promise.all([1, 2].map(() => call("POST", "/api/registrations", body, key)));
    assert.equal(await prisma.clientRegistration.count({ where: { email: body.email } }), 1);
    for (const r of both) assert.ok([201, 409].includes(r.status), String(r.status));
  });
});

describe("two-step sign-in for staff", () => {
  let secret = "";
  const signIn = () => call("POST", "/api/auth/sign-in/email", ADMIN);

  it("blocks staff until they set it up", async () => {
    const session = await signIn();
    const auth = { Authorization: `Bearer ${session.headers.get("set-auth-token")}` };
    const blocked = await call("GET", "/api/patients", undefined, auth);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, "MFA_REQUIRED");

    const enabled = await call("POST", "/api/auth/two-factor/enable", { password: ADMIN.password }, auth);
    assert.equal(enabled.status, 200);
    secret = enabled.data.totpURI;
    const verified = await call("POST", "/api/auth/two-factor/verify-totp", { code: await codeFor(secret) }, auth);
    assert.equal(verified.status, 200);
    const token = verified.headers.get("set-auth-token") ?? verified.data.token;
    assert.equal((await call("GET", "/api/patients", undefined, { Authorization: `Bearer ${token}` })).status, 200);
  });

  it("then asks for a code and gives no session without it", async () => {
    const first = await signIn();
    assert.equal(first.data.twoFactorRedirect, true);
    assert.ok(!first.data.token);
    const half = first.headers.get("set-auth-token");
    if (half) assert.equal((await call("GET", "/api/patients", undefined, { Authorization: `Bearer ${half}` })).status, 401);

    const cookie = first.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("=")).join("; ");
    const wrong = await call("POST", "/api/auth/two-factor/verify-totp", { code: "000000" }, { Cookie: cookie });
    assert.equal(wrong.status, 401);
    const second = await call("POST", "/api/auth/two-factor/verify-totp", { code: await codeFor(secret) }, { Cookie: cookie });
    assert.equal(second.status, 200);
    const auth = { Authorization: `Bearer ${second.data.token}` };
    assert.equal((await call("GET", "/api/patients", undefined, auth)).status, 200);

    const copy = await call("GET", "/api/account/export", undefined, auth);
    assert.equal(copy.status, 200);
    assert.equal(copy.data.account.email, ADMIN.email);
    assert.ok(!JSON.stringify(copy.data).includes("pinHash"));
    assert.equal((await call("POST", "/api/account/deletion-request", {}, auth)).status, 201);
    assert.equal((await call("POST", "/api/account/deletion-request", {}, auth)).status, 409);
  });

  it("keeps a person's data behind their sign-in", async () => {
    assert.equal((await call("GET", "/api/account/export")).status, 401);
  });
});
