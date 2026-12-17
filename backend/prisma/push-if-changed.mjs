/**
 * Brings the database in line with schema.prisma. Runs at every start, and on the free plan
 * the server starts each time it wakes, so when nothing has changed it only checks and leaves.
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const KEY = "schemaPushed";
const schema = readFileSync(new URL("./schema.prisma", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const hash = createHash("sha256").update(schema).digest("hex");

const prisma = new PrismaClient({ log: [] });
// Missing in a new database, where even this table does not exist yet.
const last = await prisma.platformSetting.findUnique({ where: { key: KEY } }).catch(() => null);
if (last?.value === hash) {
  console.log("The database already matches the schema.");
} else {
  try {
    execSync("prisma db execute --schema prisma/schema.prisma --file prisma/pre-push.sql", { stdio: "inherit" });
    execSync("prisma db push", { stdio: "inherit" });
  } catch {
    // Prisma has said why. Stop here, as starting on the wrong tables would fail later.
    process.exit(1);
  }
  await prisma.platformSetting
    .upsert({ where: { key: KEY }, create: { key: KEY, value: hash }, update: { value: hash } })
    .catch((err) => console.error("Could not note the schema version:", err.message));
}
await prisma.$disconnect();
