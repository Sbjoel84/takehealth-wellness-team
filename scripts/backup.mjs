/**
 * Takes an encrypted copy of the database. Needs pg_dump (PostgreSQL client tools) installed.
 *   DATABASE_URL=... BACKUP_PASSPHRASE=... node scripts/backup.mjs [folder]
 * On Neon, use the direct address, not the "-pooler" one.
 * The file holds health data: keep it off shared drives, and never commit or upload it unencrypted.
 */
import { spawn } from "node:child_process";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { createWriteStream, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { pgEnv } from "./pg-env.mjs";

const { DATABASE_URL, BACKUP_PASSPHRASE } = process.env;
if (!DATABASE_URL || !BACKUP_PASSPHRASE || BACKUP_PASSPHRASE.length < 16) {
  console.error("Set DATABASE_URL, and BACKUP_PASSPHRASE of at least 16 characters (keep it in your password manager).");
  process.exit(2);
}
const folder = process.argv[2] ?? "backups";
mkdirSync(folder, { recursive: true });
const file = join(folder, `takehealth-${new Date().toISOString().replace(/[:.]/g, "-")}.dump.enc`);
const part = `${file}.part`;

const salt = randomBytes(16);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", scryptSync(BACKUP_PASSPHRASE, salt, 32), iv);
const out = createWriteStream(part);
out.write(Buffer.concat([salt, iv]));

const dump = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges"], { env: pgEnv(DATABASE_URL), stdio: ["ignore", "pipe", "inherit"] });
const finished = new Promise((done, fail) => dump.on("error", fail).on("close", done));
try {
  await pipeline(dump.stdout, cipher, out, { end: false });
  if ((await finished) !== 0) throw new Error("pg_dump failed");
  out.end(cipher.getAuthTag());
  await new Promise((done) => out.on("finish", done));
  renameSync(part, file);
  console.log(`Backup written: ${file} (${statSync(file).size} bytes)`);
} catch (err) {
  out.destroy();
  rmSync(part, { force: true });
  console.error("Backup failed:", err.message);
  process.exit(1);
}
