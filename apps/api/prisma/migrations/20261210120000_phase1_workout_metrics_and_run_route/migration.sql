-- AlterTable workout_sessions: optional heart rate and calories for strength sessions
ALTER TABLE "workout_sessions"
  ADD COLUMN "avg_heart_rate" INTEGER,
  ADD COLUMN "max_heart_rate" INTEGER,
  ADD COLUMN "calories" INTEGER;

ALTER TABLE "workout_sessions"
  ADD CONSTRAINT "chk_workout_sessions_avg_hr_range"
    CHECK ("avg_heart_rate" IS NULL OR ("avg_heart_rate" >= 30 AND "avg_heart_rate" <= 250)),
  ADD CONSTRAINT "chk_workout_sessions_max_hr_range"
    CHECK ("max_heart_rate" IS NULL OR ("max_heart_rate" >= 30 AND "max_heart_rate" <= 250)),
  ADD CONSTRAINT "chk_workout_sessions_calories_range"
    CHECK ("calories" IS NULL OR ("calories" >= 0 AND "calories" <= 5000));

-- AlterTable session_runs: optional GPS route polyline and trimmed meters
ALTER TABLE "session_runs"
  ADD COLUMN "route_polyline" TEXT,
  ADD COLUMN "route_trimmed_meters" INTEGER;

ALTER TABLE "session_runs"
  ADD CONSTRAINT "chk_session_runs_route_trimmed_non_negative"
    CHECK ("route_trimmed_meters" IS NULL OR "route_trimmed_meters" >= 0);
