/** A per-series closure list affects expected dates and leaves recurrence keys intact. */
export function moveOffClosedDays(date: string, strategy: string, closedDates: readonly string[]): string {
    if (strategy !== 'before' && strategy !== 'after') return date;
    const day = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(day.getTime())) return date;
    const closures = new Set(closedDates);
    const step = strategy === 'before' ? -1 : 1;
    let iso = date;
    while (day.getUTCDay() === 0 || day.getUTCDay() === 6 || closures.has(iso)) {
        day.setUTCDate(day.getUTCDate() + step);
        iso = day.toISOString().slice(0, 10);
    }
    return iso;
}

/** Each listed closure can extend a weekend shift by at most three days. */
export const closureScanPadding = (closedDates?: readonly string[]): number =>
    Array.isArray(closedDates) && closedDates.length ? 7 + 3 * closedDates.length : 0;

export default { moveOffClosedDays, closureScanPadding };
