-- CreateTable
CREATE TABLE "workout_completions" (
    "id" UUID NOT NULL,
    "trainee_id" UUID NOT NULL,
    "workout_id" UUID NOT NULL,
    "completed_on" DATE NOT NULL,
    "marked_by_id" UUID NOT NULL,
    "notes" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workout_completions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_workout_completions_day" ON "workout_completions"("trainee_id", "workout_id", "completed_on");

-- CreateIndex
CREATE INDEX "idx_workout_completions_trainee_day" ON "workout_completions"("trainee_id", "completed_on");

-- CreateIndex
CREATE INDEX "idx_workout_completions_workout_day" ON "workout_completions"("workout_id", "completed_on");

-- AddForeignKey
ALTER TABLE "workout_completions" ADD CONSTRAINT "workout_completions_trainee_id_fkey" FOREIGN KEY ("trainee_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_completions" ADD CONSTRAINT "workout_completions_workout_id_fkey" FOREIGN KEY ("workout_id") REFERENCES "workouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workout_completions" ADD CONSTRAINT "workout_completions_marked_by_id_fkey" FOREIGN KEY ("marked_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
