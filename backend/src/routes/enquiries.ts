import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin } from "../middleware/requireAuth.js";
import { publicFormLimit } from "../lib/rateLimit.js";

// Messages from the website's contact form, for staff to answer by email or phone.
const router = Router();

const optional = z.string().trim().max(200).nullish().transform((v) => v || null);
const enquiry = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().pipe(z.email().max(320)),
  phone: optional,
  service: optional,
  message: z.string().trim().min(1).max(5000),
});

router.post("/", publicFormLimit(), async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = enquiry.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Enter your name, a valid email address and a message." });
      return;
    }
    await prisma.enquiry.create({ data: parsed.data });
    res.status(201).json({ success: true });
  } catch (err) {
    console.error("Enquiry:", err);
    res.status(500).json({ message: "Server error. Please try again." });
  }
});

router.get("/", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(parseInt(req.query.page as string) || 1, 1);
    const limit = 20;
    const where =
      req.query.status === "handled"
        ? { handledAt: { not: null } }
        : req.query.status === "open"
          ? { handledAt: null }
          : {};
    const [data, total] = await Promise.all([
      prisma.enquiry.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.enquiry.count({ where }),
    ]);
    res.json({ data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    console.error("Enquiries:", err);
    res.status(500).json({ message: "Server error" });
  }
});

router.patch("/:id", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    if (typeof req.body?.handled !== "boolean") { res.status(400).json({ message: "Nothing to change." }); return; }
    const { count } = await prisma.enquiry.updateMany({
      where: { id: req.params.id },
      data: req.body.handled
        ? { handledAt: new Date(), handledBy: req.user!.id }
        : { handledAt: null, handledBy: null },
    });
    if (!count) { res.status(404).json({ message: "Enquiry not found" }); return; }
    res.json({ success: true });
  } catch (err) {
    console.error("Enquiries:", err);
    res.status(500).json({ message: "Server error" });
  }
});

export default router;
