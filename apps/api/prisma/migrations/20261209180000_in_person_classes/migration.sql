-- CreateEnum
CREATE TYPE "InPersonClassStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateTable
CREATE TABLE "in_person_classes" (
    "id" UUID NOT NULL,
    "trainer_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "InPersonClassStatus" NOT NULL DEFAULT 'SCHEDULED',
    "title" VARCHAR(150),
    "location" VARCHAR(200),
    "notes" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "in_person_classes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_in_person_classes_trainer_starts" ON "in_person_classes"("trainer_id", "starts_at");

-- CreateIndex
CREATE INDEX "idx_in_person_classes_student_starts" ON "in_person_classes"("student_id", "starts_at");

-- CreateIndex
CREATE INDEX "idx_in_person_classes_trainer_status" ON "in_person_classes"("trainer_id", "status");

-- AddForeignKey
ALTER TABLE "in_person_classes" ADD CONSTRAINT "in_person_classes_trainer_id_fkey" FOREIGN KEY ("trainer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_person_classes" ADD CONSTRAINT "in_person_classes_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
