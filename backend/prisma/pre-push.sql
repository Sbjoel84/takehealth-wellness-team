-- `prisma db push` will not add a unique column to a table that has rows without being told to
-- accept data loss, which we never do. These columns are new and empty, so nothing can clash:
-- add them here first. Safe to run again, and does nothing on an empty database.
DO $$
BEGIN
  IF to_regclass('public.patient') IS NOT NULL THEN
    ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "memberNumber" TEXT;
    ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "pinHash" TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS "patient_memberNumber_key" ON "patient"("memberNumber");
    CREATE UNIQUE INDEX IF NOT EXISTS "patient_pinHash_key" ON "patient"("pinHash");
  END IF;
END $$;
