/**
 * Checks a deployed backend answers, and that FitDesk refuses anonymous callers.
 *   node scripts/smoke.mjs https://your-backend.onrender.com
 * Optional: SMOKE_TOKEN=<bearer token of a signed-in staff account> also checks the signed-in routes.
 * It only reads. It creates and changes nothing.
 */
const base = (process.argv[2] ?? "").replace(/\/+$/, "");
if (!base) {
  console.error("Usage: node scripts/smoke.mjs <backend url>");
  process.exit(2);
}
let failed = 0;
const check = async (name, path, expect, headers = {}) => {
  try {
    const res = await fetch(base + path, { headers, signal: AbortSignal.timeout(60_000) });
    const ok = expect.includes(res.status);
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${path} -> ${res.status}, wanted ${expect.join("/")})`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}  (${path}: ${err.message})`);
  }
};

await check("server is up", "/health", [200]);
await check("database is reachable", "/health/database", [200]);
await check("ready to serve", "/health/ready", [200]);
for (const path of ["/api/fitdesk/me", "/api/fitdesk/gate", "/api/fitdesk/dashboard", "/api/fitdesk/staff/all", "/api/fitdesk/memberships", "/api/fitdesk/notifications"]) {
  await check(`anonymous refused: ${path}`, path, [401, 403]);
}
const token = process.env.SMOKE_TOKEN;
if (token) {
  const auth = { Authorization: `Bearer ${token}` };
  await check("signed in: my role", "/api/fitdesk/me", [200], auth);
  await check("signed in: notifications", "/api/fitdesk/notifications", [200], auth);
} else {
  console.log("SKIP  signed-in checks (set SMOKE_TOKEN to run them)");
}
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);
