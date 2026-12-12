-- CreateEnum
CREATE TYPE "StudioStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "StudioMemberRole" AS ENUM ('OWNER', 'ADMIN', 'COACH');

-- CreateEnum
CREATE TYPE "StudioStudentStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ENDED');

-- CreateTable
CREATE TABLE "studios" (
    "id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "status" "StudioStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "studios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio_memberships" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "StudioMemberRole" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "studio_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio_students" (
    "id" UUID NOT NULL,
    "studio_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "primary_coach_id" UUID NOT NULL,
    "status" "StudioStudentStatus" NOT NULL DEFAULT 'ACTIVE',
    "accepted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "studio_students_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "invitations" ADD COLUMN "studio_id" UUID;

-- AlterTable
ALTER TABLE "exercises" ADD COLUMN "studio_id" UUID;

-- AlterTable
ALTER TABLE "routines" ADD COLUMN "studio_id" UUID;

-- CreateIndex
CREATE INDEX "idx_studios_status" ON "studios"("status");

-- CreateIndex
CREATE INDEX "idx_studio_memberships_user" ON "studio_memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_studio_memberships_studio_user" ON "studio_memberships"("studio_id", "user_id");

-- CreateIndex
CREATE INDEX "idx_studio_students_studio_status" ON "studio_students"("studio_id", "status");

-- CreateIndex
CREATE INDEX "idx_studio_students_coach_status" ON "studio_students"("primary_coach_id", "status");

-- CreateIndex
CREATE INDEX "idx_studio_students_student_status" ON "studio_students"("student_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_studio_students_studio_student" ON "studio_students"("studio_id", "student_id");

-- CreateIndex
CREATE INDEX "idx_invitations_studio" ON "invitations"("studio_id");

-- CreateIndex
CREATE INDEX "idx_exercises_studio_status" ON "exercises"("studio_id", "status");

-- CreateIndex
CREATE INDEX "idx_routines_studio_kind" ON "routines"("studio_id", "kind");

-- AddForeignKey
ALTER TABLE "studio_memberships" ADD CONSTRAINT "studio_memberships_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_memberships" ADD CONSTRAINT "studio_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_students" ADD CONSTRAINT "studio_students_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_students" ADD CONSTRAINT "studio_students_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_students" ADD CONSTRAINT "studio_students_primary_coach_id_fkey" FOREIGN KEY ("primary_coach_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routines" ADD CONSTRAINT "routines_studio_id_fkey" FOREIGN KEY ("studio_id") REFERENCES "studios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
