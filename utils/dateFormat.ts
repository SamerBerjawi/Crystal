let activeDateFormat: string | undefined;
let activeTimeZone: string | undefined;

export const setDateFormatPreference = (format?: string): void => {
  activeDateFormat = format || undefined;
};

export const getDateFormatPreference = (): string | undefined => activeDateFormat;

export const setTimeZonePreference = (tz?: string): void => {
  if (!tz || tz === 'local') {
    activeTimeZone = undefined;
    return;
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    activeTimeZone = tz;
  } catch {
    activeTimeZone = undefined;
  }
};

export const getTimeZonePreference = (): string | undefined => activeTimeZone;

const tzOpt = (): { timeZone?: string } => (activeTimeZone ? { timeZone: activeTimeZone } : {});

const pad2 = (n: number) => String(n).padStart(2, '0');
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Formats a `Date` as `YYYY-MM-DD` in the active timezone (or local timezone). */
const dayKeyInTz = (date: Date): string => {
  if (!activeTimeZone) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: activeTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find(p => p.type === 'year')?.value;
  const m = parts.find(p => p.type === 'month')?.value;
  const d = parts.find(p => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
};

/**
 * Normalizes numbers (Unix seconds vs ms), ISO strings, space-separated date
 * strings, and Date objects into a single valid Date — or null on failure.
 */
export function parseFlexibleDate(
  input?: string | number | Date | null,
): Date | null {
  if (!input) return null;
  if (input instanceof Date) return isNaN(input.getTime()) ? null : input;

  if (typeof input === 'number') {
    // 10-digit timestamps are in seconds — convert to milliseconds
    const ms = input < 1e11 ? input * 1000 : input;
    const d = new Date(ms);
    return isNaN(d.getTime()) ? null : d;
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unavailable') return null;

    // Numeric string (seconds or milliseconds)
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const num = parseFloat(trimmed);
      const ms = num < 1e11 ? num * 1000 : num;
      const d = new Date(ms);
      if (!isNaN(d.getTime())) return d;
    }

    // Standard ISO 8601
    let d = new Date(trimmed);
    if (!isNaN(d.getTime())) return d;

    // Fallback: "YYYY-MM-DD HH:mm:ss" (space-separated)
    if (trimmed.includes(' ')) {
      d = new Date(trimmed.replace(' ', 'T'));
      if (!isNaN(d.getTime())) return d;
    }
  }

  return null;
}

/**
 * Returns a human-readable, context-aware date/time string honoring the user's configured timezone.
 */
export function formatLastUpdated(
  dateInput?: string | number | Date | null,
  options: { includeRelative?: boolean } = { includeRelative: false },
): string {
  if (!dateInput) return 'Unavailable';
  if (dateInput === 'Just now') return 'Just now';

  const date = parseFlexibleDate(dateInput);
  if (!date) return String(dateInput);

  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  const diffMin = Math.floor(diffSec / 60);

  const timeOnly = date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...tzOpt(),
  });

  const dateKey = dayKeyInTz(date);
  const todayKey = dayKeyInTz(now);
  const yesterdayKey = dayKeyInTz(new Date(now.getTime() - 86_400_000));
  const isToday = dateKey === todayKey;
  const isYesterday = dateKey === yesterdayKey;

  let formatted = '';
  if (isToday) {
    formatted = `Today at ${timeOnly}`;
  } else if (isYesterday) {
    formatted = `Yesterday at ${timeOnly}`;
  } else if (dateKey.slice(0, 4) === todayKey.slice(0, 4)) {
    const monthDay = date.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      ...tzOpt(),
    });
    formatted = `${monthDay} at ${timeOnly}`;
  } else {
    const fullDate = date.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      ...tzOpt(),
    });
    formatted = `${fullDate} at ${timeOnly}`;
  }

  if (options.includeRelative && diffMin < 60 && diffSec >= 0) {
    const rel = diffSec < 60 ? 'Just now' : `${diffMin}m ago`;
    return `${formatted} (${rel})`;
  }

  return formatted;
}

/** Formats a timestamp with the user's configured timezone. */
export function formatDateTimeInTz(
  dateInput?: string | number | Date | null,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = parseFlexibleDate(dateInput);
  if (!date) return '';
  return date.toLocaleString(undefined, { ...options, ...tzOpt() });
}

/**
 * A `YYYY-MM-DD` day for display. Honors the user's configured `dateFormat` when set,
 * otherwise falls back to "12 Mar" (or "12 Mar 2025" outside the current year).
 */
export function formatShortDate(
  iso?: string | null,
  today: Date = new Date(),
  dateFormatOverride?: string,
): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = new Date(year, monthIdx, day);
  const fmt = (dateFormatOverride ?? activeDateFormat ?? '').trim().toUpperCase();

  if (fmt === 'EEE, D MMM YYYY') {
    return `${SHORT_DAYS[d.getDay()]}, ${day} ${SHORT_MONTHS[monthIdx]} ${year}`;
  }
  if (fmt === 'DD/MM/YYYY') return `${pad2(day)}/${pad2(monthIdx + 1)}/${year}`;
  if (fmt === 'MM/DD/YYYY') return `${pad2(monthIdx + 1)}/${pad2(day)}/${year}`;
  if (fmt === 'YYYY-MM-DD') return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
  if (fmt === 'DD.MM.YYYY') return `${pad2(day)}.${pad2(monthIdx + 1)}.${year}`;

  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}
