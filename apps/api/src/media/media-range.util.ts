export interface ByteRange {
  start: number;
  end: number;
  length: number;
}

/** Parse a single HTTP Range bytes request. Returns null when absent/invalid. */
export function parseBytesRange(rangeHeader: string | undefined, size: number): ByteRange | null {
  if (!rangeHeader || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  let start = match[1] === '' ? NaN : Number(match[1]);
  let end = match[2] === '' ? NaN : Number(match[2]);

  if (Number.isNaN(start) && Number.isNaN(end)) return null;

  if (Number.isNaN(start)) {
    // suffix: bytes=-500
    const suffix = end;
    if (suffix <= 0) return null;
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else if (Number.isNaN(end)) {
    end = size - 1;
  }

  if (start < 0 || end < start || start >= size) return null;
  end = Math.min(end, size - 1);
  return {
    start,
    end,
    length: end - start + 1,
  };
}
