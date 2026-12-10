ALTER TYPE "LinkStatus" ADD VALUE 'INACTIVE';

CREATE TYPE "StudentGoal" AS ENUM ('HYPERTROPHY', 'WEIGHT_LOSS', 'CONDITIONING', 'RUNNING', 'HEALTH', 'OTHER');

ALTER TABLE "trainer_student_links"
  ADD COLUMN "student_name" VARCHAR(150),
  ADD COLUMN "invitee_email" VARCHAR(255),
  ADD COLUMN "whatsapp" VARCHAR(16),
  ADD COLUMN "birth_date" DATE,
  ADD COLUMN "goal" "StudentGoal",
  ADD COLUMN "goal_notes" VARCHAR(1000);

ALTER TABLE "invitations"
  ADD COLUMN "student_name" VARCHAR(150),
  ADD COLUMN "whatsapp" VARCHAR(16),
  ADD COLUMN "birth_date" DATE,
  ADD COLUMN "goal" "StudentGoal",
  ADD COLUMN "goal_notes" VARCHAR(1000);

CREATE UNIQUE INDEX "uq_open_trainer_student_pair"
  ON "trainer_student_links" ("trainer_id", "student_id")
  WHERE "status" <> 'ENDED';

DROP INDEX "uq_active_trainer_student_pair";
