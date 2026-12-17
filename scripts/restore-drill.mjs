/**
 * Practises a restore: loads a backup into a spare, empty database and counts what arrived.
 *   BACKUP_PASSPHRASE=... RESTORE_DATABASE_URL=.../takehealth_restore node scripts/restore-drill.mjs backups/<file>
 * The spare database must have "restore" in its name, so a live one cannot be overwritten.
 */
import { execFileSync } from "node:child_process";
import { createDecipheriv, scryptSync } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readSync, rmSync, statSync, createReadStream, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { pgEnv } from "./pg-env.mjs";

const file = process.argv[2];
const { BACKUP_PASSPHRASE, RESTORE_DATABASE_URL } = process.env;
if (!file || !BACKUP_PASSPHRASE || !RESTORE_DATABASE_URL) {
  console.error("Usage: BACKUP_PASSPHRASE=... RESTORE_DATABASE_URL=... node scripts/restore-drill.mjs <backup file>");
  process.exit(2);
}
if (!new URL(RESTORE_DATABASE_URL).pathname.includes("restore")) {
  console.error('Refusing: the database name must contain "restore". Everything in it is replaced.');
  process.exit(2);
}

const started = Date.now();
const size = statSync(file).size;
const head = Buffer.alloc(28);
const tag = Buffer.alloc(16);
const fd = openSync(file, "r");
readSync(fd, head, 0, 28, 0);
readSync(fd, tag, 0, 16, size - 16);
closeSync(fd);

const work = mkdtempSync(join(tmpdir(), "restore-"));
const env = pgEnv(RESTORE_DATABASE_URL);
let failed = false;
try {
  const plain = join(work, "backup.dump");
  const decipher = createDecipheriv("aes-256-gcm", scryptSync(BACKUP_PASSPHRASE, head.subarray(0, 16), 32), head.subarray(16));
  decipher.setAuthTag(tag);
  // Fails here if the passphrase is wrong or the file is damaged.
  await pipeline(createReadStream(file, { start: 28, end: size - 17 }), decipher, createWriteStream(plain));
  execFileSync("pg_restore", ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--exit-on-error", "--dbname", env.PGDATABASE, plain], { env, stdio: "inherit" });
  const count = (table) => execFileSync("psql", ["-tAc", `SELECT count(*) FROM "${table}"`], { env }).toString().trim();
  for (const table of ["user", "patient", "client_registration", "membership", "gym_payment", "transaction", "fitness_assessment"]) {
    console.log(`${table}: ${count(table)} rows`);
  }
  console.log(`Restore drill passed in ${Math.round((Date.now() - started) / 1000)}s. Note the date and time taken.`);
} catch (err) {
  failed = true;
  console.error("Restore drill FAILED:", err.message);
} finally {
  // The unencrypted copy must not stay on disk.
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
