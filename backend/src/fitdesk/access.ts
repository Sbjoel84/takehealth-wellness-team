import { prisma } from "../db.js";
import { HttpError, type Actor } from "../lib/http.js";
import { can, resolveAccess, type Access, type Page } from "./permissions.js";

export async function accessOf(user: Actor) {
  const [assignment, patient, departments] = await Promise.all([
    prisma.fitdeskAssignment.findUnique({ where: { userId: user.id } }),
    prisma.patient.findUnique({ where: { userId: user.id }, select: { id: true } }),
    prisma.departmentMember.findMany({ where: { userId: user.id, department: { active: true } }, select: { department: { select: { pages: true } } } }),
  ]);
  const departmentPages = departments.flatMap((d) => d.department.pages);
  return { assignment, patientId: patient?.id ?? null, access: resolveAccess({ role: user.role, assignment, departmentPages, isMember: !!patient }) };
}

/** The backend decides. Hiding a menu item in the browser is not access control. */
export async function need(user: Actor, page: Page) {
  const found = await accessOf(user);
  if (!can(found.access, page)) throw new HttpError(403, "You do not have access to this.", "FORBIDDEN");
  return found;
}

/**
 * A trainer reaches only the members assigned to them. Managers (trainers.manage) reach everyone.
 * Call it after `need`, with the access that returned.
 */
export async function reach(user: Actor, access: Access, patientId: string, db: Pick<typeof prisma, "trainerAssignment"> = prisma) {
  if (can(access, "trainers.manage")) return;
  const mine = await db.trainerAssignment.findFirst({ where: { trainerUserId: user.id, patientId, endedAt: null }, select: { id: true } });
  if (!mine) throw new HttpError(403, "This member is not assigned to you.", "NOT_YOUR_CLIENT");
}
