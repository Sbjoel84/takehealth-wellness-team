import { z } from "zod";
import { prisma } from "../../db.js";
import { apiGroup, HttpError } from "../../lib/http.js";

// Notices belong to one person. Nothing here takes a user id from the request.
const api = apiGroup("/api/fitdesk", "FitDesk: notifications", "user");

api.get("/notifications", { summary: "My notifications and how many are unread", query: z.object({ unread: z.enum(["true", "false"]).optional() }) }, async ({ user, query: q }) => {
  const [rows, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: user.id, ...(q.unread === "true" && { readAt: null }) }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return { unread, data: rows.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, read: !!n.readAt, createdAt: n.createdAt })) };
});

api.post("/notifications/read-all", { summary: "Mark all my notifications read" }, async ({ user }) => {
  const { count } = await prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  return { marked: count };
});

api.post("/notifications/:id/read", { summary: "Mark one notification read" }, async ({ user, params }) => {
  const { count } = await prisma.notification.updateMany({ where: { id: params.id, userId: user.id }, data: { readAt: new Date() } });
  if (!count) {
    const exists = await prisma.notification.findFirst({ where: { id: params.id, userId: user.id } });
    if (!exists) throw new HttpError(404, "Notification not found.");
  }
  return { success: true };
});

export default api.router;
