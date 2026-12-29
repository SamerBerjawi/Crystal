import React, { useMemo, useState } from 'react';
import Icon from '../ui/Icon';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIsoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function parseIsoParts(iso?: string | null): { year: number; month: number; day: number } | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (!Number.isInteger(year) || month < 0 || month > 11 || day < 1 || day > 31) return null;
  const check = new Date(year, month, day);
  if (check.getFullYear() !== year || check.getMonth() !== month || check.getDate() !== day) return null;
  return { year, month, day };
}

function getTodayIso(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Formats `YYYY-MM-DD` without timezone shift, matching the user's preferred date format. */
export function formatMobileDate(iso?: string | null, dateFormat?: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return '';
  const dd = pad2(parts.day);
  const mm = pad2(parts.month + 1);
  const yyyy = String(parts.year);

  switch (dateFormat) {
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`;
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    case 'DD.MM.YYYY':
      return `${dd}.${mm}.${yyyy}`;
    case 'EEE, D MMM YYYY': {
      const weekday = DAYS_SHORT[new Date(parts.year, parts.month, parts.day).getDay()];
      return `${weekday}, ${parts.day} ${MONTHS_SHORT[parts.month]} ${yyyy}`;
    }
    default:
      return `${parts.day} ${MONTHS_SHORT[parts.month]} ${yyyy}`;
  }
}

export interface MobileDateCalendarProps {
  value?: string | null;
  onSelect: (iso: string) => void;
}

/** Native iOS-style month grid calendar designed for bottom sheets and in-sheet push navigation. */
export const MobileDateCalendar: React.FC<MobileDateCalendarProps> = ({ value, onSelect }) => {
  const todayIso = useMemo(getTodayIso, []);
  const selectedParts = parseIsoParts(value);
  const initialDate = selectedParts
    ? { year: selectedParts.year, month: selectedParts.month }
    : { year: new Date().getFullYear(), month: new Date().getMonth() };

  const [view, setView] = useState(initialDate);
  const [showMonthYear, setShowMonthYear] = useState(false);

  const cells = useMemo(() => {
    const first = new Date(view.year, view.month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday-first
    const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
    const grid: (number | null)[] = [];
    for (let i = 0; i < startOffset; i++) grid.push(null);
    for (let d = 1; d <= daysInMonth; d++) grid.push(d);
    while (grid.length % 7 !== 0) grid.push(null);
    return grid;
  }, [view.year, view.month]);

  const shiftMonth = (delta: number) => {
    haptics.selection();
    setView(prev => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const shiftYear = (delta: number) => {
    haptics.selection();
    setView(prev => ({ ...prev, year: prev.year + delta }));
  };

  const pickDay = (day: number) => {
    haptics.selection();
    onSelect(toIsoDate(view.year, view.month, day));
  };

  const pickToday = () => {
    const now = new Date();
    haptics.selection();
    setView({ year: now.getFullYear(), month: now.getMonth() });
    setShowMonthYear(false);
    onSelect(todayIso);
  };

  const selectedLabel = selectedParts
    ? `${selectedParts.day} ${MONTHS_SHORT[selectedParts.month]} ${selectedParts.year}`
    : 'No date selected';

  return (
    <div className="space-y-4 pb-2" data-no-swipe="true">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => (showMonthYear ? shiftYear(-1) : shiftMonth(-1))}
          aria-label={showMonthYear ? 'Previous year' : 'Previous month'}
          className="touch-feedback flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-inset text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <Icon name="chevron_left" size={20} />
        </button>

        <button
          type="button"
          onPointerDown={e => e.stopPropagation()}
          onClick={() => {
            haptics.selection();
            setShowMonthYear(open => !open);
          }}
          aria-expanded={showMonthYear}
          className="touch-feedback inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full px-3 text-[1.0625rem] font-bold tracking-[-0.015em] text-ink outline-none active:bg-inset focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <span>{showMonthYear ? view.year : `${MONTHS[view.month]} ${view.year}`}</span>
          <Icon
            name="expand_more"
            size={18}
            className={cn('text-primary transition-transform duration-150', showMonthYear && 'rotate-180')}
          />
        </button>

        <button
          type="button"
          onClick={() => (showMonthYear ? shiftYear(1) : shiftMonth(1))}
          aria-label={showMonthYear ? 'Next year' : 'Next month'}
          className="touch-feedback flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-inset text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <Icon name="chevron_right" size={20} />
        </button>
      </div>

      {showMonthYear ? (
        <div className="grid grid-cols-3 gap-2">
          {MONTHS_SHORT.map((label, idx) => {
            const isCurrentMonth = idx === view.month;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  haptics.selection();
                  setView(prev => ({ ...prev, month: idx }));
                  setShowMonthYear(false);
                }}
                className={cn(
                  'touch-feedback min-h-12 cursor-pointer rounded-2xl text-sm font-bold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                  isCurrentMonth ? 'bg-pill text-on-pill' : 'bg-inset text-ink active:bg-primary-soft'
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-1.5">
          {/* Weekday row */}
          <div className="grid grid-cols-7 text-center" aria-hidden="true">
            {WEEKDAYS.map(wd => (
              <span key={wd} className="py-1 text-[11px] font-bold uppercase tracking-wide text-muted">
                {wd}
              </span>
            ))}
          </div>

          {/* 7-column day grid */}
          <div className="grid grid-cols-7 place-items-center gap-y-1" role="group" aria-label={`${MONTHS[view.month]} ${view.year}`}>
            {cells.map((day, index) => {
              if (day === null) {
                return <span key={`empty-${index}`} className="min-h-11 min-w-11 aspect-square w-full max-w-11" aria-hidden="true" />;
              }
              const iso = toIsoDate(view.year, view.month, day);
              const isSelected = value?.slice(0, 10) === iso;
              const isToday = todayIso === iso;
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => pickDay(day)}
                  aria-label={`${day} ${MONTHS[view.month]} ${view.year}${isToday ? ', today' : ''}`}
                  aria-pressed={isSelected}
                  className={cn(
                    'touch-feedback flex min-h-11 min-w-11 aspect-square w-full max-w-11 cursor-pointer items-center justify-center rounded-full text-[0.9375rem] tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    isSelected
                      ? 'bg-pill font-bold text-on-pill'
                      : isToday
                        ? 'border border-primary font-bold text-primary active:bg-primary-soft'
                        : 'font-medium text-ink active:bg-inset'
                  )}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
        <span className="type-caption truncate text-muted tabular-nums">{selectedLabel}</span>
        <button
          type="button"
          onClick={pickToday}
          className="touch-feedback inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full bg-primary-soft px-4 text-sm font-bold text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          Today
        </button>
      </div>
    </div>
  );
};

export default MobileDateCalendar;
