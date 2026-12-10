ALTER TABLE "workout_exercises" ADD COLUMN "group_key" VARCHAR(16);
ALTER TABLE "workout_sessions" ADD COLUMN "effort_rating" INTEGER;
ALTER TABLE "workout_sessions" ADD CONSTRAINT "workout_sessions_effort_rating_check" CHECK ("effort_rating" BETWEEN 1 AND 10);

-- Keep the most recently updated routine active when legacy data has several.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY trainee_id ORDER BY updated_at DESC, id DESC
  ) AS active_rank
  FROM routines
  WHERE kind = 'ASSIGNED' AND status = 'ACTIVE'
)
UPDATE routines
SET status = 'ARCHIVED', updated_at = CURRENT_TIMESTAMP
FROM ranked
WHERE routines.id = ranked.id AND ranked.active_rank > 1;

CREATE UNIQUE INDEX "uq_routines_active_assigned_trainee"
ON routines (trainee_id) WHERE kind = 'ASSIGNED' AND status = 'ACTIVE';
