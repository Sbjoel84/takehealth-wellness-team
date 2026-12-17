import { prisma } from "../db.js";
import { logActivity } from "./activity.js";
import { audit } from "./audit.js";
import { forgetOldKeys } from "./idempotency.js";
import { getSetting } from "./settings.js";
import { DAY, refreshStatuses } from "./subscriptions.js";

/**
 * Expiry and reminders. Every step can run twice without repeating itself, so it is safe at
 * start, every hour, and on demand. Nothing depends on it to be secure: an expired licence or
 * plan stops counting at once, because those dates are checked on every request.
 */
export async function runJobs() {
  const now = new Date();
  await refreshStatuses(prisma);
  await forgetOldKeys();

  let renewalReminders = 0;
  const due = await prisma.subscription.findMany({
    where: { status: { in: ["ACTIVE", "GRACE"] }, cancelAtPeriodEnd: false, remindedAt: null },
    include: { plan: true, facility: { include: { staff: { where: { isOwner: true } } } } },
  });
  for (const s of due) {
    if (!s.plan.reminderDays || s.currentPeriodEnd.getTime() - now.getTime() > s.plan.reminderDays * DAY) continue;
    const { count } = await prisma.subscription.updateMany({ where: { id: s.id, remindedAt: null }, data: { remindedAt: now } });
    if (!count) continue;
    const day = s.currentPeriodEnd.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Africa/Lagos" });
    const ended = s.currentPeriodEnd <= now;
    const people = s.userId ? [s.userId] : (s.facility?.staff.map((m) => m.userId) ?? []);
    for (const userId of people) {
      await logActivity({
        type: "SUBSCRIPTION_REMINDER",
        message: `${s.facility ? `${s.facility.name}'s` : "Your"} ${s.plan.name} plan ${ended ? "ended" : "ends"} on ${day}. Renew to keep it.`,
        userId,
        metadata: { subscriptionId: s.id },
      });
      renewalReminders++;
    }
  }

  const steps = [...(await getSetting("licenceReminders")).daysBefore].sort((a, b) => a - b);
  let licenceReminders = 0;
  const licences = await prisma.onboardingDocument.findMany({
    where: { status: "VERIFIED", expiresAt: { lte: new Date(now.getTime() + Math.max(...steps) * DAY) } },
    select: {
      id: true,
      label: true,
      expiresAt: true,
      remindedDays: true,
      facilityId: true,
      partnerId: true,
      facility: { select: { name: true, staff: { where: { OR: [{ isOwner: true }, { permissions: { has: "DOCUMENTS" } }] } } } },
      partner: { select: { name: true, ownerId: true } },
    },
  });
  for (const d of licences) {
    const left = (d.expiresAt!.getTime() - now.getTime()) / DAY;
    // Zero stands for "it has expired".
    const step = left <= 0 ? 0 : steps.find((s) => left <= s)!;
    if (d.remindedDays != null && d.remindedDays <= step) continue;
    const { count } = await prisma.onboardingDocument.updateMany({
      where: { id: d.id, remindedDays: d.remindedDays },
      data: { remindedDays: step },
    });
    if (!count) continue;
    const name = d.facility?.name ?? d.partner!.name;
    const day = d.expiresAt!.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Africa/Lagos" });
    const message = step
      ? `${name}: "${d.label}" expires on ${day}. Upload the renewed licence before then to stay listed.`
      : `${name}: "${d.label}" expired on ${day}, so the listing is hidden. Upload the renewed licence to bring it back.`;
    for (const userId of d.facility?.staff.map((m) => m.userId) ?? [d.partner!.ownerId]) {
      await logActivity({ type: "LICENCE_REMINDER", message, userId, metadata: { documentId: d.id } });
      licenceReminders++;
    }
    if (!step) {
      await audit(prisma, null, {
        action: "LICENCE_EXPIRED",
        entityType: "DOCUMENT",
        entityId: d.id,
        facilityId: d.facilityId,
        partnerId: d.partnerId,
        detail: { label: d.label },
      });
    }
  }
  return { renewalReminders, licenceReminders };
}

export function scheduleJobs() {
  const run = () => void runJobs().catch((err) => console.error("Scheduled checks failed:", (err as Error).message));
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}
