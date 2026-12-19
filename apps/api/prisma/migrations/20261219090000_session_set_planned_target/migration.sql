-- Snapshot of the planned target at session submit time.
-- Existing sessions stay null (no backfill).
ALTER TABLE "session_sets"
ADD COLUMN "planned_target_reps" INTEGER,
ADD COLUMN "planned_target_load_kg" DECIMAL(8, 2);
