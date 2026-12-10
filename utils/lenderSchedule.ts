import type { ScheduledPayment } from '../types';
import { parseAmountInput } from './scheduleModel';

/*
 * AT-506: a lender's repayment schedule, pasted or from a CSV/text file, read into per-installment edits of the existing
 * schedule (the same edits "Edit payment" makes, so the amortization engine stays the one source). Only figures the file
 * has are used; a missing one is never filled in here (the engine works it out from the others, and the preview says so).
 * Installments already paid keep what was recorded. Nothing is saved until you apply the preview.
 */

export interface LenderRow {
  line: number;
  paymentNumber: number;
  date?: string;
  totalPayment?: number;
  principal?: number;
  interest?: number;
  /** Shown in the preview; the row still applies. */
  notes: string[];
  /** The row is left out. */
  error?: string;
}

type Column = 'number' | 'date' | 'total' | 'principal' | 'interest' | 'fees' | 'balance';

// Order matters: the first match wins, so 'Remaining principal' is a balance and 'Payment date' a date.
const HEADER_WORDS: [Column, RegExp][] = [
  ['number', /^(#|no\.?|nr\.?|n°|number|installment|instalment|payment ?(no|number|#))$/i],
  ['date', /date|due|datum/i],
  ['balance', /balance|remaining|outstanding|solde|restschuld|restant/i],
  ['principal', /principal|capital|amorti[sz]|tilgung|kapitaal/i],
  ['interest', /interest|intérêt|interet|zinsen/i],
  ['fees', /fee|frais|gebühr|insurance|assurance/i],
  ['total', /total|payment|amount|mensualité|montant|annuität|rate|instal/i],
];

/** Columns of one line: tabs or semicolons if there are any, else spaces, else commas (dot-decimal CSV). */
const cells = (line: string): string[] => {
  if (/[\t;]/.test(line)) return line.split(/[\t;]/).map(c => c.trim());
  if (/\s/.test(line.trim())) return line.trim().split(/\s+/);
  return line.split(',').map(c => c.trim());
};

const amount = (raw: string | undefined): number | undefined => {
  if (raw === undefined || raw.trim() === '' || raw.trim() === '-') return undefined;
  const value = parseAmountInput(raw.replace(/["'€$£]|EUR|USD|GBP|CHF/gi, ''));
  return Number.isFinite(value) ? value : NaN;
};

/** dd/mm/yyyy, dd.mm.yyyy, dd-mm-yyyy or yyyy-mm-dd as yyyy-mm-dd; anything else undefined. */
const isoDate = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined;
  const v = raw.trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return undefined;
};

const headerMap = (header: string[]): Partial<Record<Column, number>> | null => {
  const map: Partial<Record<Column, number>> = {};
  header.forEach((name, index) => {
    const hit = HEADER_WORDS.find(([column, re]) => map[column] === undefined && re.test(name.trim()));
    if (hit) map[hit[0]] = index;
  });
  return map.principal !== undefined || map.interest !== undefined || map.total !== undefined ? map : null;
};

/** AT-803: a schedule is at most a few hundred lines; anything far larger is not one, and is refused before parsing. */
export const MAX_LENDER_LINES = 2000;

/**
 * Reads the text into rows against the current schedule. Without a header, columns are number, total, principal,
 * interest (the old bulk-edit format; 2 amounts = principal and interest, 1 = total).
 */
export function parseLenderSchedule(text: string, schedule: Pick<ScheduledPayment, 'paymentNumber' | 'date' | 'status'>[]): LenderRow[] {
  // Split the whole text (no split limit): a limit could silently cut a long schedule short once blank lines are dropped.
  const lines = text.split(/\r?\n/).map((raw, index) => ({ raw: raw.slice(0, 1000), line: index + 1 })).filter(item => item.raw.trim());
  if (lines.length > MAX_LENDER_LINES) return [{ line: 0, paymentNumber: 0, notes: [], error: `More than ${MAX_LENDER_LINES} lines; paste only the schedule.` }];
  if (!lines.length) return [];
  const first = cells(lines[0].raw);
  const map = /[a-z]/i.test(lines[0].raw) ? headerMap(first) : null;
  const body = map ? lines.slice(1) : lines;
  const byDate = new Map(schedule.map(item => [item.date, item]));
  const byNumber = new Map(schedule.map(item => [item.paymentNumber, item]));

  return body.map(({ raw, line }): LenderRow => {
    const c = cells(raw);
    const pick = (column: Column) => (map && map[column] !== undefined ? c[map[column]!] : undefined);
    let number: number | undefined;
    let date: string | undefined;
    let total: number | undefined;
    let principal: number | undefined;
    let interest: number | undefined;
    let fees: number | undefined;
    const notes: string[] = [];

    if (map) {
      number = pick('number') !== undefined ? parseInt(pick('number')!, 10) : undefined;
      date = isoDate(pick('date'));
      total = amount(pick('total'));
      principal = amount(pick('principal'));
      interest = amount(pick('interest'));
      fees = amount(pick('fees'));
      if (pick('date') && !date) return { line, paymentNumber: 0, notes, error: `Line ${line}: "${pick('date')}" is not a date.` };
    } else {
      number = parseInt(c[0], 10);
      const amounts = c.slice(1, 4).map(amount);
      if (amounts.length === 3) [total, principal, interest] = amounts;
      else if (amounts.length === 2) [principal, interest] = amounts;
      else if (amounts.length === 1) [total] = amounts;
    }
    if ([total, principal, interest, fees].some(v => Number.isNaN(v))) return { line, paymentNumber: number || 0, notes, error: `Line ${line}: an amount can't be read.` };
    if (total === undefined && principal === undefined && interest === undefined) return { line, paymentNumber: number || 0, notes, error: `Line ${line}: no amounts.` };

    // Identity: the installment number when the file has one, else the exact due date.
    let target = number && number > 0 ? byNumber.get(number) : undefined;
    if (!target && date) target = byDate.get(date);
    if (!target) return { line, paymentNumber: number || 0, notes, error: number ? `Line ${line}: payment ${number} is not in this loan's schedule.` : `Line ${line}: no payment number, and no payment is due on ${date ?? 'that date'}.` };
    if (date && target.date !== date) notes.push(`lender's date ${date}, schedule ${target.date} (date not changed)`);
    if (target.status === 'Paid' || target.status === 'Partial') return { line, paymentNumber: target.paymentNumber, notes, error: `Line ${line}: payment ${target.paymentNumber} is already paid; kept as recorded.` };

    // Fees are not part of principal or interest; with a total that includes them, P + I + fees must add up.
    const parts = (principal ?? 0) + (interest ?? 0) + (fees ?? 0);
    if (total !== undefined && principal !== undefined && interest !== undefined && Math.abs(parts - total) > 0.011) {
      return { line, paymentNumber: target.paymentNumber, notes, error: `Line ${line}: principal + interest${fees ? ' + fees' : ''} (${parts.toFixed(2)}) is not the total (${total.toFixed(2)}).` };
    }
    // shortcut: fees are checked against the total but not stored (the schedule has no fee field); store them when it does.
    if (fees) { notes.push(`fees ${fees.toFixed(2)} not stored`); if (total !== undefined) total = Math.round((total - fees) * 100) / 100; }
    if (total !== undefined && principal !== undefined && interest === undefined) notes.push('interest not in the file: worked out as total − principal');
    if (total !== undefined && interest !== undefined && principal === undefined) notes.push('principal not in the file: worked out as total − interest');
    if (total === undefined && principal !== undefined && interest !== undefined) total = Math.round((principal + interest) * 100) / 100;
    if (total === undefined && (principal === undefined || interest === undefined)) notes.push(`${principal === undefined ? 'principal' : 'interest'} and total not in the file: left as the schedule has them`);
    return { line, paymentNumber: target.paymentNumber, date, totalPayment: total, principal, interest, notes };
  });
}

/** The edits a preview applies: one per valid row, only the figures the file gave. */
export const lenderRowsToOverrides = (rows: LenderRow[]): Record<number, Partial<ScheduledPayment>> =>
  Object.fromEntries(rows.filter(row => !row.error).map(row => [row.paymentNumber, {
    ...(row.totalPayment !== undefined ? { totalPayment: row.totalPayment } : {}),
    ...(row.principal !== undefined ? { principal: row.principal } : {}),
    ...(row.interest !== undefined ? { interest: row.interest } : {}),
  }]));
