import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth } from "../middleware/requireAuth.js";
import { publicFormLimit } from "../lib/rateLimit.js";

// Each client has one conversation with the team, so a conversation's id is the client's
// user id.
const body = z.object({ content: z.string().trim().min(1).max(4000) });
const SHOWN = 200;

const fail = (res: Response, err: unknown) => {
  console.error("Messages:", err);
  res.status(500).json({ message: "Server error" });
};

const shown = { id: true, fromStaff: true, content: true, readAt: true, createdAt: true } as const;

/** The latest messages, oldest first. Opening them marks the other side's as read. */
async function openConversation(userId: string, reader: "staff" | "client") {
  await prisma.message.updateMany({
    where: { userId, fromStaff: reader === "client", readAt: null },
    data: { readAt: new Date() },
  });
  const latest = await prisma.message.findMany({
    where: { userId },
    select: shown,
    orderBy: { createdAt: "desc" },
    take: SHOWN,
  });
  return latest.reverse();
}

const send = (userId: string, senderId: string, fromStaff: boolean, content: string) =>
  prisma.message.create({ data: { userId, senderId, fromStaff, content }, select: shown });

// ─── Staff ───────────────────────────────────────────────────────────────────

export const adminMessages = Router();
adminMessages.use(requireAdmin);

const person = {
  id: true,
  name: true,
  email: true,
  patient: { select: { id: true, phone: true, serviceType: true } },
} as const;

// Without `search`: the latest conversations. With it: any client with a login, so staff
// can also start a conversation.
adminMessages.get("/conversations", async (req: Request, res: Response): Promise<void> => {
  try {
    const search = String(req.query.search ?? "").trim();
    let userIds: string[];
    if (search) {
      const contains = { contains: search, mode: "insensitive" as const };
      const found = await prisma.user.findMany({
        where: { role: "CLIENT", OR: [{ name: contains }, { email: contains }] },
        select: { id: true },
        orderBy: { name: "asc" },
        take: 30,
      });
      userIds = found.map((u) => u.id);
    } else {
      const recent = await prisma.message.groupBy({
        by: ["userId"],
        _max: { createdAt: true },
        orderBy: { _max: { createdAt: "desc" } },
        take: 100,
      });
      userIds = recent.map((r) => r.userId);
    }

    const users = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: {
        ...person,
        messages: {
          select: { content: true, fromStaff: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        _count: { select: { messages: { where: { fromStaff: false, readAt: null } } } },
      },
    });
    const data = users
      .map(({ messages, _count, ...client }) => ({
        ...client,
        lastMessage: messages[0] ?? null,
        unread: _count.messages,
      }))
      .sort((a, b) => userIds.indexOf(a.id) - userIds.indexOf(b.id));
    res.json({ data });
  } catch (err) {
    fail(res, err);
  }
});

const findClient = (id: string) => prisma.user.findFirst({ where: { id, role: "CLIENT" }, select: person });

adminMessages.get("/conversations/:userId/messages", async (req: Request, res: Response): Promise<void> => {
  try {
    const client = await findClient(req.params.userId);
    if (!client) { res.status(404).json({ message: "Client not found" }); return; }
    res.json({ client, data: await openConversation(client.id, "staff") });
  } catch (err) {
    fail(res, err);
  }
});

adminMessages.post("/conversations/:userId/messages", async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = body.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Write a message of up to 4,000 characters." }); return; }
    const client = await findClient(req.params.userId);
    if (!client) { res.status(404).json({ message: "Client not found" }); return; }
    res.status(201).json(await send(client.id, req.user!.id, true, parsed.data.content));
  } catch (err) {
    fail(res, err);
  }
});

// ─── Clients, for their own conversation only ────────────────────────────────

export const myMessages = Router();
myMessages.use(requireAuth);

myMessages.get("/", async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await openConversation(req.user!.id, "client") });
  } catch (err) {
    fail(res, err);
  }
});

myMessages.post("/", publicFormLimit(100), async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = body.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Write a message of up to 4,000 characters." }); return; }
    res.status(201).json(await send(req.user!.id, req.user!.id, false, parsed.data.content));
  } catch (err) {
    fail(res, err);
  }
});
