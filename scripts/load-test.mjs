/**
 * Registers many made-up people at once, the way the website does it: a key on each request,
 * and another try when the server says it is busy. For STAGING only.
 *   node scripts/load-test.mjs https://<staging backend> --total 5000 --at-once 500
 * Raise REGISTRATION_LIMIT_PER_IP on staging first, as every request comes from your one address.
 * The people it creates have emails starting "loadtest-"; delete them afterwards.
 */
import { randomUUID } from "node:crypto";

const [base, ...args] = process.argv.slice(2);
const option = (name, otherwise) => Number(args[args.indexOf(name) + 1] && args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
const total = option("--total", 200);
const atOnce = option("--at-once", 50);
if (!base) {
  console.error("Usage: node scripts/load-test.mjs <staging url> [--total 5000] [--at-once 500]");
  process.exit(2);
}
if (/takehealthglobal\.com|takehealth-wellness-team-backend\.onrender\.com|takehealth-wellness-team\.vercel\.app/.test(base)) {
  console.error("That is the live site. Run load tests against staging.");
  process.exit(2);
}

const run = Date.now().toString(36);
const times = [];
const outcomes = {};
let retries = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function register(n) {
  const headers = { "Content-Type": "application/json", "Idempotency-Key": randomUUID() };
  const body = JSON.stringify({ fullName: "Load Test", email: `loadtest-${run}-${n}@example.com`, phone: "08000000000", password: randomUUID() });
  const started = Date.now();
  let outcome = "gave up";
  for (let attempt = 0; attempt < 8; attempt++) {
    let wait = 1000 * 2 ** Math.min(attempt, 4);
    try {
      const res = await fetch(`${base.replace(/\/+$/, "")}/api/registrations`, { method: "POST", headers, body, signal: AbortSignal.timeout(45_000) });
      await res.arrayBuffer();
      if (![409, 502, 503, 504].includes(res.status)) {
        outcome = String(res.status);
        break;
      }
      const asked = Number(res.headers.get("retry-after"));
      if (asked) wait = asked * 1000;
    } catch {
      /* dropped or timed out: try again */
    }
    retries++;
    await sleep(wait + Math.random() * 1000);
  }
  outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  times.push(Date.now() - started);
}

const began = Date.now();
let next = 0;
await Promise.all(Array.from({ length: Math.min(atOnce, total) }, async () => {
  while (next < total) await register(next++);
}));
const seconds = (Date.now() - began) / 1000;
times.sort((a, b) => a - b);
const at = (p) => (times[Math.min(times.length - 1, Math.floor(times.length * p))] / 1000).toFixed(1);
console.log(`${total} registrations, ${atOnce} at once, in ${seconds.toFixed(1)}s (${(total / seconds).toFixed(1)} a second)`);
console.log("answers:", outcomes, "retries:", retries);
console.log(`time per person: half under ${at(0.5)}s, 95% under ${at(0.95)}s, slowest ${at(1)}s`);
process.exit(outcomes["201"] === total ? 0 : 1);
