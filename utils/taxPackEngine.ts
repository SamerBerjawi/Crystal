import type {
  BillPayment,
  Currency,
  InvestmentInstrument,
  InvestmentTransaction,
  Transaction,
  Warrant,
} from '../types';
import { getMainCurrency, round2, safeAdd, safeSubtract } from '../utils';
import { replayInvestmentPositions, type CostBasisMethod } from './investmentEngine';
import { summarizeInvestmentIncome, type InvestmentIncomeSummary } from './investmentIncome';
import { buildTaxSummary, type TaxSale, type TaxSummary } from './taxPack';
import { TAX_COUNTRIES, type TaxCountry } from './taxCountries';

export interface TaxJurisdictionPolicy {
  countryCode: string;
  countryName: string;
  taxYear: number;
  methodologyVersion: string;
  authorityName: string;
  officialSourceUrls: string[];
  isVerifiedRuleSet: boolean;
  requiresProfessionalReview: true;
  assumptions: string[];
  legalDisclaimer: string;
}

export interface TaxResidenceResolution {
  effectiveCountryCode: string;
  residenceConfirmedByUser: boolean;
  isSuggestedOnly: boolean;
  note: string;
}

export interface TaxWarrantGrantStatus {
  warrantId: string;
  name: string;
  isin: string;
  grantDate: string;
  quantity: number;
  grantPrice: number;
  grantCurrency?: Currency;
  currencyUnverified: boolean;
  settledTaxTotal: number;
  remainingTaxTotal: number;
}

export interface EnhancedTaxPack {
  year: number;
  countryCode: string;
  residence: TaxResidenceResolution;
  policy: TaxJurisdictionPolicy;
  reportingCurrency: Currency;
  costBasisMethod: CostBasisMethod;
  summary: TaxSummary;
  typedInvestmentIncome: InvestmentIncomeSummary;
  incompleteSales: TaxSale[];
  incompleteBasisCount: number;
  warrantGrants: TaxWarrantGrantStatus[];
  unresolvedAssumptions: string[];
}

export interface TaxEstimateRecord {
  id: string;
  taxYear: number;
  countryCode: string;
  estimatedTaxAmount: number;
  currency: Currency;
  basisNote: string;
  /** Informational estimate only; NEVER auto-injected into Planning forecast (AT-096). */
  projectsIntoForecast: false;
}

export interface TaxDocumentManifestEntry {
  id: string;
  originalName: string;
  safeFilename: string;
  taxYear: number;
  category: string;
}

export interface AccountantExportPack {
  version: string;
  generatedAtIso: string;
  taxYear: number;
  countryCode: string;
  residenceConfirmedByUser: boolean;
  methodologyVersion: string;
  costBasisMethod: CostBasisMethod;
  reportingCurrency: Currency;
  summary: TaxSummary;
  typedInvestmentIncome: InvestmentIncomeSummary;
  incompleteSales: TaxSale[];
  warrantGrants: TaxWarrantGrantStatus[];
  unresolvedAssumptions: string[];
  documents: TaxDocumentManifestEntry[];
  csvSummary: string;
  disclaimer: string;
}

const OFFICIAL_AUTHORITIES: Record<string, { urls: string[]; note: string }> = {
  BE: {
    urls: ['https://finances.belgium.be/en/private-individuals'],
    note: 'Belgium capital-gains, Reynders/TOB/stock-option rules depend on asset type and holding context; treated as evidence-only requiring professional verification.',
  },
  NL: {
    urls: ['https://www.belastingdienst.nl/'],
    note: 'Netherlands Box 3 and Box 1 treatments depend on statutory valuation dates and annual thresholds; evidence-only.',
  },
  FR: {
    urls: ['https://www.impots.gouv.fr/'],
    note: 'France PFU vs progressive barème election and PEA exemptions depend on personal filing choices.',
  },
  DE: {
    urls: ['https://www.elster.de/'],
    note: 'Germany Abgeltungsteuer and Sparerpauschbetrag depend on institutional tax certificates.',
  },
  GB: {
    urls: ['https://www.gov.uk/government/organisations/hm-revenue-customs'],
    note: 'UK CGT annual exempt amount, Section 104 pooling, and bed-and-breakfasting require verified HMRC computation.',
  },
  US: {
    urls: ['https://www.irs.gov/'],
    note: 'US short-term vs long-term capital gains and wash-sale adjustments depend on IRS rules.',
  },
};

/**
 * Resolves effective tax residence while ensuring `defaultCity` / geo heuristics NEVER overwrite
 * an explicit user-confirmed or saved tax residence (AT-094).
 */
export function resolveTaxResidence(input: {
  userConfirmedCountryCode?: string;
  savedTaxCountryCode?: string;
  defaultCity?: string;
}): TaxResidenceResolution {
  if (input.userConfirmedCountryCode?.trim()) {
    return {
      effectiveCountryCode: input.userConfirmedCountryCode.trim().toUpperCase(),
      residenceConfirmedByUser: true,
      isSuggestedOnly: false,
      note: 'User-confirmed tax residence.',
    };
  }
  if (input.savedTaxCountryCode?.trim()) {
    return {
      effectiveCountryCode: input.savedTaxCountryCode.trim().toUpperCase(),
      residenceConfirmedByUser: false,
      isSuggestedOnly: false,
      note: 'Saved Tax Pack country preference (please confirm residence for filing year).',
    };
  }
  return {
    effectiveCountryCode: 'XX',
    residenceConfirmedByUser: false,
    isSuggestedOnly: true,
    note: input.defaultCity
      ? `City "${input.defaultCity}" does not determine tax residence; select and confirm country explicitly.`
      : 'Tax residence not yet confirmed.',
  };
}

/**
 * Evidence-first jurisdiction policy (AT-093): never hardcodes unverified statutory tax rules.
 */
export function getJurisdictionPolicy(countryCode: string, taxYear: number): TaxJurisdictionPolicy {
  const code = countryCode.trim().toUpperCase();
  const country = TAX_COUNTRIES.find(c => c.code === code) ?? TAX_COUNTRIES.find(c => c.code === 'XX')!;
  const info = OFFICIAL_AUTHORITIES[code];
  const assumptions = [
    info?.note ?? 'General evidence pack: verify local statutory exemptions, deductions, and filing thresholds.',
    'Incomplete cost-basis disposals are flagged separately and never coerced to zero acquisition cost.',
    'Approved warranty/tax installments in Planning are not duplicated into extra obligations.',
  ];
  return {
    countryCode: code,
    countryName: country.name,
    taxYear,
    methodologyVersion: '2026.1-evidence',
    authorityName: country.authority,
    officialSourceUrls: info?.urls ?? [],
    isVerifiedRuleSet: false,
    requiresProfessionalReview: true,
    assumptions,
    legalDisclaimer: 'Documentation & evidence summary only — not legal tax advice or a certified return.',
  };
}

export function buildEnhancedTaxPack(input: {
  year: number;
  countryCode: string;
  userConfirmedCountryCode?: string;
  defaultCity?: string;
  transactions: Transaction[];
  investmentTransactions: InvestmentTransaction[];
  warrants?: Warrant[];
  instruments?: InvestmentInstrument[];
  costBasisMethod?: CostBasisMethod;
  customDeductibleCategories?: string[];
  excludedDeductibleCategories?: string[];
  deductibleTagIds?: string[];
  toMain: (amount: number, currency: Currency) => number;
  reportingCurrency?: Currency;
}): EnhancedTaxPack {
  const residence = resolveTaxResidence({
    userConfirmedCountryCode: input.userConfirmedCountryCode,
    savedTaxCountryCode: input.countryCode,
    defaultCity: input.defaultCity,
  });
  const country: TaxCountry =
    TAX_COUNTRIES.find(c => c.code === residence.effectiveCountryCode) ??
    TAX_COUNTRIES.find(c => c.code === 'XX')!;
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const costBasisMethod = input.costBasisMethod ?? 'average';

  const summary = buildTaxSummary({
    year: input.year,
    country,
    transactions: input.transactions,
    investmentTransactions: input.investmentTransactions,
    warrants: input.warrants,
    costBasisMethod,
    customDeductibleCategories: input.customDeductibleCategories,
    excludedDeductibleCategories: input.excludedDeductibleCategories,
    deductibleTagIds: input.deductibleTagIds,
    toMain: input.toMain,
  });

  // Ensure canonical incomplete-basis disposals check from lot replay
  const replay = replayInvestmentPositions({
    trades: input.investmentTransactions,
    warrants: input.warrants ?? [],
    today: summary.end,
    method: costBasisMethod,
    reportingCurrency,
    toEur: input.toMain,
    positionGrouping: 'symbol',
  });
  const incompleteSales = summary.sales.filter(s => s.basisComplete === false);
  const unresolvedAssumptions: string[] = [];
  if (!residence.residenceConfirmedByUser) {
    unresolvedAssumptions.push('Tax residence has not been explicitly confirmed by the user for this filing year.');
  }
  if (incompleteSales.length > 0 || replay.unresolvedEvents.length > 0) {
    unresolvedAssumptions.push(
      `${incompleteSales.length} disposal(s) have incomplete acquisition basis and must not be filed assuming zero cost.`
    );
  }

  // Typed investment income without double-counting linked Ledger transactions
  const yearInvIncome = summarizeInvestmentIncome({
    transactions: input.investmentTransactions,
    instruments: input.instruments,
    reportingCurrency,
    startDate: summary.start,
    endDate: summary.end,
    asOfDate: summary.end,
  });

  // AT-095: preserve unknown warrant currency distinctly without inventing EUR/USD
  const warrantGrants: TaxWarrantGrantStatus[] = (input.warrants ?? [])
    .filter(w => w.grantDate.slice(0, 4) === String(input.year))
    .map(w => {
      const currencyUnverified = !w.grantCurrency;
      if (currencyUnverified) {
        unresolvedAssumptions.push(`Grant "${w.name || w.isin}" is missing a verified grant currency.`);
      }
      let settled = 0;
      let remaining = 0;
      for (const tp of w.taxPayments ?? []) {
        const amt = Math.abs(tp.amount);
        if (tp.status === 'paid' || tp.status === 'withheld') settled = round2(safeAdd(settled, amt));
        else if (tp.status === 'partial') {
          const p = Math.min(amt, Math.max(0, tp.paidAmount ?? 0));
          settled = round2(safeAdd(settled, p));
          remaining = round2(safeAdd(remaining, safeSubtract(amt, p)));
        } else if (tp.status === 'pending') {
          remaining = round2(safeAdd(remaining, amt));
        }
      }
      return {
        warrantId: w.id,
        name: w.name,
        isin: w.isin,
        grantDate: w.grantDate,
        quantity: w.quantity,
        grantPrice: w.grantPrice,
        grantCurrency: w.grantCurrency,
        currencyUnverified,
        settledTaxTotal: settled,
        remainingTaxTotal: remaining,
      };
    });

  return {
    year: input.year,
    countryCode: residence.effectiveCountryCode,
    residence,
    policy: getJurisdictionPolicy(residence.effectiveCountryCode, input.year),
    reportingCurrency,
    costBasisMethod,
    summary,
    typedInvestmentIncome: yearInvIncome,
    incompleteSales,
    incompleteBasisCount: incompleteSales.length,
    warrantGrants,
    unresolvedAssumptions,
  };
}

export function createTaxEstimate(input: Omit<TaxEstimateRecord, 'projectsIntoForecast'>): TaxEstimateRecord {
  return {
    ...input,
    projectsIntoForecast: false,
  };
}

/**
 * Approves a Tax Pack obligation for Planning ONLY on explicit confirmation, and prevents duplicate
 * obligations when a matching warrant tax installment already covers the liability (AT-097).
 */
export function approveTaxCommitment(
  input: {
    id: string;
    description: string;
    amount: number;
    currency: Currency;
    dueDate: string;
    accountId: string;
    relatedWarrantId?: string;
    relatedTermId?: string;
    userApproved: boolean;
  },
  existingBills: BillPayment[],
  existingWarrants: Warrant[]
): { bills: BillPayment[]; commitment?: BillPayment; created: boolean; skippedReason?: string } {
  if (!input.userApproved) {
    throw new Error('Tax estimates cannot enter Planning forecast without explicit user approval.');
  }

  if (input.relatedWarrantId) {
    const warrant = existingWarrants.find(w => w.id === input.relatedWarrantId);
    const hasCoveredTerm = warrant?.taxPayments?.some(tp =>
      input.relatedTermId ? tp.id === input.relatedTermId : true
    );
    if (hasCoveredTerm) {
      return {
        bills: existingBills,
        created: false,
        skippedReason: 'Covered by existing warrant tax installment; duplicate commitment prevented (AT-097).',
      };
    }
  }

  const commitId = `tax-commit:${input.id}`;
  const existing = existingBills.find(b => b.id === commitId);
  if (existing) {
    return { bills: existingBills, commitment: existing, created: false, skippedReason: 'Already scheduled.' };
  }

  const commitment: BillPayment = {
    id: commitId,
    description: input.description,
    amount: -round2(Math.abs(input.amount)),
    type: 'payment',
    currency: input.currency,
    dueDate: input.dueDate,
    status: 'unpaid',
    accountId: input.accountId,
    category: 'Taxes',
  };
  return {
    bills: [...existingBills, commitment],
    commitment,
    created: true,
  };
}

export function sanitizeTaxFilename(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const segments = cleaned.split(/[/\\]+/).filter(s => s && s !== '.' && s !== '..');
  const joined = segments.join('_').replace(/^\.+/, '').trim();
  return joined || 'tax-document';
}

function csvSafeCell(value: string | number): string {
  const raw = String(value ?? '');
  const safe = /^[\t\r\n]|^\s*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildAccountantExportPack(input: {
  pack: EnhancedTaxPack;
  documents?: { id: string; originalName: string; taxYear: number; category: string }[];
  generatedAtIso: string;
}): AccountantExportPack {
  const { pack } = input;
  const scopedDocs: TaxDocumentManifestEntry[] = (input.documents ?? [])
    .filter(d => d.taxYear === pack.year)
    .map(d => ({
      id: d.id,
      originalName: d.originalName,
      safeFilename: sanitizeTaxFilename(d.originalName),
      taxYear: d.taxYear,
      category: d.category,
    }));

  const csvLines = [
    ['Tax Year', 'Country', 'Residence Confirmed', 'Cost Basis Method', 'Currency', 'Section', 'Label', 'Date', 'Amount', 'Basis Status', 'Notes']
      .map(csvSafeCell)
      .join(','),
    ...pack.summary.sales.map(s =>
      [
        pack.year,
        pack.countryCode,
        pack.residence.residenceConfirmedByUser ? 'Yes' : 'Unconfirmed',
        pack.costBasisMethod,
        pack.reportingCurrency,
        'Asset Disposal',
        `${s.symbol} (${s.quantity})`,
        s.date,
        s.gain.toFixed(2),
        s.basisComplete === false ? 'INCOMPLETE_BASIS' : 'Complete',
        `Proceeds ${s.proceeds.toFixed(2)}, Cost ${s.costBasis.toFixed(2)}`,
      ]
        .map(csvSafeCell)
        .join(',')
    ),
    [
      pack.year,
      pack.countryCode,
      pack.residence.residenceConfirmedByUser ? 'Yes' : 'Unconfirmed',
      pack.costBasisMethod,
      pack.reportingCurrency,
      'Investment Income',
      'Net cash dividends',
      pack.summary.end,
      pack.typedInvestmentIncome.netCashDividendsReporting.toFixed(2),
      'Verified',
      `Gross ${pack.typedInvestmentIncome.grossDividendsReporting.toFixed(2)}, Withholding ${pack.typedInvestmentIncome.withholdingReporting.toFixed(2)}`,
    ]
      .map(csvSafeCell)
      .join(','),
  ];

  return {
    version: '3.0.0',
    generatedAtIso: input.generatedAtIso,
    taxYear: pack.year,
    countryCode: pack.countryCode,
    residenceConfirmedByUser: pack.residence.residenceConfirmedByUser,
    methodologyVersion: pack.policy.methodologyVersion,
    costBasisMethod: pack.costBasisMethod,
    reportingCurrency: pack.reportingCurrency,
    summary: pack.summary,
    typedInvestmentIncome: pack.typedInvestmentIncome,
    incompleteSales: pack.incompleteSales,
    warrantGrants: pack.warrantGrants,
    unresolvedAssumptions: pack.unresolvedAssumptions,
    documents: scopedDocs,
    csvSummary: csvLines.join('\n'),
    disclaimer: 'Evidence summary only — not a filed tax return',
  };
}
