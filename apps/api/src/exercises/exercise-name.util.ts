/** Normalize exercise names for duplicate detection (case/accent/whitespace insensitive). */
export function normalizeExerciseName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

const SMALL_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'sem', 'para', 'a', 'o']);

/** Canonical display spelling for global catalog names (pt-BR title case). */
export function titleCaseExerciseName(name: string): string {
  const parts = name.trim().replace(/\s+/g, ' ').split(' ');
  return parts
    .map((word, index) => {
      const lower = word.toLocaleLowerCase('pt-BR');
      if (index > 0 && SMALL_WORDS.has(lower)) return lower;
      if (!lower) return lower;
      return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
    })
    .join(' ');
}
