-- AlterEnum
ALTER TYPE "PlannedSetType" ADD VALUE 'DROP';

-- AlterTable
ALTER TABLE "exercises" ADD COLUMN "video_url" VARCHAR(2048);

-- AlterTable
ALTER TABLE "workout_sessions" ADD COLUMN "edited_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "session_sets" ADD COLUMN "notes" VARCHAR(500);
