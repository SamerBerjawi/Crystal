import { v4 as uuidv4 } from 'uuid';
import type { Account, LoanPaymentOverrides, MerchantLocation, MerchantRule, Transaction, TransactionRule } from '../types';
import { convertCurrency, fuzzySearch, safeAdd, safeDivide, safeMultiply, safeRound, safeSubtract, toLocalISOString } from '../utils';
import { normalizeMerchantKey } from './brandfetch';
import { currencyDigits } from './currencies';
import { resolveLoanPaymentBreakdown } from './loanMath';
import { parseLocationString } from './locationDetector';
import { formatCommittedAmount, normalizeAmountOnBlur, parseCommittedAmount, parseInteractiveAmount } from './monetaryInput';
import { applyRules, ordinaryRules } from './rules';

export type TxType = 'expense' | 'income' | 'transfer';
export type TxDraftSave = Omit<Transaction, 'id'> & { id?: string };

export interface TxLocation {
  address: string;
  placeName: string;
  street: string;
  city: string;
  postalCode: string;
  stateRegion: string;
  country: string;
  latitude?: number;
  longitude?: number;
  locationLabel: string;
  /** TXN-13: kept from a branch fill until you change the place yourself. */
  locationSource?: 'inferred';
}

export interface TxForm extends TxLocation {
  type: TxType;
  amount: string;
  date: string;
  fromAccountId: string;
  toAccountId: string;
  merchant: string;
  category: string;
  description: string;
  notes: string;
  tagIds: string[];
  /** The property or vehicle this is for, or ''. */
  assetId: string;
  excludeFromBudget: boolean;
  /** What you changed yourself. Autofill leaves these alone (AUT-04). */
  descriptionEdited: boolean;
  categoryEdited: boolean;
  locationEdited: boolean;
  syncLocationToMerchant: boolean;
  principal: string;
  interest: string;
  autoLoanSplit: boolean;
  loanInstallmentNumber?: number;
  roundUpOn: boolean;
  roundUpBehavior: 'skip' | 'unit';
  roundUpMultiplier: string;
  existingRoundUpId?: string;
}

export interface TxInitial {
  date?: string;
  amount?: string;
  principal?: string;
  interest?: string;
  loanInstallmentNumber?: number;
  description?: string;
  merchant?: string;
  tagIds?: string[];
  assetId?: string;
  locationString?: string;
  locationData?: { city?: string; country?: string; lat?: number; lon?: number; address?: string; placeName?: string; street?: string; postalCode?: string; state?: string; label?: string };
  notes?: string;
}

export interface TxFormContext {
  accounts: Account[];
  transactions: Transaction[];
  merchantRules: Record<string, MerchantRule>;
  transactionRules: TransactionRule[];
}

export const NO_BRANCH_MERCHANTS = ['Internal Transfer', 'Round Up', 'Manual balance correction'];

const EMPTY_LOCATION: TxLocation = { address: '', placeName: '', street: '', city: '', postalCode: '', stateRegion: '', country: '', latitude: undefined, longitude: undefined, locationLabel: '' };

const money = (value: number, currency: string = 'EUR') => formatCommittedAmount(Math.abs(value), currency);

/** The round-up of a transaction, by its id, or by date and name for records saved before round-ups carried one. */
export const findRoundUp = (tx: Transaction, transactions: Transaction[]): Transaction | undefined => {
  const targetId = (tx as Transaction & { originalId?: string }).originalId || tx.id;
  const isSpare = (t: Transaction) => !!t.transferId?.startsWith('spare-');
  const bound = transactions.find(t => t.transferId === `spare-${targetId}` || (isSpare(t) && t.transferId!.includes(targetId)));
  if (bound) return bound;
  const accountId = tx.transferId && tx.type !== 'expense' ? transactions.find(t => t.transferId === tx.transferId && t.type === 'expense')?.accountId : tx.accountId;
  const hasOwner = (t: Transaction) => transactions.some(other => t.transferId!.includes(other.id));
  return transactions.find(t => t.accountId === accountId && t.date === tx.date && t.merchant === 'Round Up' && isSpare(t) && !hasOwner(t) && t.description.includes(tx.description || ''));
};

export const initialTxForm = (
  options: { edit?: Transaction | null; type?: TxType; fromAccountId?: string; toAccountId?: string; category?: string; details?: TxInitial; defaultCity?: string },
  ctx: TxFormContext
): TxForm => {
  const { edit, details, defaultCity } = options;
  const primary = ctx.accounts.find(account => account.isPrimary)?.id ?? ctx.accounts[0]?.id ?? '';
  const data = details?.locationData;
  const parsedCity = !edit && defaultCity ? parseLocationString(defaultCity) : null;

  const form: TxForm = {
    ...EMPTY_LOCATION,
    type: options.type || 'expense',
    amount: '',
    date: details?.date || toLocalISOString(new Date()),
    fromAccountId: options.fromAccountId || primary,
    toAccountId: options.toAccountId || primary,
    merchant: details?.merchant || '',
    category: options.category || (options.type === 'transfer' ? 'Transfer' : ''),
    description: details?.description || '',
    notes: details?.notes || '',
    tagIds: details?.tagIds || [],
    assetId: details?.assetId || '',
    excludeFromBudget: false,
    descriptionEdited: !!details?.description,
    categoryEdited: !!options.category,
    locationEdited: !!(data?.address || details?.locationString),
    syncLocationToMerchant: true,
    principal: details?.principal || '',
    interest: details?.interest || '',
    autoLoanSplit: !(details?.principal || details?.interest),
    loanInstallmentNumber: details?.loanInstallmentNumber,
    roundUpOn: true,
    roundUpBehavior: 'skip',
    roundUpMultiplier: '1',
    address: data?.address || details?.locationString || defaultCity || '',
    placeName: data?.placeName || '',
    street: data?.street || '',
    city: data?.city || parsedCity?.city || '',
    postalCode: data?.postalCode || '',
    stateRegion: data?.state || '',
    country: data?.country || parsedCity?.country || '',
    latitude: data?.lat,
    longitude: data?.lon,
    locationLabel: data?.label || '',
  };

  if (details?.amount) {
    const parsed = parseInteractiveAmount(details.amount);
    form.amount = parsed.valid && parsed.value !== null && parsed.value !== 0 ? money(parsed.value) : details.amount;
  }
  if (!edit) return form.type === 'transfer' && form.fromAccountId === form.toAccountId
    ? { ...form, ...(options.toAccountId ? { fromAccountId: '' } : { toAccountId: '' }) }
    : form;

  const location: TxLocation = edit.address || edit.city || edit.country ? {
    address: edit.address || [edit.city, edit.country].filter(Boolean).join(', '),
    placeName: edit.placeName || '',
    street: edit.street || '',
    city: edit.city || '',
    postalCode: edit.postalCode || '',
    stateRegion: edit.state || '',
    country: edit.country || '',
    latitude: edit.latitude,
    longitude: edit.longitude,
    locationLabel: edit.locationLabel || '',
    locationSource: edit.locationSource,
  } : EMPTY_LOCATION;

  const base = { ...form, ...location, date: edit.date, notes: edit.notes || '', tagIds: edit.tagIds || [], assetId: edit.assetId || '', excludeFromBudget: !!edit.excludeFromBudget, categoryEdited: !!edit.category, descriptionEdited: !!edit.description, locationEdited: !!edit.address };
  const extras = { existingRoundUpId: findRoundUp(edit, ctx.transactions)?.id };
  const split = (tx: Transaction, targetCurrency: string = tx.currency || 'EUR', outgoingAmount?: number) => {
    const hasSplit = tx.principalAmount !== undefined || tx.interestAmount !== undefined;
    if (!hasSplit) {
      return { principal: '', interest: '', autoLoanSplit: true, loanInstallmentNumber: tx.loanInstallmentNumber };
    }
    const txCurrency = tx.currency || targetCurrency;
    const rawPrincipal = tx.principalAmount ?? 0;
    const rawInterest = tx.interestAmount ?? 0;
    const crossCurrency = txCurrency !== targetCurrency;
    const recordedTotal = Math.abs(tx.amount);
    const cashTotal = Math.abs(outgoingAmount ?? 0);
    // On edits the two ledger legs are the recorded FX quote.
    const interest = crossCurrency && recordedTotal && cashTotal
      ? safeRound(safeDivide(safeMultiply(rawInterest, cashTotal), recordedTotal), currencyDigits(targetCurrency))
      : rawInterest;
    const principal = crossCurrency && recordedTotal && cashTotal
      ? safeSubtract(cashTotal, interest)
      : rawPrincipal;
    return {
      principal: money(principal, targetCurrency),
      interest: money(interest, targetCurrency),
      autoLoanSplit: false,
      loanInstallmentNumber: tx.loanInstallmentNumber,
    };
  };

  if (edit.transferId) {
    const counterpart = ctx.transactions.find(t => t.transferId === edit.transferId && t.id !== edit.id);
    const expense = edit.type === 'expense' ? edit : counterpart;
    const income = edit.type === 'income' ? edit : counterpart;
    const fromCurrency = expense?.currency || ctx.accounts.find(a => a.id === expense?.accountId)?.currency || edit.currency || 'EUR';
    const loanLeg = [income, expense].find(t => t && (t.principalAmount !== undefined || t.interestAmount !== undefined)) ?? income ?? expense;
    return {
      ...base,
      ...extras,
      ...(loanLeg ? split(loanLeg, fromCurrency, expense?.amount) : {}),
      type: 'transfer',
      amount: money(expense?.amount ?? income?.amount ?? edit.amount, fromCurrency),
      fromAccountId: expense?.accountId || form.fromAccountId,
      toAccountId: income?.accountId || form.toAccountId,
      description: edit.description.replace(/Transfer to .*|Transfer from .*/, 'Account Transfer'),
      merchant: edit.merchant || 'Internal Transfer',
      category: edit.category || 'Transfer',
    };
  }

  return {
    ...base,
    ...extras,
    ...split(edit, edit.currency || 'EUR'),
    type: edit.type,
    amount: money(edit.amount, edit.currency || 'EUR'),
    fromAccountId: edit.type === 'income' ? primary : edit.accountId,
    toAccountId: edit.type === 'income' ? edit.accountId : primary,
    description: edit.description,
    merchant: edit.merchant || '',
    category: edit.category,
  };
};

/** A transfer can't start with one account on both sides, and income needs somewhere to land. */
export const accountsForType = (form: Pick<TxForm, 'fromAccountId' | 'toAccountId'>, type: TxType) => {
  if (type === 'transfer' && form.fromAccountId === form.toAccountId) return { toAccountId: '' };
  if (type === 'income' && !form.toAccountId) return { toAccountId: form.fromAccountId };
  return {};
};

export const clearedLocation = (): TxLocation => ({ ...EMPTY_LOCATION });

export const branchesFor = (rule?: MerchantRule | null): MerchantLocation[] => {
  if (!rule) return [];
  if (rule.locations?.length) return rule.locations;
  if (!rule.address) return [];
  return [{
    id: 'loc-primary', label: rule.placeName || 'Main Branch', address: rule.address, placeName: rule.placeName, street: rule.street, city: rule.city,
    postalCode: rule.postalCode, state: rule.state, country: rule.country, latitude: rule.latitude, longitude: rule.longitude, isPrimary: true,
  }];
};

export const locationFromBranch = (branch: MerchantLocation): TxLocation => ({
  address: branch.address,
  placeName: branch.placeName || '',
  street: branch.street || '',
  city: branch.city || '',
  postalCode: branch.postalCode || '',
  stateRegion: branch.state || '',
  country: branch.country || '',
  latitude: branch.latitude,
  longitude: branch.longitude,
  locationLabel: branch.label || '',
});

export const ruleFor = (name: string, rules: Record<string, MerchantRule>): MerchantRule | null => {
  if (!name) return null;
  return rules[normalizeMerchantKey(name)] || rules[name.trim().toLowerCase()] || null;
};

export interface AutofillForce {
  description?: boolean;
  category?: boolean;
  location?: boolean;
}

/** Fills category, description and location from the merchant, then what's left from your rules (AUT-01 to AUT-08, D-105). Your own edits stay. */
export const autofill = (form: TxForm, ctx: Pick<TxFormContext, 'merchantRules' | 'transactionRules'>, force: AutofillForce = {}): Partial<TxForm> => {
  const { merchant, description, category, amount, type, address } = form;
  const patch: Partial<TxForm> = {};
  const key = normalizeMerchantKey(merchant || description);
  const rule = key ? ctx.merchantRules[key] : undefined;

  if (rule) {
    if (rule.category && (force.category || !form.categoryEdited || !category)) patch.category = rule.category;
    if (rule.defaultDescription && (force.description || !form.descriptionEdited || !description.trim() || description.toLowerCase() === merchant.toLowerCase())) {
      patch.description = rule.defaultDescription;
      patch.descriptionEdited = false;
    }
    if (force.location || !form.locationEdited || !address.trim()) {
      const branches = branchesFor(rule);
      const branch = branches.find(item => item.isPrimary) || branches[0];
      if (branch) Object.assign(patch, locationFromBranch(branch));
    }
  }

  const parsedAmt = parseInteractiveAmount(amount);
  const result = applyRules({ description, merchant, category, amount: parsedAmt.value ?? 0, type }, ordinaryRules(ctx.transactionRules));
  // A rule only fills the property or vehicle when you haven't picked one.
  if (result.assetId && !form.assetId) patch.assetId = result.assetId;
  if (result.category && !rule?.category && (force.category || !form.categoryEdited || !category)) patch.category = result.category;
  if (result.merchant && result.merchant !== merchant) patch.merchant = result.merchant;
  if (result.description && !rule?.defaultDescription && (force.description || !form.descriptionEdited || !description.trim())) {
    patch.description = result.description;
    patch.descriptionEdited = false;
  }
  return patch;
};

export interface MerchantSuggestion { name: string; count: number; category?: string }

/** Past merchants, most frequent first, each with its category (AUT-06). */
export const merchantSuggestions = (transactions: Transaction[], rules: Record<string, MerchantRule>): MerchantSuggestion[] => {
  const counts = new Map<string, { count: number; category?: string }>();
  transactions.forEach(tx => {
    const name = tx.merchant?.trim();
    if (!name) return;
    const entry = counts.get(name);
    if (entry) {
      entry.count += 1;
      entry.category ||= tx.category || undefined;
    } else {
      counts.set(name, { count: 1, category: tx.category || undefined });
    }
  });
  return [...counts.entries()]
    .map(([name, entry]) => ({ name, count: entry.count, category: rules[normalizeMerchantKey(name)]?.category || entry.category }))
    .sort((a, b) => b.count - a.count);
};

export const matchMerchants = (all: MerchantSuggestion[], query: string): MerchantSuggestion[] => {
  const text = query.toLowerCase().trim();
  if (!text) return all.slice(0, 6);
  const exact = all.filter(item => item.name.toLowerCase() === text);
  const prefix = all.filter(item => item.name.toLowerCase().startsWith(text) && !exact.includes(item));
  const rest = all.filter(item => (item.name.toLowerCase().includes(text) || fuzzySearch(text, item.name)) && !exact.includes(item) && !prefix.includes(item));
  return [...exact, ...prefix, ...rest].slice(0, 8);
};

/** The loan this payment goes to. A charge on a loan account is a plain expense, with no split. */
export const loanAccountFor = (form: Pick<TxForm, 'type' | 'fromAccountId' | 'toAccountId'>, accounts: Account[]): Account | undefined => {
  if (form.type === 'expense') return undefined;
  const isLoan = (account?: Account) => account?.type === 'Loan' || account?.type === 'Lending';
  const byId = (id: string) => accounts.find(account => account.id === id);
  return (form.type === 'transfer' ? [byId(form.fromAccountId), byId(form.toAccountId)] : [byId(form.toAccountId)]).find(isLoan);
};

export interface LoanSplitContext {
  transactions?: Transaction[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  editingTransaction?: Transaction | null;
  referenceDate?: Date;
}

const formCurrencyFor = (form: Pick<TxForm, 'type' | 'fromAccountId' | 'toAccountId'>, accounts: Account[]): string => {
  const accountId = form.type === 'income' ? form.toAccountId : form.fromAccountId;
  return accounts.find(a => a.id === accountId)?.currency ?? 'EUR';
};

/**
 * Resolves principal and interest using the authoritative amortization schedule (FIX-001).
 * Preserves manual edits when `autoLoanSplit` is false, and clears the split when no loan is involved.
 */
export const withAutoLoanSplit = (form: TxForm, accounts: Account[], loanCtx?: LoanSplitContext): TxForm => {
  const loan = loanAccountFor(form, accounts);
  if (!loan) {
    return form.principal || form.interest || form.loanInstallmentNumber !== undefined
      ? { ...form, principal: '', interest: '', loanInstallmentNumber: undefined }
      : form;
  }
  if (!form.autoLoanSplit) return form;
  const parsedAmount = parseInteractiveAmount(form.amount);
  const total = parsedAmount.valid ? parsedAmount.value : null;
  if (total === null || !(total > 0)) return form;

  const hasSchedule = !!(loan.principalAmount && loan.duration && loan.loanStartDate && loan.interestRate !== undefined);
  // A legacy loan with no schedule and no interest rate requires manual principal/interest entry.
  if (!hasSchedule && loan.interestRate === undefined) return form;

  const paymentCurrency = formCurrencyFor(form, accounts);
  const breakdown = resolveLoanPaymentBreakdown({
    account: loan,
    transactionDate: form.date,
    paymentAmount: total,
    transactions: loanCtx?.transactions ?? [],
    paymentOverrides: loanCtx?.loanPaymentOverrides?.[loan.id],
    installmentNumber: form.loanInstallmentNumber,
    editingTransactionId: loanCtx?.editingTransaction?.id,
    editingTransferId: loanCtx?.editingTransaction?.transferId,
    paymentCurrency,
    referenceDate: loanCtx?.referenceDate,
  });

  return {
    ...form,
    principal: formatCommittedAmount(breakdown.principal, paymentCurrency),
    interest: formatCommittedAmount(breakdown.interest, paymentCurrency),
    loanInstallmentNumber: breakdown.installmentNumber,
  };
};

/**
 * Typing one loan part preserves the raw active input string (so `650.`, `650,42`, `.42`, or empty
 * never get clobbered mid-keystroke) and previews the complementary field when valid (FIX-002).
 */
export const editLoanPart = (form: TxForm, part: 'principal' | 'interest', text: string, currency: string = 'EUR'): TxForm => {
  const base: TxForm = part === 'principal'
    ? { ...form, autoLoanSplit: false, principal: text }
    : { ...form, autoLoanSplit: false, interest: text };

  const parsedPart = parseInteractiveAmount(text);
  const parsedTotal = parseInteractiveAmount(form.amount);

  if (!parsedPart.valid || parsedPart.value === null || parsedPart.value < 0) {
    return base;
  }
  if (!parsedTotal.valid || parsedTotal.value === null || parsedTotal.value <= 0) {
    return base;
  }

  const complement = Math.max(0, safeSubtract(parsedTotal.value, parsedPart.value));
  const formattedOther = formatCommittedAmount(complement, currency);
  return part === 'principal'
    ? { ...base, interest: formattedOther }
    : { ...base, principal: formattedOther };
};

/** Normalizes a principal/interest input field on blur without mutating empty strings. */
export const normalizeLoanPartOnBlur = (form: TxForm, part: 'principal' | 'interest', currency: string = 'EUR'): TxForm => {
  const normalized = normalizeAmountOnBlur(form[part], currency);
  if (normalized === form[part]) return form;
  return part === 'principal' ? { ...form, principal: normalized } : { ...form, interest: normalized };
};

export type LoanSplitValidation =
  | { ok: true; total: number; principal: number; interest: number }
  | { ok: false; error: string };

/**
 * Validates principal and interest against the intended transaction payment amount (FIX-002).
 * Never silently replaces the intended payment total with `principal + interest`.
 */
export const validateLoanSplit = (form: Pick<TxForm, 'amount' | 'principal' | 'interest'>, currency: string = 'EUR'): LoanSplitValidation => {
  const digits = currencyDigits(currency);
  const tolerance = Math.pow(10, -digits) / 2;

  const principalBlank = form.principal.trim() === '';
  const interestBlank = form.interest.trim() === '';
  if (principalBlank && interestBlank) {
    return { ok: false, error: 'Enter the principal and the interest' };
  }

  const parsedPrincipal = principalBlank
    ? { ok: true as const, value: 0 }
    : parseCommittedAmount(form.principal, { allowNegative: false, allowZero: true, currency });
  if ('error' in parsedPrincipal) {
    return { ok: false, error: parsedPrincipal.error === 'Amount cannot be negative' ? 'Principal cannot be negative' : 'Enter a valid principal amount' };
  }

  const parsedInterest = interestBlank
    ? { ok: true as const, value: 0 }
    : parseCommittedAmount(form.interest, { allowNegative: false, allowZero: true, currency });
  if ('error' in parsedInterest) {
    return { ok: false, error: parsedInterest.error === 'Amount cannot be negative' ? 'Interest cannot be negative' : 'Enter a valid interest amount' };
  }

  const principal = parsedPrincipal.value;
  const interest = parsedInterest.value;
  const partSum = safeRound(safeAdd(principal, interest), digits);

  const amountBlank = form.amount.trim() === '';
  if (amountBlank) {
    if (!(partSum > 0)) return { ok: false, error: 'Enter the principal and the interest' };
    return { ok: true, total: partSum, principal, interest };
  }

  const parsedAmount = parseCommittedAmount(form.amount, { allowNegative: false, allowZero: false, currency });
  if ('error' in parsedAmount) {
    return { ok: false, error: 'Enter a valid payment amount' };
  }
  const intendedTotal = parsedAmount.value;

  if (principal > intendedTotal + tolerance) {
    return { ok: false, error: 'Principal cannot exceed the total payment' };
  }
  if (interest > intendedTotal + tolerance) {
    return { ok: false, error: 'Interest cannot exceed the total payment' };
  }
  if (Math.abs(safeSubtract(partSum, intendedTotal)) > tolerance) {
    return { ok: false, error: 'Principal and interest must add up to the total payment' };
  }

  return { ok: true, total: intendedTotal, principal, interest };
};

export const spareAccountFor = (form: Pick<TxForm, 'type' | 'fromAccountId'>, accounts: Account[]) => {
  if ((form.type !== 'expense' && form.type !== 'transfer') || !form.fromAccountId) return undefined;
  return accounts.find(account => account.type === 'Investment' && account.subType === 'Spare Change' && account.linkedAccountId === form.fromAccountId);
};

export const roundUpFor = (form: Pick<TxForm, 'amount' | 'roundUpBehavior' | 'roundUpMultiplier'>): number => {
  const parsed = parseInteractiveAmount(form.amount);
  const value = parsed.valid && parsed.value !== null ? parsed.value : NaN;
  if (isNaN(value) || value <= 0) return 0;
  const remainder = parseFloat((value % 1).toFixed(2));
  const base = remainder === 0 ? (form.roundUpBehavior === 'unit' ? 1 : 0) : 1 - remainder;
  const multiplier = parseFloat(form.roundUpMultiplier);
  return parseFloat((base * (isNaN(multiplier) ? 1 : Math.max(0, multiplier))).toFixed(2));
};

const locationFields = (form: TxForm) => {
  if (!(form.address.trim() || form.city.trim() || form.country.trim())) return {};
  const text = (value: string) => value.trim() || undefined;
  const coordinate = (value?: number) => (value !== undefined && !isNaN(value) ? value : undefined);
  return {
    address: text(form.address), placeName: text(form.placeName), street: text(form.street), city: text(form.city), postalCode: text(form.postalCode),
    state: text(form.stateRegion), country: text(form.country), latitude: coordinate(form.latitude), longitude: coordinate(form.longitude), locationLabel: text(form.locationLabel),
    locationSource: form.locationSource,
  };
};

export type TxSavePlan =
  | { ok: false; error: string }
  | { ok: true; toSave: TxDraftSave[]; toDelete: string[]; branch?: { key: string; location: MerchantLocation } };

/** Everything a save writes: the transaction or transfer pair, its loan split, its round-up, and a merchant branch. */
export const planTransactionSave = (form: TxForm, edit: Transaction | null | undefined, ctx: Pick<TxFormContext, 'accounts' | 'transactions'>): TxSavePlan => {
  const { type, date, description, merchant, category, notes, tagIds, fromAccountId, toAccountId } = form;
  // Cleared with undefined so an edit that drops the asset removes it.
  const assetId = form.assetId || undefined;
  const { accounts, transactions } = ctx;
  const loan = loanAccountFor(form, accounts);
  const paymentCurrency = formCurrencyFor(form, accounts);
  const paymentDigits = currencyDigits(paymentCurrency);

  let total = 0;
  let validatedPrincipal = 0;
  let validatedInterest = 0;
  if (loan) {
    const splitCheck = validateLoanSplit(form, paymentCurrency);
    if ('error' in splitCheck) return { ok: false, error: splitCheck.error };
    total = splitCheck.total;
    validatedPrincipal = splitCheck.principal;
    validatedInterest = splitCheck.interest;
  } else {
    const amountCheck = parseCommittedAmount(form.amount, { allowNegative: false, allowZero: false, currency: paymentCurrency });
    if ('error' in amountCheck) return { ok: false, error: 'Enter an amount' };
    total = amountCheck.value;
  }
  if (!description.trim()) return { ok: false, error: 'Add a description' };

  const location = locationFields(form);
  const toSave: TxDraftSave[] = [];
  const toDelete: string[] = [];
  const wasTransfer = !!edit?.transferId;
  const isTransfer = type === 'transfer';

  const buildLoanFields = (legCurrency: string, legAbsAmount: number) => {
    const legDigits = currencyDigits(legCurrency);
    const installmentMeta = form.loanInstallmentNumber !== undefined ? { loanInstallmentNumber: form.loanInstallmentNumber } : {};
    if (legCurrency === paymentCurrency) {
      return {
        principalAmount: safeRound(validatedPrincipal, legDigits),
        interestAmount: safeRound(validatedInterest, legDigits),
        ...installmentMeta,
      };
    }
    const legInterest = Math.min(legAbsAmount, safeRound(convertCurrency(validatedInterest, paymentCurrency, legCurrency), legDigits));
    const legPrincipal = safeRound(Math.max(0, safeSubtract(legAbsAmount, legInterest)), legDigits);
    return {
      principalAmount: legPrincipal,
      interestAmount: legInterest,
      ...installmentMeta,
    };
  };

  if (edit && wasTransfer && !isTransfer) {
    toDelete.push(edit.id);
    const counterpart = transactions.find(t => t.transferId === edit.transferId && t.id !== edit.id);
    if (counterpart) toDelete.push(counterpart.id);
  } else if (edit && !wasTransfer && isTransfer) {
    toDelete.push(edit.id);
  }

  if (isTransfer) {
    if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return { ok: false, error: 'Pick two different accounts' };
    const from = accounts.find(account => account.id === fromAccountId);
    const to = accounts.find(account => account.id === toAccountId);
    if (!from || !to) return { ok: false, error: 'Pick two different accounts' };
    const transferId = edit && wasTransfer ? edit.transferId! : `xfer-${uuidv4()}`;
    const amount = safeRound(Math.abs(total), currencyDigits(from.currency));
    const oldFrom = edit && wasTransfer ? transactions.find(t => t.transferId === transferId && t.type === 'expense') : undefined;
    const oldTo = edit && wasTransfer ? transactions.find(t => t.transferId === transferId && t.type === 'income') : undefined;
    const samePayment = oldFrom?.accountId === from.id && oldTo?.accountId === to.id &&
      oldFrom.currency === from.currency && oldTo.currency === to.currency && amount === Math.abs(oldFrom.amount);
    const incomeAmount = samePayment ? Math.abs(oldTo.amount)
      : from.currency !== to.currency ? safeRound(convertCurrency(amount, from.currency, to.currency), currencyDigits(to.currency)) : amount;
    const shared = { date, merchant: merchant || 'Internal Transfer', category: category || 'Transfer', transferId, tagIds, notes, assetId, ...location };
    const expense: TxDraftSave = { ...shared, accountId: fromAccountId, description: description || `Transfer to ${to.name}`, amount: -amount, type: 'expense', currency: from.currency };
    const income: TxDraftSave = { ...shared, accountId: toAccountId, description: description || `Transfer from ${from.name}`, amount: incomeAmount, type: 'income', currency: to.currency };
    if (loan) {
      const loanLeg = expense.accountId === loan.id ? expense : income;
      Object.assign(loanLeg, buildLoanFields(loanLeg.currency, Math.abs(loanLeg.amount)));
    }
    if (edit && wasTransfer) {
      expense.id = oldFrom?.id;
      income.id = oldTo?.id;
      if (edit.date === date) {
        expense.date = oldFrom?.date ?? date;
        income.date = oldTo?.date ?? date;
      }
      if (samePayment && loan && oldTo.accountId === loan.id && from.currency !== to.currency) {
        // Several native amounts can round to the same cash-cent display value.
        // Preserve the exact recorded components until the user actually edits the split.
        const oldInterest = oldTo.interestAmount ?? 0;
        const cashInterest = safeRound(safeDivide(safeMultiply(oldInterest, amount), incomeAmount), paymentDigits);
        if (oldTo.principalAmount !== undefined && validatedInterest === cashInterest) {
          income.principalAmount = oldTo.principalAmount;
          income.interestAmount = oldTo.interestAmount;
        } else {
          income.interestAmount = safeRound(safeDivide(safeMultiply(validatedInterest, incomeAmount), amount), currencyDigits(to.currency));
          income.principalAmount = safeSubtract(incomeAmount, income.interestAmount);
        }
      }
    } else {
      expense.id = uuidv4();
      income.id = uuidv4();
    }
    toSave.push(expense, income);
  } else {
    const accountId = type === 'income' ? toAccountId : fromAccountId;
    const account = accounts.find(item => item.id === accountId);
    if (!account || !category) return { ok: false, error: 'Pick an account and a category' };
    const signed = safeRound(Math.abs(total), paymentDigits);
    toSave.push({
      accountId, date, description, merchant, amount: type === 'expense' ? -signed : signed, category, type, currency: account.currency, tagIds, notes, assetId, ...location,
      // Only spending is budgeted, so only an expense carries the flag; clearing it removes it.
      excludeFromBudget: type === 'expense' && form.excludeFromBudget ? true : undefined,
      ...(loan?.id === accountId ? buildLoanFields(account.currency, signed) : {}),
      id: edit && !wasTransfer ? edit.id : uuidv4(),
    });
  }

  const spare = spareAccountFor(form, accounts);
  const roundUp = roundUpFor(form);
  const existing = transactions.find(t => t.id === form.existingRoundUpId);
  const existingPair = existing && transactions.find(t => t.transferId === existing.transferId && t.id !== existing.id);
  if (existing && !(spare && form.roundUpOn && roundUp > 0)) {
    toDelete.push(existing.id);
    if (existingPair) toDelete.push(existingPair.id);
  } else if (spare && form.roundUpOn && roundUp > 0) {
    const source = accounts.find(account => account.id === fromAccountId);
    if (source) {
      const transferId = existing?.transferId || `spare-${toSave[0].id || uuidv4()}`;
      const spareIncomeAmount = source.currency !== spare.currency ? safeRound(convertCurrency(roundUp, source.currency, spare.currency), 2) : roundUp;
      const shared = { date, merchant: 'Round Up', category: 'Transfer', transferId };
      toSave.push(
        { ...shared, id: existing?.id, accountId: fromAccountId, description: `Spare change for ${description || 'Transaction'}`, amount: -roundUp, type: 'expense', currency: source.currency },
        { ...shared, id: existingPair?.id, accountId: spare.id, description: `Spare change from ${description || 'Transaction'}`, amount: spareIncomeAmount, type: 'income', currency: spare.currency },
      );
    }
  }

  const name = merchant.trim();
  const key = normalizeMerchantKey(merchant);
  if (form.syncLocationToMerchant && 'city' in location && name && key && !NO_BRANCH_MERCHANTS.includes(name)) {
    return {
      ok: true, toSave, toDelete,
      branch: {
        key,
        location: {
          id: uuidv4(),
          label: form.locationLabel.trim() || form.placeName.trim() || form.city.trim() || `${name} Branch`,
          address: form.address.trim() || [form.street, form.city, form.country].filter(Boolean).join(', '),
          placeName: location.placeName, street: location.street, city: location.city, postalCode: location.postalCode, state: location.state,
          country: location.country, latitude: location.latitude, longitude: location.longitude, isPrimary: true,
        },
      },
    };
  }
  return { ok: true, toSave, toDelete };
};

/** Adds a location to a merchant as a new branch, or updates the one at the same place (AUT-10). */
export const mergeBranch = (rule: MerchantRule, branch: MerchantLocation): MerchantRule => {
  const existing = rule.locations || [];
  const index = existing.findIndex(item =>
    (!!branch.address && !!item.address && item.address.toLowerCase().trim() === branch.address.toLowerCase().trim())
    || (!!branch.latitude && !!item.latitude && Math.abs(item.latitude - branch.latitude) < 0.0001 && Math.abs((item.longitude ?? 0) - (branch.longitude ?? 0)) < 0.0001));

  const locations = index >= 0
    ? existing.map((item, i) => (i === index ? { ...item, ...branch, id: item.id, isPrimary: item.isPrimary ?? true } : item))
    : [...existing, { ...branch, isPrimary: !existing.some(item => item.isPrimary) }];
  const primary = locations.find(item => item.isPrimary) || locations[0];

  return {
    ...rule,
    locations,
    address: primary?.address || branch.address,
    placeName: primary?.placeName || branch.placeName,
    street: primary?.street || branch.street,
    city: primary?.city || branch.city,
    postalCode: primary?.postalCode || branch.postalCode,
    state: primary?.state || branch.state,
    country: primary?.country || branch.country,
    latitude: primary?.latitude ?? branch.latitude,
    longitude: primary?.longitude ?? branch.longitude,
  };
};
