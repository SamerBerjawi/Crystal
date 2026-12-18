import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { toast } from 'sonner';
import type { Account, Currency, HoldingSummary, InvestmentEventType, InvestmentSubType, InvestmentTransaction, PaymentTerm, Transaction, Warrant } from '../types';
import { CURRENCY_OPTIONS } from '../constants';
import { convertCurrency, formatCurrency, toLocalISOString, getMainCurrency } from '../utils';
import { isArchivedPaymentTermStatus, warrantTaxScheduleTotals, warrantTaxTermsForSave } from '../utils/forecastModel';
import { parseAmountInput } from '../utils/scheduleModel';
import { effectiveEventType } from '../utils/investmentEngine';
import { isCashOnlyInvestmentEvent, previewInvestmentEventImpact } from '../utils/investmentEventEditor';
import { usePreferencesContext } from '../contexts/DomainProviders';
import { useDebounce } from '../hooks/useDebounce';
import { fetchSymbolMetadata, searchSymbols, type SymbolMetadata } from '../src/services/twelveDataService';
import { Button, IconButton } from './ui/Actions';
import { Amount } from './ui/Money';
import { AmountInput, DateInput, Switch, TextInput } from './ui/Fields';
import { ConfirmDialog, SidePanel } from './ui/Overlays';
import { Select, type PickerOption } from './ui/Pickers';
import { SmoothTab, type SwipeTabItem } from './ui/smooth-tab';

export interface InvestmentModalProps {
  onClose: () => void;
  onSaveTrade?: (invTx: Omit<InvestmentTransaction, 'id'> & { id?: string }, cashTx?: Omit<Transaction, 'id'>, newAccount?: Omit<Account, 'id'>) => void;
  onSaveGrant?: (warrant: Omit<Warrant, 'id'> & { id?: string }) => void;
  /** Older name for either save. */
  onSave?: (data: any, cashTx?: Omit<Transaction, 'id'>, newAccount?: Omit<Account, 'id'>) => void;
  accounts?: Account[];
  cashAccounts?: Account[];
  transactionToEdit?: InvestmentTransaction | null;
  warrantToEdit?: Warrant | null;
  holdings?: HoldingSummary[];
  initialMode?: 'trade' | 'grant';
  /** Opens a trade already on this holding. */
  initialSymbol?: string;
}

const MODES: SwipeTabItem[] = [{ id: 'trade', title: 'Trade' }, { id: 'grant', title: 'Equity grant' }];
const SIDES: SwipeTabItem[] = [
  { id: 'buy', title: 'Buy', activeColor: 'bg-money-in', activeTextColor: 'text-on-primary' },
  { id: 'sell', title: 'Sell', activeColor: 'bg-money-out', activeTextColor: 'text-on-danger' },
];
const EVENT_TYPE_OPTIONS: PickerOption[] = [
  { id: 'buy', label: 'Buy' },
  { id: 'sell', label: 'Sell' },
  { id: 'dividend', label: 'Dividend' },
  { id: 'interest', label: 'Interest' },
  { id: 'reinvestment', label: 'Dividend reinvestment (DRIP)' },
  { id: 'fee', label: 'Broker / custody fee' },
  { id: 'withholding', label: 'Withholding tax' },
  { id: 'deposit', label: 'Cash deposit' },
  { id: 'withdrawal', label: 'Cash withdrawal' },
  { id: 'split', label: 'Stock split' },
  { id: 'transfer_in', label: 'Transfer in' },
  { id: 'transfer_out', label: 'Transfer out' },
  { id: 'opening_position', label: 'Opening position' },
];
const TAX_TYPES: SwipeTabItem[] = [{ id: 'percentage', title: 'Percentage' }, { id: 'amount', title: 'Fixed amount' }];
const SUB_TYPES: InvestmentSubType[] = ['Stock', 'ETF', 'Crypto', 'Pension Fund', 'Spare Change', 'Other'];
const CURRENCIES: PickerOption[] = CURRENCY_OPTIONS.map(option => ({ id: option.split(' ')[0], label: option }));

const subTypeFrom = (type: string): InvestmentSubType => {
  const text = type.toLowerCase();
  if (text.includes('etf')) return 'ETF';
  if (text.includes('crypto')) return 'Crypto';
  return 'Stock';
};

/** The trade and grant form (INV-09, INV-10). Trades and prices carry a currency, and a holding its exchange (D-026). */
const InvestmentModal: React.FC<InvestmentModalProps> = ({ onClose, onSaveTrade, onSaveGrant, onSave, accounts = [], cashAccounts = [], transactionToEdit, warrantToEdit, holdings = [], initialMode, initialSymbol }) => {
  const { preferences, setPreferences } = usePreferencesContext();
  const twelveDataApiKey = preferences.twelveDataApiKey || '';
  const configs = preferences.investmentPriceConfigs || {};
  const isEditingTrade = !!transactionToEdit;
  const isEditingGrant = !!warrantToEdit;
  const today = toLocalISOString(new Date());
  const startSymbol = transactionToEdit?.symbol ?? initialSymbol ?? '';
  const openCashAccounts = useMemo(() => cashAccounts.filter(a => a.status !== 'closed'), [cashAccounts]);
  const defaultTaxAccountId =
    warrantToEdit?.taxAccountId
    ?? warrantToEdit?.taxPayments?.find(tp => tp.accountId)?.accountId
    ?? openCashAccounts.find(a => a.isPrimary)?.id
    ?? openCashAccounts.find(a => a.type === 'Checking')?.id
    ?? openCashAccounts[0]?.id
    ?? cashAccounts[0]?.id
    ?? '';

  const initial = useRef({
    mode: (warrantToEdit ? 'grant' : transactionToEdit ? 'trade' : initialMode ?? 'trade') as 'trade' | 'grant',
    side: transactionToEdit?.type ?? ('buy' as 'buy' | 'sell'),
    eventType: (transactionToEdit ? effectiveEventType(transactionToEdit) : 'buy') as InvestmentEventType,
    symbol: startSymbol,
    name: transactionToEdit?.name ?? holdings.find(holding => holding.symbol === startSymbol)?.name ?? '',
    quantity: transactionToEdit ? String(transactionToEdit.quantity) : '',
    price: transactionToEdit ? String(transactionToEdit.price) : '',
    fee: transactionToEdit?.fee !== undefined ? String(transactionToEdit.fee) : '',
    withholding: transactionToEdit?.withholding !== undefined ? String(transactionToEdit.withholding) : '',
    date: transactionToEdit?.date ?? today,
    settlementDate: transactionToEdit?.settlementDate ?? '',
    accountId: transactionToEdit?.accountId ?? '',
    currency: (transactionToEdit ? transactionToEdit.currency ?? 'EUR' : configs[startSymbol]?.currency ?? 'EUR') as Currency,
    exchange: configs[startSymbol]?.exchange ?? '',
    notes: transactionToEdit?.notes ?? '',
    createCash: !isEditingTrade,
    cashAccountId: openCashAccounts[0]?.id ?? cashAccounts[0]?.id ?? '',
    subType: 'Stock' as InvestmentSubType,
    isin: warrantToEdit?.isin ?? '',
    grantName: warrantToEdit?.name ?? '',
    grantDate: warrantToEdit?.grantDate ?? today,
    grantQuantity: warrantToEdit ? String(warrantToEdit.quantity) : '',
    grantPrice: warrantToEdit ? String(warrantToEdit.grantPrice) : '10.00',
    taxType: warrantToEdit?.taxType ?? ('percentage' as 'amount' | 'percentage'),
    taxValue: String(warrantToEdit?.taxValue ?? 0),
    taxCurrency: warrantToEdit ? warrantToEdit.taxCurrency ?? '' : getMainCurrency(),
    taxAccountId: defaultTaxAccountId,
  });
  const [draft, setDraft] = useState(initial.current);
  const [taxPayments, setTaxPayments] = useState<PaymentTerm[]>(warrantToEdit?.taxPayments || []);
  const initialTaxPayments = useRef(JSON.stringify(warrantToEdit?.taxPayments || []));
  const [isCheckingSale, setCheckingSale] = useState(false);
  const update = (patch: Partial<typeof draft>) => setDraft(prev => ({ ...prev, ...patch }));

  const upperSymbol = draft.symbol.toUpperCase().trim();
  const debouncedSymbol = useDebounce(upperSymbol, 600);
  const investmentAccounts = useMemo(() => accounts.filter(account => account.type === 'Investment' && account.symbol), [accounts]);
  const existingAccount = investmentAccounts.find(account => account.symbol?.toUpperCase() === upperSymbol);
  const holding = holdings.find(item => item.symbol?.toUpperCase() === upperSymbol);
  const held = holding?.quantity ?? 0;
  const isNewSymbol = !isEditingTrade && !!upperSymbol && !holding && !existingAccount;

  const suggestions = useMemo(() => {
    const text = draft.symbol.toLowerCase();
    if (!text || existingAccount) return [];
    return investmentAccounts.filter(account => account.symbol?.toLowerCase().includes(text) || account.name.toLowerCase().includes(text)).slice(0, 5);
  }, [draft.symbol, investmentAccounts, existingAccount]);

  const [remoteSuggestions, setRemoteSuggestions] = useState<SymbolMetadata[]>([]);

  const fillFromTicker = useCallback(async (symbol: string) => {
    if (!symbol || !twelveDataApiKey) return;
    const metadata = await fetchSymbolMetadata(symbol, twelveDataApiKey);
    if (!metadata) return;
    const isKnown = CURRENCIES.some(option => option.id === metadata.currency);
    setDraft(prev => ({
      ...prev,
      name: prev.name || metadata.name,
      subType: subTypeFrom(metadata.type),
      exchange: prev.exchange || metadata.exchange || '',
      ...(isKnown ? { currency: metadata.currency as Currency } : {}),
    }));
  }, [twelveDataApiKey]);

  useEffect(() => {
    if (debouncedSymbol && isNewSymbol) {
      void fillFromTicker(debouncedSymbol);
      void searchSymbols(debouncedSymbol, twelveDataApiKey).then(setRemoteSuggestions);
    } else {
      setRemoteSuggestions([]);
    }
  }, [debouncedSymbol, isNewSymbol, fillFromTicker, twelveDataApiKey]);

  useEffect(() => {
    if (isEditingTrade || !existingAccount) return;
    const saved = configs[existingAccount.symbol!];
    update({ name: existingAccount.name, subType: (existingAccount.subType as InvestmentSubType) || 'Stock', currency: saved?.currency ?? 'EUR', exchange: saved?.exchange ?? '' });
  }, [existingAccount?.id]);

  const num = (v: string) => { const n = parseAmountInput(v); return Number.isFinite(n) ? n : 0; };
  const cashOnlyEvent = isCashOnlyInvestmentEvent(draft.eventType);
  const selectedCashAccount = cashAccounts.find(account => account.id === draft.cashAccountId);
  const impact = previewInvestmentEventImpact({
    eventType: draft.eventType,
    quantity: cashOnlyEvent ? (num(draft.quantity) || 1) : num(draft.quantity),
    price: num(draft.price),
    fee: num(draft.fee),
    withholding: num(draft.withholding),
    currency: draft.currency,
    targetCashCurrency: selectedCashAccount?.currency,
    conversionRates: preferences.conversionRates,
  });
  const total = impact.grossAmountNative;
  const grantCurrency = warrantToEdit?.grantCurrency ?? (warrantToEdit ? configs[warrantToEdit.isin]?.currency ?? 'EUR' : getMainCurrency());
  const grantTotal = num(draft.grantQuantity) * num(draft.grantPrice);
  const taxInputsChanged = draft.taxType !== initial.current.taxType || draft.taxValue !== initial.current.taxValue
    || (draft.taxType === 'percentage' && (draft.grantQuantity !== initial.current.grantQuantity || draft.grantPrice !== initial.current.grantPrice));
  const calculatedTax = draft.taxType === 'percentage' ? (grantTotal * num(draft.taxValue)) / 100 : num(draft.taxValue);
  const taxAmount = !taxInputsChanged && warrantToEdit?.taxAmount !== undefined ? warrantToEdit.taxAmount : calculatedTax;
  const taxCurrency = draft.taxType === 'amount' ? draft.taxCurrency || undefined :
    warrantToEdit ? warrantToEdit.grantCurrency : grantCurrency;
  const resolvedTaxAccountId = draft.taxAccountId || undefined;
  const resolvedTaxPayments = warrantTaxTermsForSave(
    taxPayments, warrantToEdit?.taxPayments?.map(term => term.id) ?? [], cashAccounts, resolvedTaxAccountId,
  );
  const { remaining: taxLeft, subtotals, unverifiedCount } = warrantTaxScheduleTotals(resolvedTaxPayments, taxAmount, taxCurrency);
  const proposedAmount = cashAccounts.find(account => account.id === resolvedTaxAccountId)?.currency === taxCurrency
    ? Math.max(0, taxLeft ?? 0) : 0;

  const save = (data: unknown, cashTx?: Omit<Transaction, 'id'>, newAccount?: Omit<Account, 'id'>, isGrant = false) => {
    if (isGrant && onSaveGrant) onSaveGrant(data as Omit<Warrant, 'id'>);
    else if (!isGrant && onSaveTrade) onSaveTrade(data as Omit<InvestmentTransaction, 'id'>, cashTx, newAccount);
    else if (onSave) onSave(data, cashTx, newAccount);
    else {
      toast.error("You can't save this from here");
      return;
    }
    onClose();
  };

  const saveTrade = () => {
    const quantity = cashOnlyEvent ? (num(draft.quantity) || 1) : num(draft.quantity);
    const price = num(draft.price);
    const fee = num(draft.fee);
    const withholding = num(draft.withholding);
    const name = draft.name.trim() || upperSymbol;
    const saved = configs[upperSymbol];
    // Only a new holding takes the trade's currency: changing an existing one would misread its whole price log.
    const priceCurrency = isNewSymbol ? draft.currency : saved?.currency;
    if (priceCurrency !== saved?.currency || draft.exchange.trim() !== (saved?.exchange ?? '')) {
      setPreferences(prev => ({ ...prev, investmentPriceConfigs: { ...(prev.investmentPriceConfigs || {}), [upperSymbol]: { ...(prev.investmentPriceConfigs?.[upperSymbol] || {}), currency: priceCurrency, exchange: draft.exchange.trim() || undefined } } }));
    }
    const cashAccount = cashAccounts.find(account => account.id === draft.cashAccountId);
    const legacySide: 'buy' | 'sell' = (draft.eventType === 'sell' || draft.eventType === 'transfer_out') ? 'sell' : 'buy';
    const netCashSigned = impact.netCashDeltaAccount;
    const cashTx: Omit<Transaction, 'id'> | undefined = draft.createCash && !isEditingTrade && cashAccount && impact.cashDirection !== 'none' ? {
      date: draft.settlementDate || draft.date,
      amount: netCashSigned,
      currency: cashAccount.currency,
      description: `${EVENT_TYPE_OPTIONS.find(o => o.id === draft.eventType)?.label ?? legacySide} ${cashOnlyEvent ? '' : `${quantity} `}${upperSymbol}`.trim(),
      category: 'Investments',
      accountId: cashAccount.id,
      type: netCashSigned < 0 ? 'expense' : 'income',
    } : undefined;
    const resolvedAccountId = draft.accountId || existingAccount?.id;
    const newAccount: Omit<Account, 'id'> | undefined = isNewSymbol ? { name, type: 'Investment', subType: draft.subType, balance: 0, currency: draft.currency, symbol: upperSymbol } : undefined;
    const locks = new Set(transactionToEdit?.lockedFields ?? []);
    if (isEditingTrade) {
      if (draft.quantity !== initial.current.quantity) locks.add('quantity');
      if (draft.price !== initial.current.price) locks.add('price');
      if (draft.fee !== initial.current.fee) locks.add('fee');
      if (draft.withholding !== initial.current.withholding) locks.add('withholding');
      if (draft.date !== initial.current.date) locks.add('date');
      if (draft.settlementDate !== initial.current.settlementDate) locks.add('settlementDate');
      if (draft.notes !== initial.current.notes) locks.add('notes');
    }
    save({
      ...(transactionToEdit ?? {}),
      id: transactionToEdit?.id,
      accountId: resolvedAccountId || undefined,
      symbol: upperSymbol,
      name,
      quantity,
      price,
      fee: fee > 0 ? fee : undefined,
      withholding: withholding > 0 ? withholding : undefined,
      grossAmount: impact.grossAmountNative,
      netAmount: impact.netCashDeltaNative,
      date: draft.date,
      settlementDate: draft.settlementDate || undefined,
      type: legacySide,
      eventType: draft.eventType,
      status: transactionToEdit?.status ?? 'booked',
      currency: draft.currency,
      notes: draft.notes.trim() || undefined,
      lockedFields: locks.size > 0 ? Array.from(locks) : undefined,
    }, cashTx, newAccount);
  };

  const handleSave = () => {
    if (draft.mode === 'trade') {
      if (!upperSymbol) {
        toast.error('Add a ticker');
        return;
      }
      if (cashOnlyEvent) {
        if (!(num(draft.price) > 0)) {
          toast.error('Enter an amount');
          return;
        }
      } else if (!(num(draft.quantity) > 0) || !(num(draft.price) > 0)) {
        toast.error('Enter a quantity and a price');
        return;
      }
      if ((draft.eventType === 'sell' || draft.eventType === 'transfer_out') && holding && num(draft.quantity) > held) {
        setCheckingSale(true);
        return;
      }
      saveTrade();
      return;
    }
    const isin = draft.isin.toUpperCase().trim();
    if (!isin) {
      toast.error('Add a ticker or ISIN');
      return;
    }
    if (!(num(draft.grantQuantity) > 0) || !(num(draft.grantPrice) > 0)) {
      toast.error('Enter a quantity and a grant price');
      return;
    }
    if (taxPayments.length > 0 && taxLeft !== undefined && Math.abs(taxLeft) >= 0.01) {
      toast.error(`Tax instalments are ${formatCurrency(Math.abs(taxLeft), taxCurrency)} ${taxLeft > 0 ? 'short' : 'over'}`);
      return;
    }
    save({
      id: warrantToEdit?.id, isin, name: draft.grantName.trim() || isin, grantDate: draft.grantDate, quantity: num(draft.grantQuantity), grantPrice: num(draft.grantPrice), grantCurrency: warrantToEdit ? warrantToEdit.grantCurrency : grantCurrency,
      taxType: warrantToEdit && !taxInputsChanged ? warrantToEdit.taxType : draft.taxType,
      taxValue: warrantToEdit && !taxInputsChanged ? warrantToEdit.taxValue : num(draft.taxValue),
      taxAmount, taxCurrency: draft.taxType === 'amount' ? taxCurrency : undefined,
      taxAccountId: resolvedTaxAccountId, taxPayments: resolvedTaxPayments,
    }, undefined, undefined, true);
  };

  const updatePayment = (id: string, changes: Partial<PaymentTerm>) => setTaxPayments(items => items.map(item => (item.id === id ? { ...item, ...changes } : item)));
  const cashAccountOptions = (selectedId?: string): PickerOption[] =>
    cashAccounts
      .filter(account => account.status !== 'closed' || account.id === selectedId)
      .map(account => ({
        id: account.id,
        label: account.name,
        description: formatCurrency(account.balance, account.currency),
      }));
  const isDirty = JSON.stringify(draft) !== JSON.stringify(initial.current) || JSON.stringify(taxPayments) !== initialTaxPayments.current;

  const title = isEditingTrade ? 'Edit trade' : isEditingGrant ? 'Edit grant' : draft.mode === 'trade' ? 'New trade' : 'New equity grant';

  return (
    <>
      <SidePanel
        isOpen
        onClose={onClose}
        title={title}
        isDirty={isDirty}
        footer={close => (
          <div className="flex items-center justify-between gap-3">
            <span className="type-caption min-w-0 text-muted">
              {draft.mode === 'trade' ? (total > 0 ? `Total ${formatCurrency(total, draft.currency)}` : '') : grantTotal > 0 ? `Total ${formatCurrency(grantTotal, grantCurrency)}` : ''}
            </span>
            <div className="flex shrink-0 gap-2">
              <Button variant="ghost" onPress={close}>Cancel</Button>
              <Button onPress={handleSave}>{isEditingTrade || isEditingGrant ? 'Save changes' : 'Save'}</Button>
            </div>
          </div>
        )}
      >
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); handleSave(); }}>
          {!isEditingTrade && !isEditingGrant && <SmoothTab fullWidth className="w-full" items={MODES} value={draft.mode} onChange={mode => update({ mode: mode as 'trade' | 'grant' })} label="Investment mode" />}

          {draft.mode === 'trade' ? (
            <>
              {(draft.eventType === 'buy' || draft.eventType === 'sell') && (
                <SmoothTab
                  fullWidth
                  className="w-full"
                  items={SIDES}
                  value={draft.side}
                  onChange={side => update({ side: side as 'buy' | 'sell', eventType: side as InvestmentEventType })}
                  label="Order side"
                />
              )}
              <Select
                label="Event type"
                options={EVENT_TYPE_OPTIONS}
                value={draft.eventType}
                onChange={id => {
                  const eventType = id as InvestmentEventType;
                  update({
                    eventType,
                    side: (eventType === 'sell' || eventType === 'transfer_out') ? 'sell' : 'buy',
                  });
                }}
              />
              <div>
                <TextInput label="Ticker" value={draft.symbol} onChange={symbol => update({ symbol })} isDisabled={isEditingTrade} autoFocus={!startSymbol} />
                {(suggestions.length > 0 || remoteSuggestions.length > 0) && (
                  <div className="mt-2 max-h-48 overflow-y-auto rounded-[var(--radius-lg)] border border-line bg-surface p-1 shadow-sm divide-y divide-line/40">
                    {suggestions.map(account => (
                      <button
                        key={account.id}
                        type="button"
                        onClick={() => update({ symbol: account.symbol ?? '' })}
                        className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left hover:bg-inset text-sm transition-colors"
                      >
                        <span className="font-semibold text-ink">{account.symbol}</span>
                        <span className="type-caption text-muted">{account.name} (Existing)</span>
                      </button>
                    ))}
                    {remoteSuggestions.map(item => {
                      const isKnown = CURRENCIES.some(option => option.id === item.currency);
                      return (
                        <button
                          key={`${item.symbol}:${item.exchange}`}
                          type="button"
                          onClick={() => {
                            update({
                              symbol: item.symbol,
                              name: item.name,
                              subType: subTypeFrom(item.type),
                              exchange: item.exchange,
                              ...(isKnown ? { currency: item.currency as Currency } : {}),
                            });
                            setRemoteSuggestions([]);
                          }}
                          className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left hover:bg-inset text-sm transition-colors"
                        >
                          <span className="min-w-0 pr-2">
                            <span className="font-semibold text-ink">{item.symbol}</span>
                            {item.exchange && <span className="ml-1.5 text-xs text-muted">({item.exchange})</span>}
                            <span className="block type-caption truncate text-muted">{item.name}</span>
                          </span>
                          <span className="type-caption shrink-0 font-medium text-muted">{item.currency || item.type}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <TextInput label="Name" value={draft.name} onChange={name => update({ name })} />
              <div className="grid grid-cols-2 gap-3">
                {!cashOnlyEvent && (
                  <TextInput label="Quantity" inputMode="decimal" value={draft.quantity} onChange={quantity => update({ quantity })} help={holding ? `You hold ${held.toLocaleString(undefined, { maximumFractionDigits: 20 })}.` : undefined} />
                )}
                <AmountInput
                  label={cashOnlyEvent ? 'Gross amount' : 'Price each'}
                  currency={draft.currency}
                  value={draft.price}
                  onChange={price => update({ price })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <AmountInput label="Broker fee" currency={draft.currency} value={draft.fee} onChange={fee => update({ fee })} />
                <AmountInput label="Withholding tax" currency={draft.currency} value={draft.withholding} onChange={withholding => update({ withholding })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Select label="Currency" options={CURRENCIES} value={draft.currency} onChange={id => update({ currency: id as Currency })} />
                <TextInput label="Exchange" value={draft.exchange} onChange={exchange => update({ exchange })} help="Optional, for tickers listed in several places." />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <DateInput label="Trade date" value={draft.date} onChange={date => update({ date })} />
                <DateInput label="Settlement date" value={draft.settlementDate} onChange={settlementDate => update({ settlementDate })} />
              </div>
              {investmentAccounts.length > 0 && (
                <Select
                  label="Investment account"
                  options={[
                    { id: '', label: 'Auto-match by ticker' },
                    ...investmentAccounts.map(account => ({
                      id: account.id,
                      label: `${account.name}${account.symbol ? ` (${account.symbol})` : ''}`,
                    })),
                  ]}
                  value={draft.accountId}
                  onChange={accountId => update({ accountId })}
                />
              )}
              <TextInput label="Notes" value={draft.notes} onChange={notes => update({ notes })} />
              {isNewSymbol && <Select label="Kind of asset" options={SUB_TYPES.map(item => ({ id: item, label: item }))} value={draft.subType} onChange={id => update({ subType: id as InvestmentSubType })} />}
              {!isEditingTrade && cashAccounts.length > 0 && (
                <div className="space-y-3 rounded-[var(--radius-lg)] border border-line/60 bg-surface/30 p-3.5">
                  <Switch isSelected={draft.createCash} onChange={createCash => update({ createCash })}>
                    {draft.side === 'buy' ? 'Deduct funds from a cash account' : 'Deposit funds into a cash account'}
                  </Switch>
                  {draft.createCash && (
                    <>
                      <Select
                        label="Account"
                        options={cashAccounts.map(account => ({
                          id: account.id,
                          label: account.name,
                          description: formatCurrency(account.balance, account.currency),
                        }))}
                        value={draft.cashAccountId}
                        onChange={cashAccountId => update({ cashAccountId })}
                      />
                      {(() => {
                        const selAccount = cashAccounts.find(account => account.id === draft.cashAccountId);
                        if (!selAccount || impact.cashDirection === 'none') return null;
                        const cashAmount = Math.abs(impact.netCashDeltaAccount);
                        const isDiffCurrency = selAccount.currency !== draft.currency;
                        return (
                          <div className="rounded-[var(--radius-md)] border border-line/40 bg-inset/40 p-2.5 type-caption space-y-1">
                            <div className="flex justify-between items-center text-ink font-medium">
                              <span>{impact.cashDirection === 'outflow' ? 'Account deduction' : 'Account deposit'} (incl. fees & withholding):</span>
                              <strong className="text-sm font-semibold">{formatCurrency(cashAmount, selAccount.currency)}</strong>
                            </div>
                            {impact.feeNative > 0 && (
                              <div className="flex justify-between text-muted">
                                <span>Fee included:</span>
                                <span>{formatCurrency(impact.feeNative, draft.currency)}</span>
                              </div>
                            )}
                            {impact.withholdingNative > 0 && (
                              <div className="flex justify-between text-muted">
                                <span>Withholding deducted:</span>
                                <span>{formatCurrency(impact.withholdingNative, draft.currency)}</span>
                              </div>
                            )}
                            {isDiffCurrency && (
                              <p className="mt-1 text-muted text-xs">
                                Converted from {formatCurrency(Math.abs(impact.netCashDeltaNative), draft.currency)} using your current exchange rates.
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <TextInput label="Ticker or ISIN" value={draft.isin} onChange={isin => update({ isin })} autoFocus />
              <TextInput label="Name" value={draft.grantName} onChange={grantName => update({ grantName })} />
              <div className="grid grid-cols-2 gap-3">
                <TextInput label="Quantity" inputMode="decimal" value={draft.grantQuantity} onChange={grantQuantity => update({ grantQuantity })} />
                <AmountInput label="Grant price" currency={grantCurrency} value={draft.grantPrice} onChange={grantPrice => update({ grantPrice })} />
              </div>
              <DateInput label="Grant date" value={draft.grantDate} onChange={grantDate => update({ grantDate })} />
              <div>
                <p className="type-label mb-1.5 text-ink">Tax</p>
                <SmoothTab fullWidth className="w-full" items={TAX_TYPES} value={draft.taxType} onChange={taxType => update({ taxType: taxType as 'amount' | 'percentage' })} label="Tax calculation type" />
              </div>
              <TextInput label={draft.taxType === 'percentage' ? 'Tax rate (%)' : 'Tax amount'} inputMode="decimal" value={draft.taxValue} onChange={taxValue => update({ taxValue })} help={taxCurrency ? `Tax comes to ${formatCurrency(taxAmount, taxCurrency)}.` : `Tax comes to ${taxAmount.toLocaleString()} in an unverified currency.`} />
              {draft.taxType === 'amount' && <Select label="Tax currency" options={CURRENCIES} value={draft.taxCurrency}
                placeholder="Unverified currency" onChange={taxCurrency => update({ taxCurrency })} />}
              {cashAccounts.length > 0 && (
                <Select
                  label="Pay tax from"
                  options={cashAccountOptions(draft.taxAccountId)}
                  value={draft.taxAccountId}
                  onChange={taxAccountId => {
                    const prevAccountId = draft.taxAccountId;
                    update({ taxAccountId });
                    setTaxPayments(items => items.map(item => (
                      !item.accountId || item.accountId === prevAccountId ? { ...item, accountId: taxAccountId } : item
                    )));
                  }}
                />
              )}
              <section aria-label="Tax instalments" className="space-y-3 rounded-[var(--radius-lg)] bg-inset p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="type-label text-ink">Instalments</h3>
                  <Button variant="secondary" size="sm" icon="add-01" onPress={() => setTaxPayments(items => [...items, { id: uuidv4(), label: `Tax payment ${items.length + 1}`, percentage: 0, amount: proposedAmount, dueDate: today, status: 'pending', accountId: draft.taxAccountId || undefined }])}>Add</Button>
                </div>
                {taxPayments.map(payment => {
                  const accountCurrency = cashAccounts.find(account => account.id === (payment.accountId || draft.taxAccountId))?.currency;
                  const legacy = !payment.currency && warrantToEdit?.taxPayments?.some(term => term.id === payment.id);
                  return (
                    <div key={payment.id} className="space-y-2 border-t border-line pt-3">
                      <div className="flex items-end gap-1">
                        <TextInput className="min-w-0 flex-1" label="Name" value={payment.label} onChange={label => updatePayment(payment.id, { label })} />
                        <IconButton icon="delete-02" label={`Remove ${payment.label}`} onPress={() => setTaxPayments(items => items.filter(item => item.id !== payment.id))} />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <AmountInput label="Amount" currency={payment.currency ?? accountCurrency ?? getMainCurrency()} value={String(payment.amount)} onChange={value => updatePayment(payment.id, { amount: num(value) })} />
                        <DateInput label="Due" value={payment.dueDate} onChange={dueDate => updatePayment(payment.id, { dueDate })} />
                      </div>
                      {legacy && (
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="type-caption text-muted">Unverified currency</p>
                          {accountCurrency && <Button variant="secondary" size="sm" onPress={() => updatePayment(payment.id, { currency: accountCurrency })}>
                            Confirm {accountCurrency}
                          </Button>}
                        </div>
                      )}
                      {cashAccounts.length > 0 && (
                        <Select
                          label="Account"
                          options={cashAccountOptions(payment.accountId || draft.taxAccountId)}
                          value={payment.accountId || draft.taxAccountId}
                          onChange={accountId => updatePayment(payment.id, { accountId })}
                        />
                      )}
                      <Select
                        label="Status"
                        options={[
                          { id: 'pending', label: 'Pending' },
                          { id: 'partial', label: 'Partially settled' },
                          { id: 'paid', label: 'Paid' },
                          { id: 'withheld', label: 'Withheld from income' },
                          { id: 'expired', label: 'Expired' },
                          { id: 'cancelled', label: 'Cancelled' },
                          { id: 'waived', label: 'Waived' },
                        ]}
                        value={payment.status}
                        onChange={status => updatePayment(payment.id, {
                          status: status as PaymentTerm['status'],
                          resolvedDate: (status === 'paid' || isArchivedPaymentTermStatus(status as PaymentTerm['status']))
                            ? (payment.resolvedDate || today)
                            : undefined,
                        })}
                      />
                    </div>
                  );
                })}
                {taxPayments.length > 0 && (
                  <div className="type-caption space-y-1 text-muted">
                    {taxLeft !== undefined ? (
                      <p>{Math.abs(taxLeft) < 0.01 ? 'Instalments match the tax.' : `${formatCurrency(Math.abs(taxLeft), taxCurrency)} ${taxLeft > 0 ? 'still to schedule' : 'too much scheduled'}.`}</p>
                    ) : (
                      <>
                        <p>To compare with the grant tax, all instalments need the same verified currency as the tax.</p>
                        {subtotals.map(([currency, amount]) => <p key={currency}>{currency} subtotal <Amount value={amount} currency={currency} /></p>)}
                        {unverifiedCount > 0 && <p>Unverified instalments: {unverifiedCount}</p>}
                      </>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </form>
      </SidePanel>
      <ConfirmDialog
        isOpen={isCheckingSale}
        onClose={() => setCheckingSale(false)}
        onConfirm={() => { setCheckingSale(false); saveTrade(); }}
        title="Sell more than you hold?"
        message={`You hold ${held.toLocaleString(undefined, { maximumFractionDigits: 20 })}, and this sells ${draft.quantity}.`}
        confirmLabel="Sell anyway"
      />
    </>
  );
};

export default InvestmentModal;
