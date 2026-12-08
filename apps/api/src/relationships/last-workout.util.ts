/** Whole calendar days in UTC between last workout and "now". */
export function daysSinceUtc(lastWorkoutAt: Date, now: Date = new Date()): number {
  const lastDay = Date.UTC(
    lastWorkoutAt.getUTCFullYear(),
    lastWorkoutAt.getUTCMonth(),
    lastWorkoutAt.getUTCDate(),
  );
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.floor((today - lastDay) / 86_400_000));
}
