import { currencyDigits } from './currencies';
import { parseAmount } from './parseAmount';
import { safeRound } from '../utils';

/**
 * Four explicit monetary parsing / formatting contracts:
 * 1. Interactive monetary input (`parseInteractiveAmount`, `sanitizeInteractiveInput`):
 *    Preserves raw user text while typing, accepts `.` and `,` as decimal marks, distinguishes
 *    empty / incomplete states (`""`, `"650."`, `"650,"`, `"."`, `"-"`) from `0`, and accepts
 *    pasted localized strings (`"1,234.56"`, `"1.234,56"`, `"€ 650,42"`).
 * 2. Committed monetary value (`parseCommittedAmount`, `formatCommittedAmount`, `normalizeAmountOnBlur`):
 *    Validates a finished monetary field, enforces sign/range rules, and rounds using currency precision.
 * 3. Localized CSV/import parsing: `parseAmount` in `utils/parseAmount.ts` (unchanged import semantics).
 * 4. Financial arithmetic: `safeAdd`, `safeSubtract`, `safeMultiply`, `safeRound` in `utils.ts` (big.js).
 */

export interface InteractiveAmountParse {
  /** Whether the text is syntactically acceptable while editing (including empty/incomplete). */
  valid: boolean;
  /** Parsed numeric value when interpretable (e.g. "650." -> 650, ".42" -> 0.42), or null when empty/unparseable. */
  value: number | null;
  /** True for empty string or trailing/leading separator states like "650.", "650,", ".", "-". */
  incomplete: boolean;
}

const SIMPLE_INTERACTIVE_RE = /^(-)?(\d*)(?:([.,])(\d*))?$/;

/**
 * Parses an amount currently being edited by a user.
 * Unlike `parseAmount` (which treats a single separator + 3 digits like "1,234" as thousands),
 * interactive typing treats a single `.` or `,` with no grouping characters as a decimal mark
 * so users can freely type `650.`, `650,42`, `.42`, or 3-decimal currencies like `10.125`.
 * When multiple separators, spaces, or currency symbols are present (e.g. pasted `"€ 1.234,56"`),
 * falls back to `parseAmount()`.
 */
export function parseInteractiveAmount(raw: string | null | undefined): InteractiveAmountParse {
  if (raw == null) return { valid: true, value: null, incomplete: true };
  const trimmed = raw.trim();
  if (trimmed === '') return { valid: true, value: null, incomplete: true };

  const simple = SIMPLE_INTERACTIVE_RE.exec(trimmed);
  if (simple) {
    const [, sign, whole, sep, frac] = simple;
    const hasWhole = whole.length > 0;
    const hasFrac = (frac?.length ?? 0) > 0;
    if (!hasWhole && !hasFrac) {
      // "-", ".", ",", "-.", "-,"
      return { valid: true, value: null, incomplete: true };
    }
    const normalized = `${sign || ''}${whole || '0'}${hasFrac ? `.${frac}` : ''}`;
    const num = Number(normalized);
    if (!Number.isFinite(num)) return { valid: false, value: null, incomplete: false };
    const incomplete = !!sep && !hasFrac;
    return { valid: true, value: num, incomplete };
  }

  // Fallback for pasted localized strings (e.g. "1,234.56", "1.234,56", "€ 650,42", "1 234,50").
  const parsed = parseAmount(trimmed);
  if (Number.isFinite(parsed)) {
    return { valid: true, value: parsed, incomplete: false };
  }
  return { valid: false, value: null, incomplete: false };
}

export interface CommittedAmountOptions {
  allowNegative?: boolean;
  allowZero?: boolean;
  currency?: string;
}

export type CommittedAmountResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

/**
 * Validates and rounds a finished monetary input at a commit boundary (blur / submit).
 */
export function parseCommittedAmount(
  raw: string | null | undefined,
  options: CommittedAmountOptions = {},
): CommittedAmountResult {
  const { allowNegative = false, allowZero = true, currency = 'EUR' } = options;
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return { ok: false, error: 'Enter an amount' };

  const parsed = parseInteractiveAmount(trimmed);
  if (!parsed.valid || parsed.value === null || !Number.isFinite(parsed.value)) {
    return { ok: false, error: 'Enter a valid amount' };
  }
  if (!allowNegative && parsed.value < 0) {
    return { ok: false, error: 'Amount cannot be negative' };
  }
  const digits = currencyDigits(currency);
  const rounded = safeRound(parsed.value, digits);
  if (!allowZero && rounded === 0) {
    return { ok: false, error: 'Amount must be greater than zero' };
  }
  return { ok: true, value: rounded };
}

/** Formats a numeric monetary value for a committed form field using currency precision. */
export function formatCommittedAmount(value: number, currency: string = 'EUR'): string {
  const digits = currencyDigits(currency);
  const rounded = safeRound(value, digits);
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(digits);
}

/** Normalizes a form field string on blur (e.g. "650." -> "650.00", "650,42" -> "650.42"). Empty stays empty. */
export function normalizeAmountOnBlur(raw: string, currency: string = 'EUR'): string {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const parsed = parseInteractiveAmount(trimmed);
  if (!parsed.valid || parsed.value === null) return raw;
  return formatCommittedAmount(parsed.value, currency);
}

/**
 * Accepts interactive keystrokes (`650.`, `650,42`, `.42`, `-`) as-is, and normalizes pasted
 * localized strings (`€ 1.234,56`, `1,234.56`) into a clean decimal input string.
 * Returns `null` if the string should be rejected.
 */
export function sanitizeInteractiveInput(val: string): string | null {
  if (val === '' || val === '-') return val;
  if (SIMPLE_INTERACTIVE_RE.test(val)) return val;
  // Multi-character paste with currency symbol, spaces, or thousands separators.
  if (val.length > 1) {
    const parsed = parseAmount(val);
    if (Number.isFinite(parsed)) {
      return String(parsed);
    }
  }
  return null;
}
