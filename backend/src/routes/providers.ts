import { Router, Request, Response } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { requireAuth, requireAdmin } from "../middleware/requireAuth.js";

// The only fields an edit may change.
const text = z.string().trim().max(500).nullable().transform((v) => v || null);
const providerEdit = z
  .object({
    name: z.string().trim().min(1).max(200),
    email: text,
    phone: text,
    type: z.string().trim().min(1).max(100),
    specialty: text,
    location: text,
    status: z.enum(["ACTIVE", "INACTIVE", "PENDING"]),
  })
  .partial();

/** Explain a duplicate email, the one database refusal an admin can do something about. */
const sendError = (res: Response, err: unknown) => {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({ message: "Another provider already uses this email." });
    return;
  }
  console.error(err);
  res.status(500).json({ message: "Server error" });
};

const router = Router();
router.use(requireAuth);

router.get("/", async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
    const status = req.query.status as string | undefined;

    const where: Record<string, unknown> = {};
    if (status) where.status = status;

    const [providers, total] = await Promise.all([
      prisma.healthServiceProvider.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.healthServiceProvider.count({ where }),
    ]);

    res.json({ data: providers, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const provider = await prisma.healthServiceProvider.findUnique({ where: { id: req.params.id } });
    if (!provider) { res.status(404).json({ message: "Provider not found" }); return; }
    res.json(provider);
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, phone, type, specialty, location, status } = req.body;
    if (!name || !type) { res.status(400).json({ message: "Name and type are required" }); return; }

    const provider = await prisma.healthServiceProvider.create({
      data: { name, email: email || null, phone: phone || null, type, specialty: specialty || null, location: location || null, status: status || "ACTIVE" },
    });
    res.status(201).json(provider);
  } catch (err) {
    sendError(res, err);
  }
});

router.patch("/:id", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const provider = await prisma.healthServiceProvider.findUnique({ where: { id: req.params.id } });
    if (!provider) { res.status(404).json({ message: "Provider not found" }); return; }
    const parsed = providerEdit.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: `Check the ${parsed.error.issues[0].path.join(".") || "details"} and try again.` });
      return;
    }
    const updated = await prisma.healthServiceProvider.update({ where: { id: req.params.id }, data: parsed.data });
    res.json(updated);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete("/:id", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const provider = await prisma.healthServiceProvider.findUnique({ where: { id: req.params.id } });
    if (!provider) { res.status(404).json({ message: "Provider not found" }); return; }
    if (await prisma.appointment.count({ where: { providerId: provider.id } })) {
      res.status(409).json({ message: "This provider has appointments, so they can't be removed. Deactivate them instead." });
      return;
    }
    await prisma.healthServiceProvider.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
