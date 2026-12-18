import { v4 as uuidv4 } from 'uuid';
import type { Currency, InvestmentEventType, InvestmentTransaction } from '../types';
import { toLocalISOString } from '../utils';
import { parseCSV, parseDate } from './importParsing';
import { parseAmount } from './parseAmount';
import { normalizeTicker } from './investmentInstruments';

export type BrokerageImportProfileId =
  | 'crystal-csv'
  | 'degiro-csv'
  | 'ibkr-csv'
  | 'trading212-csv'
  | 'position-snapshot-csv';

export interface BrokerageImportRowPreview {
  rowIndex: number;
  baseSignature: string;
  sourceHash: string;
  status: 'ready' | 'duplicate' | 'error';
  reason?: string;
  draft?: Omit<InvestmentTransaction, 'id'>;
  raw: Record<string, string>;
}

export interface BrokerageImportPreview {
  profile: BrokerageImportProfileId;
  rows: BrokerageImportRowPreview[];
  readyCount: number;
  duplicateCount: number;
  errorCount: number;
}

export interface ApplyBrokerageImportResult {
  batchId: string;
  transactions: InvestmentTransaction[];
  added: InvestmentTransaction[];
  skippedDuplicateHashes: string[];
}

export interface UndoBrokerageImportResult {
  batchId: string;
  transactions: InvestmentTransaction[];
  removedIds: string[];
  preservedEditedIds: string[];
}

const VALID_CURRENCIES = new Set<string>(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD']);

function evidenceOf(tx: Pick<InvestmentTransaction, 'sourceEvidence'>): Record<string, unknown> {
  return (tx.sourceEvidence ?? {}) as Record<string, unknown>;
}

function pickField(row: Record<string, unknown>, candidates: string[]): string {
  const entries = Object.entries(row);
  for (const cand of candidates) {
    const target = cand.toLowerCase();
    for (const [k, v] of entries) {
      if (k.trim().toLowerCase() === target && v !== undefined && v !== null) {
        return String(v).trim();
      }
    }
  }
  return '';
}

function mapActionToEventType(rawAction: string, qty: number): InvestmentEventType {
  const norm = rawAction.trim().toLowerCase();
  if (!norm) return qty < 0 ? 'sell' : 'buy';
  if (norm.includes('sell') || norm === 'sld') return 'sell';
  if (norm.includes('buy') || norm === 'bot') return 'buy';
  if (norm.includes('dividend') || norm.includes('div')) return 'dividend';
  if (norm.includes('reinvest') || norm.includes('drip')) return 'reinvestment';
  if (norm.includes('interest')) return 'interest';
  if (norm.includes('withhold') || norm.includes('tax')) return 'withholding';
  if (norm.includes('fee') || norm.includes('commission')) return 'fee';
  if (norm.includes('deposit')) return 'deposit';
  if (norm.includes('withdraw')) return 'withdrawal';
  if (norm.includes('split')) return 'split';
  if (norm.includes('transfer in') || norm === 'transfer_in') return 'transfer_in';
  if (norm.includes('transfer out') || norm === 'transfer_out') return 'transfer_out';
  if (norm.includes('opening') || norm.includes('snapshot') || norm === 'position') return 'opening_position';
  return qty < 0 ? 'sell' : 'buy';
}

function normalizeDateString(rawDate: string): string | null {
  const trimmed = rawDate.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  for (const fmt of ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']) {
    const parsed = parseDate(trimmed, fmt);
    if (parsed) return toLocalISOString(parsed);
  }
  return null;
}

export function detectBrokerageProfile(headers: string[]): BrokerageImportProfileId {
  const lower = new Set(headers.map(h => h.trim().toLowerCase()));
  if (lower.has('product') && lower.has('order id')) return 'degiro-csv';
  if (lower.has('action') && lower.has('no. of shares')) return 'trading212-csv';
  if (lower.has('clientaccountid') || (lower.has('symbol') && lower.has('t. price'))) return 'ibkr-csv';
  if (lower.has('snapshotdate') || (lower.has('quantity') && lower.has('unitcost') && !lower.has('action'))) {
    return 'position-snapshot-csv';
  }
  return 'crystal-csv';
}

function computeBaseSignature(draft: Omit<InvestmentTransaction, 'id'>): string {
  return [
    draft.date,
    draft.eventType ?? draft.type,
    draft.symbol,
    draft.quantity,
    draft.price,
    draft.currency ?? 'EUR',
    draft.fee ?? 0,
    draft.withholding ?? 0,
    draft.accountId ?? '',
  ].join('|');
}

export function previewBrokerageCsvImport(
  csvText: string,
  options: {
    profile?: BrokerageImportProfileId;
    delimiter?: string;
    defaultAccountId?: string;
    defaultCurrency?: Currency;
    existingTransactions?: InvestmentTransaction[];
  } = {}
): BrokerageImportPreview {
  const delimiter = options.delimiter ?? (csvText.includes(';') && !csvText.includes(',') ? ';' : ',');
  const parsed = parseCSV(csvText, delimiter);
  const profile = options.profile ?? detectBrokerageProfile(parsed.headers);
  const defaultCurrency = options.defaultCurrency ?? 'EUR';
  const existingHashes = new Set<string>();
  const existingBaseCounts = new Map<string, number>();

  for (const tx of options.existingTransactions ?? []) {
    const ev = evidenceOf(tx);
    if (typeof ev.sourceHash === 'string' && ev.sourceHash) {
      existingHashes.add(ev.sourceHash);
    }
    const base = computeBaseSignature(tx);
    existingBaseCounts.set(base, (existingBaseCounts.get(base) ?? 0) + 1);
  }

  const fileBaseCounts = new Map<string, number>();
  const rows: BrokerageImportRowPreview[] = [];

  parsed.data.forEach((rawRow, idx) => {
    const raw: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      raw[k] = String(v ?? '');
    }

    const rawSymbol = pickField(rawRow, ['Symbol', 'Ticker', 'Product', 'ISIN']);
    const rawName = pickField(rawRow, ['Name', 'Product', 'Description']) || rawSymbol;
    const rawDate = pickField(rawRow, ['Date', 'TradeDate', 'Time', 'SnapshotDate', 'Trade Date']);
    const rawAction = pickField(rawRow, ['EventType', 'Action', 'Type', 'Side', 'Buy/Sell']);
    const rawQty = pickField(rawRow, ['Quantity', 'No. of shares', 'Shares', 'Units']);
    const rawPrice = pickField(rawRow, ['Price', 'Price / share', 'T. Price', 'UnitCost', 'Cost Basis', 'Amount']);
    const rawFee = pickField(rawRow, ['Fee', 'Transaction and/or third', 'Comm/Fee', 'Commission', 'Charge amount']);
    const rawWithholding = pickField(rawRow, ['Withholding', 'Withholding tax', 'Tax']);
    const rawCurrency = pickField(rawRow, ['Currency', 'Currency (Price / share)', 'CurrencyPrimary', 'Local value currency']).toUpperCase();
    const rawExchange = pickField(rawRow, ['Exchange', 'Reference']);
    const rawAccount = pickField(rawRow, ['AccountId', 'Account', 'ClientAccountID']);

    const symbol = normalizeTicker(rawSymbol);
    const isoDate = normalizeDateString(rawDate);
    const qtyNum = rawQty ? parseAmount(rawQty) : Number.NaN;
    const priceNum = rawPrice ? parseAmount(rawPrice) : Number.NaN;
    const feeNum = rawFee ? Math.abs(parseAmount(rawFee) || 0) : 0;
    const taxNum = rawWithholding ? Math.abs(parseAmount(rawWithholding) || 0) : 0;
    const currency = (VALID_CURRENCIES.has(rawCurrency) ? rawCurrency : defaultCurrency) as Currency;

    if (!symbol) {
      rows.push({
        rowIndex: idx + 1,
        baseSignature: `err|${idx}`,
        sourceHash: `err|${idx}`,
        status: 'error',
        reason: 'Missing ticker or ISIN.',
        raw,
      });
      return;
    }

    if (!isoDate) {
      rows.push({
        rowIndex: idx + 1,
        baseSignature: `err|${idx}`,
        sourceHash: `err|${idx}`,
        status: 'error',
        reason: `Unreadable date "${rawDate}".`,
        raw,
      });
      return;
    }

    if (!Number.isFinite(qtyNum) || Math.abs(qtyNum) === 0 || !Number.isFinite(priceNum) || priceNum < 0) {
      rows.push({
        rowIndex: idx + 1,
        baseSignature: `err|${idx}`,
        sourceHash: `err|${idx}`,
        status: 'error',
        reason: 'Missing or invalid quantity/price (incomplete values are never fabricated).',
        raw,
      });
      return;
    }

    const eventType = profile === 'position-snapshot-csv'
      ? 'opening_position'
      : mapActionToEventType(rawAction, qtyNum);
    const absQty = Math.abs(qtyNum);
    const legacySide: 'buy' | 'sell' = (eventType === 'sell' || eventType === 'transfer_out') ? 'sell' : 'buy';

    const evidence: Record<string, unknown> = rawExchange ? { exchange: rawExchange, profile } : { profile };
    const draft: Omit<InvestmentTransaction, 'id'> = {
      accountId: rawAccount || options.defaultAccountId,
      symbol,
      name: rawName || symbol,
      quantity: absQty,
      price: priceNum,
      fee: feeNum > 0 ? feeNum : undefined,
      withholding: taxNum > 0 ? taxNum : undefined,
      currency,
      date: isoDate,
      type: legacySide,
      eventType,
      status: 'booked',
      sourceEvidence: evidence,
    };

    const baseSignature = computeBaseSignature(draft);
    const fileOccurrence = fileBaseCounts.get(baseSignature) ?? 0;
    fileBaseCounts.set(baseSignature, fileOccurrence + 1);
    const sourceHash = `${baseSignature}#${fileOccurrence}`;
    evidence.sourceHash = sourceHash;

    // Duplicate if this exact multiset occurrence hash is already stored, OR if existing manual records
    // already contain at least (fileOccurrence + 1) copies of this identical base signature.
    const isDuplicate =
      existingHashes.has(sourceHash) ||
      (existingBaseCounts.get(baseSignature) ?? 0) > fileOccurrence;

    rows.push({
      rowIndex: idx + 1,
      baseSignature,
      sourceHash,
      status: isDuplicate ? 'duplicate' : 'ready',
      reason: isDuplicate ? 'Already imported or matches an existing transaction at this occurrence index.' : undefined,
      draft,
      raw,
    });
  });

  return {
    profile,
    rows,
    readyCount: rows.filter(r => r.status === 'ready').length,
    duplicateCount: rows.filter(r => r.status === 'duplicate').length,
    errorCount: rows.filter(r => r.status === 'error').length,
  };
}

export function applyBrokerageImport(
  existingTransactions: InvestmentTransaction[],
  preview: BrokerageImportPreview,
  batchId = `import_${uuidv4()}`
): ApplyBrokerageImportResult {
  const existingHashes = new Set(
    existingTransactions
      .map(tx => evidenceOf(tx).sourceHash)
      .filter((h): h is string => typeof h === 'string' && h.length > 0)
  );
  const added: InvestmentTransaction[] = [];
  const skippedDuplicateHashes: string[] = [];

  for (const row of preview.rows) {
    if (row.status !== 'ready' || !row.draft) {
      if (row.status === 'duplicate') {
        skippedDuplicateHashes.push(row.sourceHash);
      }
      continue;
    }
    if (existingHashes.has(row.sourceHash)) {
      skippedDuplicateHashes.push(row.sourceHash);
      continue;
    }
    existingHashes.add(row.sourceHash);
    added.push({
      ...row.draft,
      id: uuidv4(),
      sourceEvidence: {
        ...evidenceOf(row.draft),
        importBatchId: batchId,
        sourceHash: row.sourceHash,
      },
    });
  }

  return {
    batchId,
    transactions: [...existingTransactions, ...added],
    added,
    skippedDuplicateHashes,
  };
}

/**
 * Rolls back an import batch while preserving any record that the user subsequently edited/locked (AT-039).
 */
export function undoBrokerageImport(
  transactions: InvestmentTransaction[],
  batchId: string
): UndoBrokerageImportResult {
  const removedIds: string[] = [];
  const preservedEditedIds: string[] = [];
  const next: InvestmentTransaction[] = [];

  for (const tx of transactions) {
    const ev = evidenceOf(tx);
    if (ev.importBatchId !== batchId) {
      next.push(tx);
      continue;
    }
    const wasUserEdited = (tx.lockedFields && tx.lockedFields.length > 0) || Boolean(ev.userEditedAfterImport);
    if (wasUserEdited) {
      preservedEditedIds.push(tx.id);
      next.push(tx);
    } else {
      removedIds.push(tx.id);
    }
  }

  return {
    batchId,
    transactions: next,
    removedIds,
    preservedEditedIds,
  };
}
