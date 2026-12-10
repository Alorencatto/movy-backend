CREATE TABLE "anamnesis_versions" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "height_cm" DOUBLE PRECISION,
    "weight_kg" DOUBLE PRECISION,
    "injuries" VARCHAR(2000),
    "conditions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "medications" VARCHAR(2000),
    "surgeries" VARCHAR(2000),
    "activity_level" VARCHAR(16),
    "parq_answers" JSONB,
    "notes" VARCHAR(2000),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID NOT NULL,
    CONSTRAINT "anamnesis_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "anamnesis_versions_student_id_fkey" FOREIGN KEY ("student_id")
      REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_anamnesis_student_version"
ON "anamnesis_versions" ("student_id", "updated_at" DESC, "id" DESC);
