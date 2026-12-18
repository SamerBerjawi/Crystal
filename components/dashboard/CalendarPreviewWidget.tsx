import React, { useMemo, useState } from 'react';
import type { Currency } from '../../types';
import type { CalendarDotKind, CalendarPreviewMonth } from '../../utils/dashboardPhase4Model';
import { Button } from '../ui/Actions';
import { Amount } from '../ui/Money';
import { cn } from '../../lib/utils';

const DOT_COLOR: Record<CalendarDotKind, string> = {
  income: 'bg-money-in',
  bill: 'bg-money-out',
  goal: 'bg-primary',
  expense: 'bg-amber',
};

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

interface CalendarPreviewWidgetProps {
  calendar: CalendarPreviewMonth;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenCalendar: () => void;
  size?: 's' | 'm' | 'l';
}

const CalendarPreviewWidget: React.FC<CalendarPreviewWidgetProps> = ({
  calendar,
  currency,
  eurToDisplay,
  onOpenCalendar,
}) => {
  const defaultDate = useMemo(
    () => calendar.days.find(d => d.isToday)?.date ?? calendar.days[0]?.date ?? '',
    [calendar.days],
  );
  const [selectedDate, setSelectedDate] = useState(defaultDate);

  const selectedDay = useMemo(
    () => calendar.days.find(d => d.date === selectedDate) ?? calendar.days.find(d => d.isToday) ?? calendar.days[0],
    [calendar.days, selectedDate],
  );

  return (
    <div className="flex h-full flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="type-body-strong text-ink">{calendar.monthLabel}</span>
        <Button size="sm" variant="ghost" icon="chevron_right" onPress={onOpenCalendar}>
          Calendar
        </Button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((d, idx) => (
          <span key={idx} className="type-caption font-semibold text-muted">{d}</span>
        ))}
        {Array.from({ length: calendar.leadingEmptyDays }).map((_, idx) => (
          <span key={`empty-${idx}`} aria-hidden="true" />
        ))}
        {calendar.days.map(day => {
          const isSelected = selectedDay?.date === day.date;
          return (
            <button
              key={day.date}
              type="button"
              onClick={() => setSelectedDate(day.date)}
              aria-label={`${day.dayOfMonth}, ${day.items.length} events`}
              className={cn(
                'flex h-8 cursor-pointer flex-col items-center justify-center rounded-[var(--radius-sm)] transition-colors',
                isSelected
                  ? 'bg-pill text-on-pill'
                  : day.isToday
                    ? 'bg-primary-soft text-ink ring-1 ring-primary'
                    : 'text-ink hover:bg-inset',
              )}
            >
              <span className="type-caption leading-none font-semibold tabular-nums">{day.dayOfMonth}</span>
              <span className="mt-1 flex h-1 items-center gap-0.5">
                {day.dots.map(dot => (
                  <span
                    key={dot}
                    className={cn('size-1 rounded-full', isSelected ? 'bg-on-pill' : DOT_COLOR[dot])}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-line pt-2">
        {selectedDay && selectedDay.items.length > 0 ? (
          <ul className="space-y-1">
            {selectedDay.items.slice(0, 2).map(item => (
              <li key={item.id} className="flex items-center justify-between gap-2 type-caption">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={cn('size-1.5 shrink-0 rounded-full', DOT_COLOR[item.kind])} />
                  <span className="truncate text-ink">{item.title}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  <Amount value={eurToDisplay(item.amount)} currency={currency} tone="flow" />
                </span>
              </li>
            ))}
            {selectedDay.items.length > 2 && (
              <li className="type-caption text-muted">+{selectedDay.items.length - 2} more</li>
            )}
          </ul>
        ) : (
          <p className="type-caption text-muted">No events on day {selectedDay?.dayOfMonth ?? ''}</p>
        )}
      </div>
    </div>
  );
};

export default CalendarPreviewWidget;
