-- CreateEnum
CREATE TYPE "WorkoutWeekday" AS ENUM (
    'MONDAY',
    'TUESDAY',
    'WEDNESDAY',
    'THURSDAY',
    'FRIDAY',
    'SATURDAY',
    'SUNDAY'
);

-- AlterTable
ALTER TABLE "workouts"
ADD COLUMN "scheduled_date" DATE,
ADD COLUMN "scheduled_weekday" "WorkoutWeekday";
