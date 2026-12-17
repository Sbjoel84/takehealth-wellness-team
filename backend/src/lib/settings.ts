import { z } from "zod";
import { prisma } from "../db.js";
import { filled } from "./http.js";

/** Platform settings an administrator can change. Money settings have their own tables. */
export const settingSchemas = {
  // No default: nobody can accept an agreement TakeHealth has not written.
  agreement: z.object({
    version: filled(40),
    providerAgreement: filled(100_000),
    serviceLevelAgreement: filled(100_000),
  }),
  booking: z.object({
    /** How long an unpaid online booking keeps its time. */
    paymentHoldMinutes: z.number().int().min(5).max(1440),
    maxDaysAhead: z.number().int().min(1).max(365),
  }),
  licenceReminders: z.object({ daysBefore: z.array(z.number().int().min(1).max(365)).min(1).max(10) }),
};
export type SettingKey = keyof typeof settingSchemas;
export type Settings = { [K in SettingKey]: z.infer<(typeof settingSchemas)[K]> };

const defaults: { [K in SettingKey]: Settings[K] | null } = {
  agreement: null,
  booking: { paymentHoldMinutes: 30, maxDaysAhead: 60 },
  licenceReminders: { daysBefore: [60, 30, 7] },
};

export async function getSetting<K extends SettingKey>(
  key: K,
  // Inside a transaction pass it, or this waits for a second connection that may never come free.
  db: Pick<typeof prisma, "platformSetting"> = prisma,
): Promise<K extends "agreement" ? Settings[K] | null : Settings[K]> {
  const row = await db.platformSetting.findUnique({ where: { key } });
  return (row?.value ?? defaults[key]) as never;
}
