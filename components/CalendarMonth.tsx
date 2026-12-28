import React, { useMemo, useState } from 'react';
import { currencySign, parseLocalDate, getMainCurrency } from '../utils';
import { addDays, iso, type CalendarDay, type Occurrence } from '../utils/scheduleModel';
import { cn } from '../lib/utils';
import { Button, IconButton } from './ui/Actions';
import { Amount } from './ui/Money';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const VISIBLE_ITEMS = 2;

const chipTone = (o: Occurrence) => (o.status === 'overdue' ? 'bg-amber-soft' : o.flow === 'in' ? 'bg-money-in-soft' : o.flow === 'out' ? 'bg-inset' : 'bg-blue-soft');
const isMovable = (o: Occurrence) => (o.source === 'recurring' || o.source === 'bill') && !o.isReadOnly && o.status !== 'paid';
const compactCash = (value: number) => {
  const sign = currencySign(getMainCurrency());
  const abs = Math.abs(value);
  const body = abs >= 1000 ? `${Math.round(abs / 100) / 10}k` : `${Math.round(abs)}`;
  return value < 0 ? `-${sign}${body}` : `${sign}${body}`;
};

const LEGEND = [
  { label: 'In', cls: 'bg-money-in-soft border-money-in/30' },
  { label: 'Out', cls: 'bg-inset border-line-strong' },
  { label: 'Transfer', cls: 'bg-blue-soft border-blue/30' },
  { label: 'Overdue', cls: 'bg-amber-soft border-amber/40' },
  { label: 'Goal', cls: 'bg-primary-soft border-dashed border-primary/50' },
];

interface CalendarMonthProps {
  label: string;
  days: CalendarDay[];
  today: string;
  selected: string;
  goals: Map<string, string[]>;
  /** Projected closing balance per YYYY-MM-DD when accounts are scoped. */
  dailyBalances?: Map<string, number>;
  /** Ledger rows per past day, for the actual layer (P2-01). */
  actuals?: Map<string, { booked: number; pending: number }>;
  /** Week view: one row, every item shown, and the arrows step a week. */
  unit?: 'month' | 'week';
  onSelect: (date: string) => void;
  onMonth: (offset: number) => void;
  onToday: () => void;
  onMove?: (occurrence: Occurrence, toDate: string) => void;
}

const dayLabel = (day: CalendarDay, goals: string[], actual?: { booked: number; pending: number }) => {
  const date = parseLocalDate(day.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const count = day.items.length + goals.length;
  const ledger = actual ? `${actual.booked ? `, ${actual.booked} booked` : ''}${actual.pending ? `, ${actual.pending} pending` : ''}` : '';
  return `${date}, ${count === 0 ? 'nothing planned' : `${count} ${count === 1 ? 'item' : 'items'}`}${ledger}`;
};

/** The month, with what lands on each day (D-007). Select a day to see it beside the grid. */
export const CalendarMonth: React.FC<CalendarMonthProps> = ({ label, days, today, selected, goals, dailyBalances, actuals, unit = 'month', onSelect, onMonth, onToday, onMove }) => {
  const visible = unit === 'week' ? Infinity : VISIBLE_ITEMS;
  const [dragging, setDragging] = useState<Occurrence | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const weeks = useMemo(() => {
    const rows: CalendarDay[][] = [];
    for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7));
    return rows.filter(row => row.some(day => day.inMonth));
  }, [days]);

  return (
    <section aria-label="Month" className="surface-card min-w-0 rounded-[var(--radius-xl)] p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="type-section-title text-ink" aria-live="polite">{label}</h2>
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" onPress={onToday}>Today</Button>
          <IconButton icon="chevron_left" label={`Previous ${unit}`} onPress={() => onMonth(-1)} />
          <IconButton icon="chevron_right" label={`Next ${unit}`} onPress={() => onMonth(1)} />
        </div>
      </div>
      <div role="grid" aria-label={label} className="grid gap-1.5">
        <div role="row" className="grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map(day => <span key={day} role="columnheader" className="type-caption px-1 text-muted">{day}</span>)}
        </div>
        {weeks.map(week => (
          <div key={week[0].date} role="row" className="grid grid-cols-7 gap-1.5">
            {week.map(day => {
              const dayGoals = goals.get(day.date) ?? [];
              const isSelected = day.date === selected;
              const isDropTarget = dropDate === day.date && !!dragging && dragging.date !== day.date;
              const shown = day.items.slice(0, visible);
              const remainingSlots = Math.max(0, visible === Infinity ? Infinity : visible - shown.length);
              const shownGoals = dayGoals.slice(0, remainingSlots);
              const actual = actuals?.get(day.date);
              const balance = dailyBalances?.get(day.date);
              const extra = (day.items.length - shown.length) + (dayGoals.length - shownGoals.length);
              return (
                <button
                  key={day.date}
                  type="button"
                  role="gridcell"
                  aria-selected={isSelected}
                  aria-label={dayLabel(day, dayGoals, actual)}
                  onClick={() => onSelect(day.date)}
                  onDragOver={onMove && dragging ? e => { e.preventDefault(); setDropDate(day.date); } : undefined}
                  onDragLeave={onMove ? () => setDropDate(current => (current === day.date ? null : current)) : undefined}
                  onDrop={onMove && dragging ? e => {
                    e.preventDefault();
                    const moved = dragging;
                    setDragging(null);
                    setDropDate(null);
                    if (moved.date !== day.date) onMove(moved, day.date);
                  } : undefined}
                  className={cn(
                    'flex min-h-24 min-w-0 cursor-pointer flex-col gap-1 rounded-[var(--radius-md)] border p-1.5 text-left transition-colors duration-[var(--duration-fast)] hover:border-line-strong',
                    day.inMonth || unit === 'week' ? 'bg-inset' : 'opacity-50',
                    unit === 'week' && 'min-h-40',
                    isDropTarget ? 'border-primary ring-2 ring-primary/30' : isSelected ? 'border-pill' : 'border-transparent'
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={cn('type-caption flex size-6 shrink-0 items-center justify-center rounded-full', day.date === today ? 'bg-pill text-on-pill' : 'text-ink')}>{parseLocalDate(day.date).getDate()}</span>
                    {balance !== undefined && (
                      <span className={cn('truncate text-[10px] font-medium tabular-nums privacy-blur', balance < 0 ? 'text-money-out' : 'text-muted')}>
                        {compactCash(balance)}
                      </span>
                    )}
                  </div>
                  {shown.map(item => {
                    const canDrag = !!onMove && isMovable(item);
                    return (
                      <span
                        key={item.key}
                        draggable={canDrag}
                        onDragStart={canDrag ? e => {
                          e.stopPropagation();
                          e.dataTransfer.effectAllowed = 'move';
                          setDragging(item);
                        } : undefined}
                        onDragEnd={canDrag ? () => { setDragging(null); setDropDate(null); } : undefined}
                        className={cn('truncate rounded-[6px] px-1.5 py-0.5 text-[.6875rem] font-semibold text-ink', chipTone(item), item.status === 'skipped' && 'line-through opacity-60', canDrag && 'cursor-grab active:cursor-grabbing')}
                      >
                        {item.merchant || item.description}
                      </span>
                    );
                  })}
                  {shownGoals.map((goalName, idx) => (
                    <span key={`goal-${idx}-${goalName}`} className="truncate rounded-[6px] border border-dashed border-primary/45 bg-primary-soft px-1.5 py-0.5 text-[.6875rem] font-semibold text-primary">
                      {goalName}
                    </span>
                  ))}
                  {extra > 0 && <span className="px-1 text-[.6875rem] font-semibold text-muted">+{extra} more</span>}
                  {actual && (
                    <span aria-hidden="true" className="mt-auto truncate px-1 text-[.6875rem] text-muted">
                      {[actual.booked ? `${actual.booked} booked` : '', actual.pending ? `${actual.pending} pending` : ''].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2.5" aria-label="Calendar legend">
        {LEGEND.map(entry => (
          <li key={entry.label} className="type-caption flex items-center gap-1.5 text-muted">
            <span aria-hidden="true" className={cn('size-2.5 rounded-[3px] border', entry.cls)} />
            <span>{entry.label}</span>
          </li>
        ))}
        <li className="type-caption flex items-center gap-1.5 text-muted">
          <span className="line-through opacity-60">Skipped</span>
        </li>
        {onMove && <li className="type-caption ml-auto text-muted">Drag a bill chip to move its date</li>}
      </ul>
    </section>
  );
};

interface CalendarWeekProps {
  days: CalendarDay[];
  today: string;
  selected: string;
  onSelect: (date: string) => void;
  onWeek: (offset: number) => void;
}

/** The phone's week strip (D-007): one week, with a dot on busy days. */
export const CalendarWeek: React.FC<CalendarWeekProps> = ({ days, today, selected, onSelect, onWeek }) => (
  <section aria-label="Week" className="surface-card flex items-center rounded-[var(--radius-xl)] p-1">
    <IconButton icon="chevron_left" label="Previous week" onPress={() => onWeek(-7)} />
    <div className="grid min-w-0 flex-1 grid-cols-7">
      {days.map(day => {
        const date = parseLocalDate(day.date);
        const isSelected = day.date === selected;
        return (
          <button key={day.date} type="button" aria-pressed={isSelected} onClick={() => onSelect(day.date)} className={cn('flex min-h-14 min-w-0 cursor-pointer flex-col items-center justify-center rounded-[var(--radius-md)]', isSelected && 'bg-pill text-on-pill')}>
            <span className={cn('type-caption', !isSelected && 'text-muted')}>{date.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
            <span className={cn('type-body-strong', !isSelected && (day.date === today ? 'text-primary' : 'text-ink'))}>{date.getDate()}</span>
            <span aria-hidden="true" className={cn('size-1 rounded-full', day.items.length ? (isSelected ? 'bg-on-pill' : 'bg-ink') : 'bg-transparent')} />
          </button>
        );
      })}
    </div>
    <IconButton icon="chevron_right" label="Next week" onPress={() => onWeek(7)} />
  </section>
);

/** The seven days around a date, Monday first. */
export const weekOf = (date: string, days: CalendarDay[]) => {
  const start = parseLocalDate(date);
  const monday = addDays(start, -((start.getDay() + 6) % 7));
  const from = iso(monday);
  const to = iso(addDays(monday, 6));
  return days.filter(day => day.date >= from && day.date <= to);
};

export const FlowTotal: React.FC<{ day: CalendarDay }> = ({ day }) => (
  <p className="type-caption text-muted">
    {day.in > 0 && <>In <Amount value={day.in} currency={getMainCurrency()} /> </>}
    {day.out > 0 && <>Out <Amount value={day.out} currency={getMainCurrency()} /></>}
  </p>
);
