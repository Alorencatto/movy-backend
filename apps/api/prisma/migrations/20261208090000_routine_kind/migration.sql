-- CreateEnum
CREATE TYPE "RoutineKind" AS ENUM ('ASSIGNED', 'TEMPLATE');

-- AlterTable
ALTER TABLE "routines" ADD COLUMN "kind" "RoutineKind" NOT NULL DEFAULT 'ASSIGNED';

-- CreateIndex
CREATE INDEX "idx_routines_author_kind" ON "routines"("author_id", "kind");
