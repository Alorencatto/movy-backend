export function assertHealthMetricsWindow(from: Date, to: Date, maxDays = 366): void {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new Error('INVALID_RANGE');
  }
  if (to < from) {
    throw new Error('INVALID_RANGE_ORDER');
  }
  const spanMs = to.getTime() - from.getTime();
  const maxMs = maxDays * 24 * 60 * 60 * 1000;
  if (spanMs > maxMs) {
    throw new Error('RANGE_TOO_LARGE');
  }
}

export interface HealthMetricSummaryInput {
  type: string;
  unit: string;
  value: number;
}

export interface HealthMetricTypeSummary {
  type: string;
  unit: string;
  count: number;
  min: number;
  max: number;
  avg: number;
  sum: number;
}

export function aggregateHealthMetricSummary(
  samples: HealthMetricSummaryInput[],
): HealthMetricTypeSummary[] {
  const groups = new Map<
    string,
    { type: string; unit: string; count: number; min: number; max: number; sum: number }
  >();

  for (const sample of samples) {
    const key = `${sample.type}\0${sample.unit}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        type: sample.type,
        unit: sample.unit,
        count: 1,
        min: sample.value,
        max: sample.value,
        sum: sample.value,
      });
      continue;
    }
    existing.count += 1;
    existing.min = Math.min(existing.min, sample.value);
    existing.max = Math.max(existing.max, sample.value);
    existing.sum += sample.value;
  }

  return Array.from(groups.values())
    .map((group) => ({
      type: group.type,
      unit: group.unit,
      count: group.count,
      min: group.min,
      max: group.max,
      avg: group.sum / group.count,
      sum: group.sum,
    }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.unit.localeCompare(b.unit));
}
