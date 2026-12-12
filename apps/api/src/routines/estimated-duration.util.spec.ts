import {
  ESTIMATED_DURATION,
  estimateRoutineDurationMinutes,
  estimateRunningDurationSeconds,
  estimateStrengthDurationSeconds,
  estimateWorkoutDurationMinutes,
} from './estimated-duration.util';

describe('estimated-duration.util (BUG-03)', () => {
  describe('strength', () => {
    it('sums sets × (execution + rest) with documented constants', () => {
      // 3 sets × (10 reps × 3s + 90s rest) = 3 × (30 + 90) = 360s → 6 min
      const seconds = estimateStrengthDurationSeconds([
        {
          restSeconds: 60,
          plannedSets: [
            { targetReps: 10, restSeconds: 90 },
            { targetReps: 10, restSeconds: 90 },
            { targetReps: 10, restSeconds: 90 },
          ],
        },
      ]);
      expect(seconds).toBe(360);
      expect(
        estimateWorkoutDurationMinutes({
          modality: 'STRENGTH',
          exercises: [
            {
              restSeconds: 60,
              plannedSets: [
                { targetReps: 10, restSeconds: 90 },
                { targetReps: 10, restSeconds: 90 },
                { targetReps: 10, restSeconds: 90 },
              ],
            },
          ],
        }),
      ).toBe(6);
    });

    it('uses targetSeconds for timed sets and exercise-level rest fallback', () => {
      // hold 45s + default rest 60 (exercise null → DEFAULT) = 105; two sets → 210s → 4 min
      const minutes = estimateWorkoutDurationMinutes({
        modality: 'STRENGTH',
        exercises: [
          {
            restSeconds: null,
            plannedSets: [
              { targetSeconds: 45, restSeconds: null },
              { targetSeconds: 45, restSeconds: null },
            ],
          },
        ],
      });
      expect(minutes).toBe(Math.ceil((45 + ESTIMATED_DURATION.DEFAULT_REST_SECONDS) * 2 / 60));
    });

    it('is round-trip stable when adding and removing an exercise', () => {
      const base = {
        modality: 'STRENGTH' as const,
        exercises: [
          {
            restSeconds: 90,
            plannedSets: [
              { targetReps: 8, restSeconds: 90 },
              { targetReps: 8, restSeconds: 90 },
              { targetReps: 8, restSeconds: 90 },
            ],
          },
        ],
      };
      const original = estimateWorkoutDurationMinutes(base);
      const withExtra = estimateWorkoutDurationMinutes({
        ...base,
        exercises: [
          ...base.exercises,
          {
            restSeconds: 60,
            plannedSets: [{ targetReps: 12, restSeconds: 60 }],
          },
        ],
      });
      expect(withExtra).toBeGreaterThan(original);
      expect(estimateWorkoutDurationMinutes(base)).toBe(original);
    });
  });

  describe('running', () => {
    it('uses prescribed duration when present', () => {
      const seconds = estimateRunningDurationSeconds([
        { role: 'WARMUP', targetDurationSeconds: 300 },
        { role: 'WORK', targetDurationSeconds: 1200 },
        { role: 'COOLDOWN', targetDurationSeconds: 300 },
      ]);
      expect(seconds).toBe(1800);
      expect(
        estimateWorkoutDurationMinutes({
          modality: 'RUNNING',
          segments: [
            { role: 'WARMUP', targetDurationSeconds: 300 },
            { role: 'WORK', targetDurationSeconds: 1200 },
            { role: 'COOLDOWN', targetDurationSeconds: 300 },
          ],
        }),
      ).toBe(30);
    });

    it('estimates distance segments from average pace', () => {
      // 3 km at 6:00–8:00 → avg 7:00 = 420 s/km → 1260s
      const seconds = estimateRunningDurationSeconds([
        {
          role: 'WORK',
          targetDistanceMeters: 3000,
          targetPaceSecPerKmMin: 360,
          targetPaceSecPerKmMax: 480,
        },
      ]);
      expect(seconds).toBe(1260);
    });

    it('multiplies REPEAT_GROUP children by repeatCount', () => {
      // 4 × (400m @ 5:00/km = 120s + recovery 60s) = 720s
      const seconds = estimateRunningDurationSeconds([
        {
          role: 'REPEAT_GROUP',
          repeatCount: 4,
          children: [
            {
              role: 'WORK',
              targetDistanceMeters: 400,
              targetPaceSecPerKmMin: 300,
              targetPaceSecPerKmMax: 300,
            },
            { role: 'RECOVERY', targetDurationSeconds: 60 },
          ],
        },
      ]);
      expect(seconds).toBe(720);
    });

    it('returns to the original estimate after adding and removing a 3 km segment', () => {
      const baseSegments = [
        { role: 'WARMUP', targetDurationSeconds: 300 },
        {
          role: 'WORK',
          targetDistanceMeters: 5000,
          targetPaceSecPerKmMin: 330,
          targetPaceSecPerKmMax: 360,
        },
        { role: 'COOLDOWN', targetDurationSeconds: 300 },
      ];
      const original = estimateWorkoutDurationMinutes({
        modality: 'RUNNING',
        segments: baseSegments,
      });
      const withExtra = estimateWorkoutDurationMinutes({
        modality: 'RUNNING',
        segments: [
          ...baseSegments,
          {
            role: 'WORK',
            targetDistanceMeters: 3000,
            targetPaceSecPerKmMin: 420,
            targetPaceSecPerKmMax: 480,
          },
        ],
      });
      expect(withExtra).toBeGreaterThan(original);
      expect(
        estimateWorkoutDurationMinutes({ modality: 'RUNNING', segments: baseSegments }),
      ).toBe(original);
    });

    it('uses DEFAULT_PACE when distance has no pace band', () => {
      const seconds = estimateRunningDurationSeconds([
        { role: 'WORK', targetDistanceMeters: 1000 },
      ]);
      expect(seconds).toBe(ESTIMATED_DURATION.DEFAULT_PACE_SEC_PER_KM);
    });
  });

  describe('routine aggregate', () => {
    it('sums per-workout minutes for template cards', () => {
      expect(
        estimateRoutineDurationMinutes([
          {
            modality: 'STRENGTH',
            exercises: [
              {
                restSeconds: 60,
                plannedSets: [{ targetReps: 10, restSeconds: 60 }], // 30+60=90s → 2 min
              },
            ],
          },
          {
            modality: 'RUNNING',
            segments: [{ role: 'WORK', targetDurationSeconds: 600 }], // 10 min
          },
        ]),
      ).toBe(12);
    });
  });
});
