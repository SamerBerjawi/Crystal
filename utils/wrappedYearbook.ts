import type { Currency } from '../types';
import { getMainCurrency, round2, safeAdd, safeSubtract } from '../utils';
import type { Wrapped } from './wrappedModel';

export type YearbookChapterId = 'money' | 'wealth' | 'lifestyle' | 'adventures' | 'progress';

export interface YearbookWealthBridge {
  reportingCurrency: Currency;
  openingNetWorth: number;
  netOperatingSavings: number;
  investmentValuationChange: number;
  fxTranslationEffect: number;
  /** Balance-sheet transfers (`-cash, -debt` and `-cash, +investment`) never count twice as wealth gain (AT-103). */
  debtPrincipalRepaidTransferNeutral: number;
  investmentPurchasesTransferNeutral: number;
  residual: number;
  closingNetWorth: number;
}

export interface YearbookPrivacyOptions {
  hideAmounts: boolean;
  hideNames: boolean;
  hideMerchants: boolean;
  hideAccounts: boolean;
}

export interface YearbookExportPayload {
  year: number;
  publicShareEnabled: false;
  chaptersIncluded: YearbookChapterId[];
  privacy: YearbookPrivacyOptions;
  headlineSummary: string;
  stats: {
    income: string;
    expense: string;
    saved: string;
    netWorthChange: string;
  };
  topCategories: { label: string; total: string }[];
  topMerchants: { label: string; total: string }[];
  bridge?: {
    openingNetWorth: string;
    netOperatingSavings: string;
    investmentValuationChange: string;
    closingNetWorth: string;
    transferNeutralNote: string;
  };
  metadata: {
    redacted: boolean;
    generatedAtIso: string;
  };
}

/**
 * Reconciles opening to closing net worth without double-counting loan principal repayment
 * or investment acquisitions as extra wealth creation (IR-804, AT-103).
 */
export function buildYearbookWealthBridge(input: {
  reportingCurrency?: Currency;
  openingNetWorth: number;
  closingNetWorth: number;
  netOperatingSavings: number;
  investmentValuationChange: number;
  fxTranslationEffect?: number;
  debtPrincipalRepaidInformational?: number;
  investmentPurchasesInformational?: number;
}): YearbookWealthBridge {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const fx = round2(input.fxTranslationEffect ?? 0);
  const explained = round2(
    safeAdd(
      input.openingNetWorth,
      safeAdd(input.netOperatingSavings, safeAdd(input.investmentValuationChange, fx))
    )
  );
  const residual = round2(safeSubtract(input.closingNetWorth, explained));

  return {
    reportingCurrency,
    openingNetWorth: round2(input.openingNetWorth),
    netOperatingSavings: round2(input.netOperatingSavings),
    investmentValuationChange: round2(input.investmentValuationChange),
    fxTranslationEffect: fx,
    debtPrincipalRepaidTransferNeutral: round2(input.debtPrincipalRepaidInformational ?? 0),
    investmentPurchasesTransferNeutral: round2(input.investmentPurchasesInformational ?? 0),
    residual,
    closingNetWorth: round2(input.closingNetWorth),
  };
}

/**
 * Builds a private-by-default Financial Yearbook export supporting chapter selection and full
 * amount/merchant/name/account redaction across every output text, stat, and metadata field (IR-805, AT-104).
 */
export function buildYearbookExportPayload(input: {
  wrapped: Wrapped;
  bridge?: YearbookWealthBridge;
  chapters?: YearbookChapterId[];
  privacy?: Partial<YearbookPrivacyOptions>;
  reportingCurrency?: Currency;
  generatedAtIso: string;
}): YearbookExportPayload {
  const currency = input.reportingCurrency ?? getMainCurrency();
  const chaptersIncluded: YearbookChapterId[] = input.chapters ?? ['money', 'wealth', 'lifestyle', 'adventures', 'progress'];
  const privacy: YearbookPrivacyOptions = {
    hideAmounts: Boolean(input.privacy?.hideAmounts),
    hideNames: Boolean(input.privacy?.hideNames),
    hideMerchants: Boolean(input.privacy?.hideMerchants),
    hideAccounts: Boolean(input.privacy?.hideAccounts),
  };

  const fmtAmt = (val: number | undefined) => {
    if (privacy.hideAmounts || val === undefined) return '[Hidden]';
    return `${val.toFixed(2)} ${currency}`;
  };

  const scrubMerchants = (label: string, idx: number) =>
    privacy.hideMerchants || privacy.hideNames ? `Merchant #${idx + 1}` : label;

  const scrubCategories = (label: string, idx: number) =>
    privacy.hideNames ? `Category #${idx + 1}` : label;

  const nwDelta = input.wrapped.netWorth?.change ?? input.bridge?.closingNetWorth;
  const anyRedacted = privacy.hideAmounts || privacy.hideNames || privacy.hideMerchants || privacy.hideAccounts;

  return {
    year: input.wrapped.year,
    publicShareEnabled: false,
    chaptersIncluded,
    privacy,
    headlineSummary: anyRedacted
      ? `${input.wrapped.year} Financial Yearbook (Private redacted export)`
      : `${input.wrapped.year} Financial Yearbook: saved ${fmtAmt(input.wrapped.saved)} across ${input.wrapped.transactionCount} transactions.`,
    stats: {
      income: fmtAmt(input.wrapped.income),
      expense: fmtAmt(input.wrapped.expense),
      saved: fmtAmt(input.wrapped.saved),
      netWorthChange: fmtAmt(nwDelta),
    },
    topCategories: input.wrapped.topCategories.map((c, idx) => ({
      label: scrubCategories(c.label, idx),
      total: fmtAmt(c.total),
    })),
    topMerchants: input.wrapped.topMerchants.map((m, idx) => ({
      label: scrubMerchants(m.label, idx),
      total: fmtAmt(m.total),
    })),
    bridge: input.bridge
      ? {
          openingNetWorth: fmtAmt(input.bridge.openingNetWorth),
          netOperatingSavings: fmtAmt(input.bridge.netOperatingSavings),
          investmentValuationChange: fmtAmt(input.bridge.investmentValuationChange),
          closingNetWorth: fmtAmt(input.bridge.closingNetWorth),
          transferNeutralNote: 'Principal repayments and investment buys are treated as balance-sheet transfers (0 net worth change).',
        }
      : undefined,
    metadata: {
      redacted: anyRedacted,
      generatedAtIso: input.generatedAtIso,
    },
  };
}
