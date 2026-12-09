-- AlterTable
ALTER TABLE "planned_sets"
ADD COLUMN "rest_seconds" INTEGER;

ALTER TABLE "planned_sets"
  ADD CONSTRAINT "chk_planned_sets_rest_non_negative" CHECK ("rest_seconds" IS NULL OR "rest_seconds" >= 0);

-- Backfill: copy exercise-level rest to each planned set that lacks one
UPDATE "planned_sets" AS ps
SET "rest_seconds" = we."rest_seconds"
FROM "workout_exercises" AS we
WHERE ps."workout_exercise_id" = we."id"
  AND ps."rest_seconds" IS NULL
  AND we."rest_seconds" IS NOT NULL;
