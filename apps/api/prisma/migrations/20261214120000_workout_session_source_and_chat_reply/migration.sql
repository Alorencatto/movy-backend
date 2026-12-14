-- CreateEnum
CREATE TYPE "WorkoutSessionSource" AS ENUM ('PHONE', 'APPLE_WATCH', 'WEAR_OS', 'LIVE_CLASS');

-- AlterTable
ALTER TABLE "workout_sessions" ADD COLUMN "source" "WorkoutSessionSource" NOT NULL DEFAULT 'PHONE';

-- AlterTable
ALTER TABLE "chat_messages" ADD COLUMN "workout_session_id" UUID;

-- AddForeignKey
ALTER TABLE "chat_messages"
  ADD CONSTRAINT "chat_messages_workout_session_id_fkey"
  FOREIGN KEY ("workout_session_id") REFERENCES "workout_sessions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "idx_chat_messages_workout_session" ON "chat_messages"("workout_session_id", "created_at" DESC);
