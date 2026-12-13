-- Curated Movy system templates (read-only for personals).
ALTER TABLE "routines" ADD COLUMN "is_system" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "idx_routines_kind_is_system" ON "routines"("kind", "is_system");
