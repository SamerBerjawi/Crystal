import type { RecurringTransactionOverride } from '../types';
import { round2 } from '../utils';

/*
 * Planning 3.0 occurrence overrides (P1-03, P1-05, ADR-001 §2). One authority: `recurringTransactionOverrides`,
 * keyed `sourceId|originalDate`. Pure, so every write path (Calendar, Forecast, event sheet, scenarios) shares it.
 */

/** What the source says before any override: shown beside the effective value and used for conflicts. */
export interface SourceValues { amount: number; date: string; accountId?: string }

export type OverrideField = 'amount' | 'date' | 'accountId' | 'skip' | 'suppress' | 'resolve' | 'close';

export type OccurrenceAction =
  | { type: 'edit'; amount?: number; date?: string; accountId?: string; reason?: string }
  | { type: 'skip'; reason?: string }
  | { type: 'suppress'; reason?: string }
  | { type: 'resolve'; reason?: string }
  | { type: 'close'; reason?: string }
  /** Back to automatic for the given fields, or all of them. */
  | { type: 'reset'; fields?: OverrideField[] };

export type ActionResult =
  | { ok: true; override: RecurringTransactionOverride | null }
  | { ok: false; conflict: string; current?: RecurringTransactionOverride };

const FIELD_KEYS: Record<OverrideField, (keyof RecurringTransactionOverride)[]> = {
  amount: ['amount'], date: ['date'], accountId: ['accountId'], skip: ['isSkipped'], suppress: ['suppressed'], resolve: ['manualResolution'], close: ['closedPeriod'],
};

const hasEffect = (o: RecurringTransactionOverride) =>
  o.amount !== undefined || !!o.date || !!o.accountId || !!o.description || !!o.isSkipped || !!o.suppressed || !!o.manualResolution || !!o.closedPeriod;

/**
 * Applies one user action to the override of one occurrence. Returns the full next override (`null` = delete it,
 * the occurrence is automatic again). `expectedRevision` guards stale writes and undo (A74): when it does not match
 * the stored revision, nothing is written.
 */
export const applyOccurrenceAction = (
  current: RecurringTransactionOverride | undefined,
  target: { sourceId: string; originalDate: string; source: SourceValues },
  action: OccurrenceAction,
  now: Date,
  expectedRevision?: number,
): ActionResult => {
  if (expectedRevision !== undefined && (current?.revision ?? 0) !== expectedRevision) {
    return { ok: false, conflict: 'This item changed since you opened it. Review the current values and try again.', current };
  }
  const base: RecurringTransactionOverride = current
    ? { ...current }
    : { recurringTransactionId: target.sourceId, originalDate: target.originalDate, source: { ...target.source } };
  if (!base.source) base.source = { ...target.source };
  switch (action.type) {
    case 'edit':
      if (action.amount !== undefined) {
        if (!Number.isFinite(action.amount) || action.amount < 0) return { ok: false, conflict: 'Enter an amount of zero or more.' };
        base.amount = round2(action.amount);
      }
      if (action.date !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(action.date)) return { ok: false, conflict: 'Enter a valid date.' };
        base.date = action.date === target.source.date ? undefined : action.date;
      }
      if (action.accountId !== undefined) base.accountId = action.accountId === target.source.accountId ? undefined : action.accountId;
      if (action.reason !== undefined) base.reason = action.reason || undefined;
      break;
    case 'skip': base.isSkipped = true; base.reason = action.reason ?? base.reason; break;
    case 'suppress': base.suppressed = true; base.reason = action.reason ?? base.reason; break;
    case 'resolve': base.manualResolution = true; base.reason = action.reason ?? base.reason; break;
    case 'close': base.closedPeriod = true; base.reason = action.reason ?? base.reason; break;
    case 'reset': {
      const fields = action.fields ?? (Object.keys(FIELD_KEYS) as OverrideField[]);
      for (const f of fields) for (const k of FIELD_KEYS[f]) (base as unknown as Record<string, unknown>)[k] = undefined;
      if (!action.fields) base.description = undefined;
      break;
    }
  }
  if (!hasEffect(base)) return { ok: true, override: null };
  base.revision = (current?.revision ?? 0) + 1;
  base.updatedAt = now.toISOString();
  return { ok: true, override: base };
};

/** Fields the user overrode whose source value has changed since (A23): the override stays, the change is shown. */
export const overrideConflicts = (o: RecurringTransactionOverride | undefined, now: SourceValues): ('amount' | 'date' | 'accountId')[] => {
  if (!o?.source) return [];
  const out: ('amount' | 'date' | 'accountId')[] = [];
  if (o.amount !== undefined && Math.abs(o.source.amount - now.amount) > 0.005) out.push('amount');
  if (o.date && o.source.date !== now.date) out.push('date');
  if (o.accountId && (o.source.accountId ?? '') !== (now.accountId ?? '')) out.push('accountId');
  return out;
};

/**
 * Overrides whose occurrence no longer exists (A24): the source was deleted, or its date moved. They are listed for
 * the user to reset or keep, never re-attached to another occurrence.
 */
export const orphanOverrides = (overrides: RecurringTransactionOverride[], liveKeys: ReadonlySet<string>, liveSourceIds: ReadonlySet<string>) =>
  overrides
    .filter(o => !liveKeys.has(`${o.recurringTransactionId}|${o.originalDate}`))
    .map(o => ({ override: o, reason: liveSourceIds.has(o.recurringTransactionId) ? 'date-moved' as const : 'source-deleted' as const }));

/** The override list with one occurrence's override replaced by `next` (or removed when `null`), for what-if previews. */
export const withOverride = (
  overrides: RecurringTransactionOverride[],
  sourceId: string,
  originalDate: string,
  next: RecurringTransactionOverride | null,
): RecurringTransactionOverride[] => [
  ...overrides.filter(o => !(o.recurringTransactionId === sourceId && o.originalDate === originalDate)),
  ...(next ? [next] : []),
];

