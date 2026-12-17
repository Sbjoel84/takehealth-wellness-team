/**
 * Old copies of the website and the app keep calling the addresses they were built with.
 * This fails when an address disappears. Adding one is fine: run with UPDATE_CONTRACT=1.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "node:test";

process.env.BETTER_AUTH_SECRET ??= "contract-test-only-secret-0123456789";
process.env.DATABASE_URL ??= "postgresql://unused:unused@127.0.0.1:1/unused";

const file = new URL("./api-v1.contract.txt", import.meta.url);

it("keeps every version 1 endpoint", async () => {
  await import("../src/app.js");
  const { openapi } = await import("../src/lib/openapi.js");
  const now = Object.entries(openapi().paths as Record<string, object>)
    .flatMap(([path, methods]) => Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`))
    .sort();
  if (process.env.UPDATE_CONTRACT) writeFileSync(file, now.join("\n") + "\n");
  const promised = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  assert.deepEqual(promised.filter((e) => !now.includes(e)), [], "these endpoints were removed or renamed");
  assert.deepEqual(now.filter((e) => !promised.includes(e)), [], "new endpoints: record them with UPDATE_CONTRACT=1");
});
