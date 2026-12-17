import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

export const calendarFeedSchema = z.strictObject({ dates: z.array(date).max(365) });

export function calendarFeedBody(dates: string[], updated: Date, id = 'planning'): string {
    const stamp = updated.toISOString().replace(/[-:]|\.\d{3}/g, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Crystal//Planning Calendar//EN', 'CALSCALE:GREGORIAN'];
    for (const date of [...new Set(dates)].sort()) {
        const day = date.replace(/-/g, '');
        lines.push('BEGIN:VEVENT', `UID:${day}-${id}@crystal`, `DTSTAMP:${stamp}`,
            `DTSTART;VALUE=DATE:${day}`, 'SUMMARY:Planned movement', 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    return [...lines, 'END:VCALENDAR', ''].join('\r\n');
}
