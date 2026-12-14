import { rrulestr } from 'rrule';

/** Per-occurrence override stored in the shared `RecurrenceException` table. */
export interface ExceptionOverride {
  status?: string | null;
  newDate?: string | null;
  title?: string | null;
}
export type ExceptionMap = Record<string, ExceptionOverride>;

export const toDateStr = (d: Date) =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toDateStr(d);
};

/** Read-expansion window: 90 days of history to 365 days ahead of `today`. */
export const recurrenceWindow = (today: string) => ({ start: addDays(today, -90), end: addDays(today, 365) });

/** The rule anchored at noon UTC on `dtstart`, or null when it does not parse. */
function parseRule(rrule: string, dtstart: string) {
  try {
    return rrulestr(`DTSTART:${dtstart.replace(/-/g, '')}T120000Z\nRRULE:${rrule}`);
  } catch {
    return null;
  }
}

/** Occurrence dates (yyyy-MM-dd) of an RRULE between two inclusive dates. */
export function expandDates(rrule: string, dtstart: string, start: string, end: string): string[] {
  const rule = parseRule(rrule, dtstart);
  if (!rule) return [];
  return [...new Set(rule.between(new Date(`${start}T00:00:00Z`), new Date(`${end}T23:59:59Z`), true).map(toDateStr))];
}

/**
 * A recurring task is shown as one row: its next occurrence (from today) that has not
 * been completed or skipped.
 */
export function nextTaskOccurrence(rrule: string, dtstart: string, id: string, today: string, exceptions: ExceptionMap): string | null {
  const rule = parseRule(rrule, dtstart);
  if (!rule) return null;
  const { end } = recurrenceWindow(today);
  let next: string | null = null;
  // Walk the rule and stop at the first open date: expanding the whole year ahead cost more CPU than a free Workers request allows.
  rule.all(at => {
    const date = toDateStr(at);
    if (date > end) return false;
    const status = exceptions[`${id}::${date}`]?.status;
    if (date < today || status === 'completed' || status === 'cancelled') return true;
    next = date;
    return false;
  });
  return next;
}

/** Expands recurring calendar events into concrete instances, applying overrides. */
export function expandEvent<T extends { id: string; date: string; title: string; rrule: string | null; dtstart: string | null }>(
  event: T,
  today: string,
  exceptions: ExceptionMap,
) {
  if (!event.rrule || !event.dtstart) return [{ ...event, isRecurring: false, occurrenceDate: null as string | null }];
  const { start, end } = recurrenceWindow(today);
  return expandDates(event.rrule, event.dtstart, start, end).flatMap(date => {
    const ex = exceptions[`${event.id}::${date}`];
    if (ex?.status === 'cancelled') return [];
    return [{ ...event, date: ex?.newDate || date, title: ex?.title || event.title, isRecurring: true, occurrenceDate: date as string | null }];
  });
}
