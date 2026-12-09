-- CreateEnum
CREATE TYPE "WorkoutModality" AS ENUM ('STRENGTH', 'RUNNING');
CREATE TYPE "RunWorkoutType" AS ENUM ('EASY', 'TEMPO', 'INTERVAL', 'LONG', 'RECOVERY', 'CUSTOM');
CREATE TYPE "WorkoutSegmentRole" AS ENUM ('WARMUP', 'WORK', 'RECOVERY', 'COOLDOWN', 'REPEAT_GROUP');

-- AlterEnum
ALTER TYPE "ExerciseType" ADD VALUE 'DISTANCE';

-- AlterTable
ALTER TABLE "workouts"
ADD COLUMN "modality" "WorkoutModality" NOT NULL DEFAULT 'STRENGTH',
ADD COLUMN "run_type" "RunWorkoutType";

-- CreateTable
CREATE TABLE "workout_segments" (
    "id" UUID NOT NULL,
    "workout_id" UUID NOT NULL,
    "parent_id" UUID,
    "position" INTEGER NOT NULL,
    "role" "WorkoutSegmentRole" NOT NULL,
    "repeat_count" INTEGER,
    "target_distance_meters" INTEGER,
    "target_duration_seconds" INTEGER,
    "target_pace_sec_per_km_min" INTEGER,
    "target_pace_sec_per_km_max" INTEGER,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workout_segments_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "workout_segments"
ADD CONSTRAINT "workout_segments_workout_id_fkey"
FOREIGN KEY ("workout_id") REFERENCES "workouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "workout_segments"
ADD CONSTRAINT "workout_segments_parent_id_fkey"
FOREIGN KEY ("parent_id") REFERENCES "workout_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "idx_workout_segments_workout" ON "workout_segments"("workout_id");
CREATE INDEX "idx_workout_segments_parent" ON "workout_segments"("parent_id");

-- Sibling uniqueness (partial indexes because parent_id may be NULL)
CREATE UNIQUE INDEX "uq_workout_segments_root_position"
ON "workout_segments"("workout_id", "position")
WHERE "parent_id" IS NULL;

CREATE UNIQUE INDEX "uq_workout_segments_child_position"
ON "workout_segments"("parent_id", "position")
WHERE "parent_id" IS NOT NULL;
