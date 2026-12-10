import type { Account, RecurringTransaction } from '../types';
import { generateSyntheticPropertyTransactions } from '../utils';

/*
 * D-AT-09 (ACC-15, A91), approved option (a): property tax, insurance, HOA and rent used to be generated into the
 * forecast from a property's details. Each property's items are converted once into ordinary recurring items (same ids,
 * so forecast edits already made on them stay attached), then nothing is generated from its details again. New
 * properties are created already marked (utils/accountForm.ts); their costs and rent enter the forecast only when you add
 * them from the property page.
 */
export function convertPropertySeries(accounts: Account[], recurring: RecurringTransaction[], todayIso: string, referenceDate = new Date()) {
  const pending = accounts.filter(account => account.type === 'Property' && !account.propertySeriesConvertedOn);
  if (!pending.length) return null;
  const have = new Set(recurring.map(rt => rt.id));
  const added = generateSyntheticPropertyTransactions(pending, referenceDate)
    .filter(item => !have.has(item.id))
    .map(({ isSynthetic: _synthetic, ...item }) => item as RecurringTransaction);
  const ids = new Set(pending.map(account => account.id));
  return {
    accounts: accounts.map(account => (ids.has(account.id) ? { ...account, propertySeriesConvertedOn: todayIso } : account)),
    recurring: added.length ? [...recurring, ...added] : recurring,
    added,
  };
}

/**
 * What a property's details describe but the forecast doesn't have yet: drafts (no id) to confirm in the usual recurring
 * form. Already planned = the converted item (same id) or a recurring item with the draft's description.
 */
export function propertyForecastDrafts(property: Account, recurring: RecurringTransaction[], referenceDate = new Date()): Omit<RecurringTransaction, 'id'>[] {
  const drafts = generateSyntheticPropertyTransactions([{ ...property, propertySeriesConvertedOn: undefined }], referenceDate);
  const ids = new Set(recurring.map(rt => rt.id));
  const descriptions = new Set(recurring.map(rt => rt.description));
  return drafts
    .filter(draft => !ids.has(draft.id) && !descriptions.has(draft.description))
    .map(({ isSynthetic: _synthetic, id: _id, ...draft }) => draft);
}
