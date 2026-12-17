import type { Db } from "../../lib/audit.js";

export interface Note {
  type: string;
  title: string;
  body?: string;
  link?: string;
}

/** Saved inside the same transaction as the thing it reports, so a notice never exists for an action that did not happen. */
export async function notify(db: Db, userIds: string[], note: Note, exceptUserId?: string) {
  const ids = [...new Set(userIds)].filter((id) => id !== exceptUserId);
  if (!ids.length) return 0;
  const { count } = await db.notification.createMany({ data: ids.map((userId) => ({ userId, ...note })) });
  return count;
}

/** People who hold a FitDesk role (active), TakeHealth admins, or both. */
export async function peopleWith(db: Db, roles: string[], opts: { admins?: boolean } = {}) {
  const [assigned, admins] = await Promise.all([
    roles.length ? db.fitdeskAssignment.findMany({ where: { active: true, role: { in: roles } }, select: { userId: true } }) : [],
    opts.admins === false ? [] : db.user.findMany({ where: { role: "ADMIN" }, select: { id: true } }),
  ]);
  return [...assigned.map((a) => a.userId), ...admins.map((u) => u.id)];
}

/** The lead(s) of a department. */
export async function leadsOf(db: Db, departmentId: string) {
  return (await db.departmentMember.findMany({ where: { departmentId, isLead: true }, select: { userId: true } })).map((m) => m.userId);
}

