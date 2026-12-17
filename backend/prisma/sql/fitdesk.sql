-- FitDesk foundation. Additive only: nothing is dropped, renamed or rewritten.
-- The server applies this through `prisma db push` (push-if-changed.mjs); this file is the
-- same change in SQL, for review and for applying by hand.
ALTER TABLE "patient" ADD COLUMN IF NOT EXISTS "memberNumber" TEXT, ADD COLUMN IF NOT EXISTS "pinHash" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "patient_memberNumber_key" ON "patient"("memberNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "patient_pinHash_key" ON "patient"("pinHash");
-- New tables: fitdesk_assignment, attendance, pass_use (see schema.prisma).

-- Rollback (loses only FitDesk data; existing TakeHealth data is untouched):
--   DROP TABLE "pass_use", "attendance", "fitdesk_assignment";
--   ALTER TABLE "patient" DROP COLUMN "memberNumber", DROP COLUMN "pinHash";

-- Gym membership (additive): new tables gym_plan, membership, membership_cycle, gym_payment.
-- Rollback: DROP TABLE "gym_payment", "membership_cycle", "membership", "gym_plan";

-- Fitness assessments (additive): new table fitness_assessment (payload is encrypted by the server).
-- Rollback: DROP TABLE "fitness_assessment";  (this deletes health records: export them first)

-- Trainers and workouts (additive): trainer_profile, trainer_assignment, exercise, workout_program,
-- program_exercise, exercise_completion, progress_checkin.
-- Rollback: DROP TABLE "exercise_completion", "progress_checkin", "program_exercise", "workout_program",
--                      "exercise", "trainer_assignment", "trainer_profile";

-- AFit imports (additive): afit_import (the sync log, immutable) and afit_record.
-- The server also installs triggers that refuse UPDATE/DELETE on afit_import (fitdesk/afitLog.ts).
-- Rollback: DROP TRIGGER IF EXISTS afit_import_immutable ON "afit_import";
--           DROP TABLE "afit_record", "afit_import";

-- Operations (additive): department, department_member, ops_request, request_event, deliverable,
-- expense_claim, expense_receipt, inventory_item, inventory_movement, notification.
-- Rollback: DROP TABLE "notification", "inventory_movement", "inventory_item", "expense_receipt", "expense_claim",
--   "deliverable", "request_event", "ops_request", "department_member", "department";

-- Parity with FitDesk OS (all additive).
-- New tables: member_fitness_profile, fitdesk_holiday, wellness_entry, training_session, department_report, announcement.
-- New nullable or defaulted columns on: trainer_profile, ops_request, inventory_item, deliverable, department, expense_claim, gym_plan.
-- Rollback: DROP TABLE "member_fitness_profile", "fitdesk_holiday", "wellness_entry", "training_session", "department_report", "announcement";
-- The added columns can stay: the older code ignores them.
