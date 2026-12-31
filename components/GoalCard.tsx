import React, { useState } from 'react';
import type { FinancialGoal } from '../types';
import { convertToMain, parseLocalDate, getMainCurrency } from '../utils';
import type { Converter } from '../utils/scheduleModel';
import { goalCardView, planLine, type GoalCardView, type PlanLine } from '../utils/goalsModel';
import { cn } from '../lib/utils';
import { Button, IconButton } from './ui/Actions';
import { Badge, ProgressRing } from './ui/Display';
import { Switch } from './ui/Fields';
import Icon from './ui/Icon';
import { Menu, type MenuAction } from './ui/Menu';
import { Amount } from './ui/Money';

/** Returns Crystal's accent color based on goal completion progress */
export const progressAccentColor = (pct: number): string => {
  if (pct >= 100) return 'var(--money-in)';
  if (pct >= 75) return 'var(--teal)';
  if (pct >= 50) return 'var(--blue)';
  if (pct >= 25) return 'var(--amber)';
  return 'var(--rose)';
};

const shortDate = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const GOAL_STATUS = {
  done: { label: 'Reached', tone: 'positive' },
  'on-track': { label: 'On track', tone: 'positive' },
  'at-risk': { label: 'At risk', tone: 'attention' },
  'off-track': { label: 'Behind', tone: 'negative' },
  'no-plan': { label: 'No plan yet', tone: 'neutral' },
} as const;

const monthsLeft = (date: string | undefined, today: Date) => {
  if (!date) return undefined;
  const target = parseLocalDate(date);
  return Math.max(0, (target.getFullYear() - today.getFullYear()) * 12 + target.getMonth() - today.getMonth());
};

const PlanText: React.FC<{ line: PlanLine }> = ({ line }) => {
  const money = (value: number) => <Amount value={value} currency={getMainCurrency()} />;
  switch (line.kind) {
    case 'done': return <>Goal reached.</>;
    case 'late': return <>The target date, {shortDate(line.date)}, has passed.</>;
    case 'no-plan': return line.need ? <>{money(line.need)} a month gets you there{line.date ? ` by ${shortDate(line.date)}` : ''}.</> : <>Add a contribution to see when you'll get there.</>;
    case 'ongoing': return <>{money(line.contribution)} a month{line.projectedDate ? ` gets you there by ${shortDate(line.projectedDate)}` : ''}.</>;
    case 'on-pace': return <>{money(line.monthly)} a month gets you there by {shortDate(line.date)}.</>;
    case 'short': return <>Needs {money(line.need)} a month to make {shortDate(line.date)}.{line.projectedDate ? <> At {money(line.contribution)}, it's {shortDate(line.projectedDate)}.</> : null}</>;
  }
};

const planIsGood = (line: PlanLine) => line.kind === 'done' || line.kind === 'on-pace' || line.kind === 'ongoing';

interface GoalCardProps {
  goal: FinancialGoal;
  items: FinancialGoal[];
  isIncluded: boolean;
  today: Date;
  onToggleIncluded: (goal: FinancialGoal) => void;
  onTogglePaused?: (goal: FinancialGoal) => void;
  onToggleComplete: (goal: FinancialGoal) => void;
  onEdit: (goal: FinancialGoal) => void;
  onShowForecast?: (goal: FinancialGoal) => void;
  onContribute?: (goal: FinancialGoal) => void;
  onDuplicate: (goal: FinancialGoal) => void;
  onDelete: (goal: FinancialGoal) => void;
  onAddItem: (bucketId: string) => void;
  /** Reactive currency converter matching the page's FX rates. */
  convert?: Converter;
  /** Compact one-line feasibility warning from the funding optimizer. */
  feasibilityNote?: string;
  /** Numerical priority ranking (#1, #2, etc.), shown when reordering. */
  priorityRank?: number;
  showPriorityRank?: boolean;
  /** Handles shown in reorder mode. */
  reorder?: React.ReactNode;
}

const goalMenu = (goal: FinancialGoal, view: GoalCardView, props: GoalCardProps): MenuAction[] => [
  ...(!goal.isBucket && !view.done && props.onShowForecast ? [{ id: 'forecast', label: 'Next forecast movement', icon: 'chart-evaluation', onAction: () => props.onShowForecast!(goal) }] : []),
  ...(!goal.isBucket && props.onContribute ? [{ id: 'contribute', label: 'Contributions', icon: 'add-01', onAction: () => props.onContribute!(goal) }] : []),
  { id: 'complete', label: view.done ? 'Mark as not reached' : 'Mark as reached', icon: 'checkmark-circle-02', onAction: () => props.onToggleComplete(goal) },
  ...(props.onTogglePaused ? [{ id: 'pause', label: goal.disabled ? 'Resume goal' : 'Pause goal', icon: goal.disabled ? 'play' : 'pause', onAction: () => props.onTogglePaused!(goal) }] : []),
  ...(goal.isBucket ? [{ id: 'add', label: 'Add an item', icon: 'add-01', onAction: () => props.onAddItem(goal.id) }] : []),
  { id: 'duplicate', label: 'Duplicate', icon: 'copy-01', onAction: () => props.onDuplicate(goal) },
  { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => props.onDelete(goal) },
];

const ItemRow: React.FC<{ item: FinancialGoal; today: Date; card: GoalCardProps; convert: Converter }> = ({ item, today, card, convert }) => {
  const view = goalCardView(item, [], today, convert);
  const status = GOAL_STATUS[view.status];
  return (
    <li className="flex items-center gap-2 py-2">
      <button type="button" onClick={() => card.onEdit(item)} className="min-w-0 flex-1 cursor-pointer text-left">
        <span className="flex items-center justify-between gap-2">
          <span className={cn('type-body-strong truncate text-ink', view.done && 'line-through')}>{item.name}</span>
          <Badge tone={status.tone}>{status.label}</Badge>
        </span>
        <span className="type-caption block text-muted">
          <Amount value={view.saved} currency={getMainCurrency()} /> of <Amount value={view.target} currency={getMainCurrency()} />
          {view.target > view.saved && <> · <Amount value={Math.max(0, view.target - view.saved)} currency={getMainCurrency()} /> left</>}
        </span>
        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-inset">
          <span className="block h-full rounded-full transition-all duration-300" style={{ width: `${view.pct}%`, backgroundColor: progressAccentColor(view.pct) }} />
        </span>
      </button>
      <Menu title={item.name} trigger={<IconButton icon="more-horizontal" label={`Actions for ${item.name}`} tooltipPlacement="left" />} items={goalMenu(item, view, card)} />
    </li>
  );
};

/** A goal as Rivolo draws it: ring, three figures, and what a month gets you (D-042). Buckets expand. */
const GoalCard: React.FC<GoalCardProps> = props => {
  const { goal, items, isIncluded, today, onToggleIncluded, onEdit, reorder, convert = convertToMain, feasibilityNote, showPriorityRank } = props;
  const [isOpen, setOpen] = useState(false);
  const view = goalCardView(goal, items, today, convert);
  const status = GOAL_STATUS[view.status];
  const line = planLine(goal, view, today, convert);
  const months = monthsLeft(view.date, today);
  const ringTone = view.status === 'off-track' ? 'loss' : view.status === 'at-risk' ? 'amber' : 'pine';

  return (
    <article className={cn('surface-card flex h-full flex-col gap-4 rounded-[var(--radius-xl)] p-5', goal.disabled && 'opacity-75')}>
      <header className="flex items-start gap-3">
        <div className="relative shrink-0">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-inset text-ink">
            <Icon name={goal.isBucket ? 'folder' : 'flag'} size={20} />
          </span>
          {showPriorityRank && props.priorityRank && (
            <span
              title={`Priority #${props.priorityRank}`}
              className="absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-on-primary shadow-xs"
            >
              #{props.priorityRank}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="type-card-title truncate text-ink">{goal.name}</h3>
          <p className="type-caption text-muted">
            {goal.isBucket
              ? `${items.length} ${items.length === 1 ? 'item' : 'items'}`
              : (view.date ? `By ${shortDate(view.date)}` : 'Ongoing')}
          </p>
        </div>
        {reorder ?? (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge tone={goal.disabled ? 'neutral' : status.tone}>{goal.disabled ? 'Paused' : status.label}</Badge>
          </div>
        )}
      </header>

      <div className="flex items-center gap-4">
        <ProgressRing
          size={96}
          value={view.pct}
          strokeColor={progressAccentColor(view.pct)}
          tone={ringTone}
          label={`${Math.round(view.pct)}%`}
          caption="saved"
        />
        <dl className="min-w-0 flex-1 space-y-1.5">
          <div className="flex justify-between gap-3"><dt className="type-body text-muted">Saved</dt><dd className="type-figure-row text-ink"><Amount value={view.saved} currency={getMainCurrency()} /></dd></div>
          <div className="flex justify-between gap-3"><dt className="type-body text-muted">Target</dt><dd className="type-figure-row text-ink"><Amount value={view.target} currency={getMainCurrency()} /></dd></div>
          <div className="flex justify-between gap-3"><dt className="type-body text-muted">Remaining</dt><dd className="type-figure-row text-ink"><Amount value={Math.max(0, view.target - view.saved)} currency={getMainCurrency()} /></dd></div>
          {months !== undefined && <div className="flex justify-between gap-3"><dt className="type-body text-muted">Months left</dt><dd className="type-figure-row text-ink">{months}</dd></div>}
        </dl>
      </div>

      <p className="type-body flex items-start gap-2 text-ink">
        <Icon name={planIsGood(line) ? 'check' : 'info'} size={18} className="mt-0.5 shrink-0 text-muted" />
        <span><PlanText line={line} /></span>
      </p>

      {feasibilityNote && !view.done && !goal.disabled && (
        <p className="type-caption flex items-start gap-1.5 rounded-[var(--radius-md)] border border-amber/35 bg-amber-soft/70 px-2.5 py-1.5 text-attention-text">
          <Icon name="alert-02" size={14} className="mt-0.5 shrink-0" />
          <span>{feasibilityNote}</span>
        </p>
      )}

      {goal.milestones && goal.milestones.length > 0 && (
        <div className="rounded-[var(--radius-md)] border border-line/70 px-3 py-2">
          <p className="type-caption text-muted">
            {goal.milestones.filter(m => m.paid).length}/{goal.milestones.length} milestones settled
            {(() => {
              const nextMs = goal.milestones.find(m => !m.paid);
              return nextMs ? ` · Next: ${nextMs.name} (${shortDate(nextMs.date)})` : '';
            })()}
          </p>
        </div>
      )}

      {goal.sourceLinks && goal.sourceLinks.length > 0 && (
        <p className="type-caption text-muted">
          Linked to {goal.sourceLinks.length} scheduled {goal.sourceLinks.length === 1 ? 'obligation' : 'obligations'} (projected once via Schedule).
        </p>
      )}

      {goal.isBucket && (
        <div className="border-t border-line pt-1">
          <button type="button" aria-expanded={isOpen} onClick={() => setOpen(open => !open)} className="flex min-h-11 w-full cursor-pointer items-center justify-between text-left">
            <span className="type-label text-ink">{isOpen ? 'Hide items' : 'Show items'}</span>
            <Icon name="arrow-down-01" size={20} className={cn('text-muted transition-transform duration-[var(--duration-base)]', isOpen && 'rotate-180')} />
          </button>
          {isOpen && (
            <>
              {items.length > 0 && <ul className="divide-y divide-line">{items.map(item => <ItemRow key={item.id} item={item} today={today} card={props} convert={convert} />)}</ul>}
              <Button variant="ghost" size="sm" icon="add-01" onPress={() => props.onAddItem(goal.id)}>Add an item</Button>
            </>
          )}
        </div>
      )}

      <footer className="mt-auto flex items-center justify-between gap-2">
        <Switch isSelected={isIncluded} isDisabled={!!goal.disabled} onChange={() => onToggleIncluded(goal)} className="min-w-0 flex-1">
          {goal.disabled ? 'Paused' : 'In forecast'}
        </Switch>
        <div className="flex shrink-0 items-center gap-1">
          {!goal.isBucket && !view.done && props.onContribute && (
            <IconButton icon="add-01" label={`Add contribution to ${goal.name}`} onPress={() => props.onContribute!(goal)} />
          )}
          <Button variant="secondary" size="sm" onPress={() => onEdit(goal)}>Edit</Button>
          <Menu title={goal.name} trigger={<IconButton icon="more-horizontal" label={`Actions for ${goal.name}`} tooltipPlacement="left" />} items={goalMenu(goal, view, props)} />
        </div>
      </footer>
    </article>
  );
};

export default GoalCard;
