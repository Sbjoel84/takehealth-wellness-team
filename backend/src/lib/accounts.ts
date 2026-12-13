import { createHmac } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import type { User } from "@prisma/client";
import { prisma } from "../db.js";
import { auth } from "../auth.js";

export const ADMIN_ROLES = ["ADMIN", "STAFF_ADMIN"];
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;

// better-auth's scrypt format, "salt:key" in hex. It is longer than MAX_PASSWORD, so a
// password somebody typed can never be mistaken for a hash.
const HASH = /^[0-9a-f]{32}:[0-9a-f]{128}$/i;
const isHashed = (value: string) => HASH.test(value);

export { hashPassword, verifyPassword };

/** Registrations made before passwords were hashed still hold plain text. */
export const ensureHashed = async (stored: string) =>
  isHashed(stored) ? stored : hashPassword(stored);

/** Create a login from a password that is already hashed. */
export async function createAccount(input: {
  name: string;
  email: string;
  passwordHash: string;
}): Promise<User> {
  const { internalAdapter } = await auth.$context;
  const user = await internalAdapter.createUser(
    { name: input.name, email: input.email, emailVerified: true },
    { method: "email-password" },
  );
  try {
    await internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: input.passwordHash,
    });
  } catch (err) {
    // A user without a password could never sign in, and would block a retry.
    await prisma.user.delete({ where: { id: user.id } });
    throw err;
  }
  return prisma.user.findUniqueOrThrow({ where: { id: user.id } });
}

/** Replace someone's password and sign them out everywhere. */
export async function setPassword(userId: string, password: string) {
  const { internalAdapter } = await auth.$context;
  const passwordHash = await hashPassword(password);
  const credential = await prisma.account.findFirst({ where: { userId, providerId: "credential" } });
  if (credential) {
    await internalAdapter.updatePassword(userId, passwordHash);
  } else {
    await internalAdapter.linkAccount({
      userId,
      providerId: "credential",
      accountId: userId,
      password: passwordHash,
    });
  }
  await prisma.session.deleteMany({ where: { userId } });
}

/** Hash passwords left in plain text by earlier versions, and drop those no longer needed. */
export async function secureStoredPasswords() {
  await prisma.clientRegistration.updateMany({
    where: { status: { not: "PENDING" }, password: { not: null } },
    data: { password: null },
  });
  const rows = await prisma.clientRegistration.findMany({
    where: { password: { not: null } },
    select: { id: true, password: true },
  });
  let count = 0;
  for (const { id, password } of rows) {
    if (!password || isHashed(password)) continue;
    // Matching on the old value avoids undoing an approval that happens meanwhile.
    await prisma.clientRegistration.updateMany({
      where: { id, password },
      data: { password: await hashPassword(password) },
    });
    count++;
  }
  if (count) console.log(`Secured ${count} registration password(s).`);
}

// Earlier versions of the public repository contained this password for the first admin.
const PUBLISHED_PASSWORD = "TakeHealth@Admin2024";

/**
 * Create the admin login from ADMIN_EMAIL and ADMIN_PASSWORD, or reset it when either
 * value changes. Each pair is applied once, so a password the admin later changes in
 * Settings survives restarts.
 */
export async function setUpAdmin() {
  const email = process.env.ADMIN_EMAIL?.toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;

  if (password.length < 12 || password.length > MAX_PASSWORD || password === PUBLISHED_PASSWORD) {
    console.error("ADMIN_PASSWORD ignored: use a new password of 12 to 128 characters.");
    return;
  }

  const fingerprint = createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(`${email}\n${password}`)
    .digest("hex");
  const last = await prisma.activityLog.findFirst({
    where: { type: "ADMIN_SET_UP" },
    orderBy: { createdAt: "desc" },
  });
  if ((last?.metadata as { fingerprint?: string } | null)?.fingerprint === fingerprint) return;

  let user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    await setPassword(user.id, password);
  } else {
    const passwordHash = await hashPassword(password);
    user = await createAccount({ name: "TakeHealth Admin", email, passwordHash });
  }
  await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });

  // Anyone could have read the published password, so no admin may keep using it.
  const others = await prisma.account.findMany({
    where: {
      providerId: "credential",
      password: { not: null },
      userId: { not: user.id },
      user: { role: { in: ADMIN_ROLES } },
    },
  });
  for (const other of others) {
    if (!(await verifyPassword({ hash: other.password!, password: PUBLISHED_PASSWORD }))) continue;
    await prisma.account.update({ where: { id: other.id }, data: { password: null } });
    await prisma.session.deleteMany({ where: { userId: other.userId } });
    console.warn("Locked an admin login that still used the published password.");
  }

  await prisma.activityLog.create({
    data: { type: "ADMIN_SET_UP", message: "Admin login set up.", metadata: { fingerprint } },
  });
  console.log("Admin login is ready.");
}
