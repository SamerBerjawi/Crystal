import type { ForecastEvent } from './forecastModel';

export function calendarFeedDates(
  events: readonly { date: string; kind: ForecastEvent['kind']; legs: readonly { accountId: string | null; amount: number }[] }[],
  from: string,
  through: string,
): string[] {
  return [...new Set(events.filter(event => event.kind !== 'ledger' && event.date >= from && event.date <= through
    && event.legs.some(leg => leg.accountId !== null && leg.amount !== 0)).map(event => event.date))].sort();
}
