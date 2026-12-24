import type { RetrievalFilters } from '../interfaces/index.js';

/**
 * Converts a Date or YYYY-MM-DD string into UTC day start/end epoch milliseconds.
 * Returns null if input is absent/invalid.
 */
export function parseTargetDateWindow(
  targetDate: Date | string | null | undefined
): { dateStr: string; startTs: number; endTs: number } | null {
  if (!targetDate) return null;
  const dateObj = targetDate instanceof Date ? targetDate : new Date(targetDate);
  if (Number.isNaN(dateObj.getTime())) {
    return null;
  }
  const dateStr = dateObj.toISOString().slice(0, 10);
  const startTs = Date.parse(`${dateStr}T00:00:00.000Z`);
  const endTs = Date.parse(`${dateStr}T23:59:59.999Z`);
  return { dateStr, startTs, endTs };
}

export function dateToUtcStartTs(date: Date | null | undefined): number | null {
  if (!date) return null;
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const dateStr = d.toISOString().slice(0, 10);
  return Date.parse(`${dateStr}T00:00:00.000Z`);
}

export function dateToUtcEndTs(date: Date | null | undefined): number | null {
  if (!date) return null;
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const dateStr = d.toISOString().slice(0, 10);
  return Date.parse(`${dateStr}T23:59:59.999Z`);
}

/**
 * Checks whether a candidate's [validFromTs, validUntilTs] window covers the target date.
 * Unknown dates (validFromTs === null && validUntilTs === null) are NOT silently assumed
 * valid — they are included only when includeUnknownDates !== false, and flagged separately.
 */
export function matchesTemporalFilter(
  validFromTs: number | null,
  validUntilTs: number | null,
  filters?: RetrievalFilters
): { matches: boolean; dateMatchStatus: 'EXACT_WINDOW' | 'OPEN_ENDED_MATCH' | 'UNKNOWN_DATE' | 'NO_DATE_FILTER' } {
  const window = parseTargetDateWindow(filters?.targetDate);
  if (!window) {
    return { matches: true, dateMatchStatus: 'NO_DATE_FILTER' };
  }

  const hasKnownDates = validFromTs !== null || validUntilTs !== null;
  if (!hasKnownDates) {
    return {
      matches: Boolean(filters?.includeUnknownDates),
      dateMatchStatus: 'UNKNOWN_DATE',
    };
  }

  if (validFromTs !== null && validFromTs > window.endTs) {
    return { matches: false, dateMatchStatus: 'EXACT_WINDOW' };
  }
  if (validUntilTs !== null && validUntilTs < window.startTs) {
    return { matches: false, dateMatchStatus: 'EXACT_WINDOW' };
  }

  if (validFromTs !== null && validUntilTs !== null) {
    return { matches: true, dateMatchStatus: 'EXACT_WINDOW' };
  }
  return { matches: true, dateMatchStatus: 'OPEN_ENDED_MATCH' };
}
