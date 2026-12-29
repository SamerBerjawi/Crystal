

import React, { Dispatch, SetStateAction } from 'react';

// Financial data and page definitions
export type Page = 'Dashboard' | 'Accounts' | 'Transactions' | 'Budget' | 'Forecasting' | 'Goals' | 'Schedule & Bills' | 'Tasks' | 'Categories' | 'Tags' | 'Personal Info' | 'Data Management' | 'Preferences' | 'AccountDetail' | 'Investments' | 'HoldingDetail' | 'Subscriptions' | 'Debt Payoff' | 'Quotes & Invoices' | 'Merchants' | 'Rules' | 'Reports' | 'Wrapped' | 'Weekly Recap' | 'Trips' | 'Tax Pack' | 'Integrations' | 'EnableBankingCallback';

export interface AccountTypeItem {
  type: AccountType;
  icon: string;
  color: string;
}

export type AccountType = 'Checking' | 'Savings' | 'Credit Card' | 'Investment' | 'Loan' | 'Property' | 'Vehicle' | 'Other Assets' | 'Other Liabilities' | 'Lending';

/** An ISO 4217 code, or BTC. See utils/currencies.ts. */
export type Currency = string;

export type Theme = 'light' | 'dark' | 'system';

export type Duration = 'TODAY' | 'WTD' | 'MTD' | '30D' | '60D' | '90D' | '6M' | 'YTD' | '1Y' | 'ALL';
export type ForecastDuration = '3M' | '6M' | 'EOY' | '1Y';

export interface Category {
  id: string;
  name: string;
  color: string;
  icon?: string;
  classification: 'income' | 'expense';
  subCategories: Category[];
  parentId?: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  icon: string;
}

export type InvestmentSubType = 'Stock' | 'ETF' | 'Crypto' | 'Warrant' | 'Pension Fund' | 'Spare Change' | 'Other';
export type PropertyType = 'Apartment' | 'Detached House' | 'Semi-Detached House' | 'Terraced House' | 'Land' | 'Commercial' | 'Other';
export type OtherAssetSubType = 'Cash' | 'Precious Metals' | 'Collectibles' | 'Art' | 'Business Equity' | 'Private Loan' | 'Electronics' | 'Furniture' | 'Meal Voucher' | 'Other';
export type OtherLiabilitySubType = 'Tax' | 'Private Debt' | 'Legal Settlement' | 'Business Debt' | 'Other';

// Vehicle Specific Types
export type FuelType = 'Gasoline' | 'Diesel' | 'Electric' | 'Hybrid' | 'LPG';
/** Company: provided by an employer; not yours, so it counts as nothing (A90). */
export type VehicleOwnership = 'Owned' | 'Leased' | 'Company';

export interface AssetClosureDetails {
  closureType: 'Sold' | 'Returned' | 'Gifted' | 'Written Off' | 'Retired';
  date: string;
  value: number;
  incomeAccountId?: string; // Where the money goes if sold
  notes?: string;
  transactionId?: string; // Linked income transaction
  /** AT-605: selling costs you entered, for the result only; never booked. */
  fees?: number;
  /** AT-605: the asset's value just before it was closed, restored by undo. */
  valueBefore?: number;
}

export interface MealVoucherTopUpConfig {
  merchant?: string;
  voucherValue: number;
  vouchersPerMonth: number;
  category?: string;
  notes?: string;
}

export interface MileageLog {
  id: string;
  date: string;
  reading: number;
}

export interface QuoteObservation {
  date: string; // ISO Date YYYY-MM-DD
  price: number;
  source?: 'twelvedata' | 'web' | 'manual' | 'zero_terminal' | 'broker_statement' | 'last_trade' | 'cost_fallback';
  status?: 'verified' | 'delayed' | 'stale' | 'manual' | 'locked' | 'estimated_last_trade' | 'estimated_cost' | 'zero_valued' | 'unknown';
  locked?: boolean;
  adjusted?: boolean;
  timestamp?: string;
  currency?: Currency;
  unitScale?: number;
}

export interface PriceHistoryEntry {
  date: string; // ISO Date YYYY-MM-DD
  price: number;
  source?: QuoteObservation['source'];
  status?: QuoteObservation['status'];
  locked?: boolean;
  adjusted?: boolean;
  timestamp?: string;
  currency?: Currency;
}

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: number; // For Vehicle/Property, this is the CURRENT value.
  currency: Currency;
  icon?: string;
  last4?: string;
  financialInstitution?: string;
  website?: string; // Website / portal URL for institution/account
  symbol?: string; // Ticker symbol for investments/warrants

  // Banking specific
  accountNumber?: string; // IBAN or local account number
  routingNumber?: string; // BIC, SWIFT, Sort Code, or Routing Number
  apy?: number; // Annual Percentage Yield for savings
  /** AT-405: the rate from each date on, oldest first; `apy` is the latest. Recorded when you change the rate. */
  rateHistory?: { from: string; apy: number }[];
  /** D-AT-09: the day this property's tax/insurance/HOA/rent stopped being generated from its details (converted to
   * ordinary recurring items, or created after the change). Set: nothing is generated from its details. */
  propertySeriesConvertedOn?: string;
  openingDate?: string; // Date account was opened
  /** A fixed term (a bill, bond or term deposit) ends on this date, and the money is paid out or rolled into a new term. */
  maturityDate?: string;
  /** AT-405: days of notice the bank needs before you can take money out of this savings account. */
  noticeDays?: number;
  rollsOver?: boolean;
  balanceLastSyncedAt?: string;
  balanceSource?: 'enable_banking' | 'manual';
  /**
   * Who sets the balance of a bank-linked account (D-AT-10). Unset or `bank`: a balance sync replaces it (the long-standing
   * behaviour). `manual`: your balance is kept and the bank's figure is only recorded in `bankObservation`.
   */
  balancePolicy?: 'bank' | 'manual';
  /** The last balance the bank reported. Neutral information: it is never compared with the effective balance or used to correct it. */
  bankObservation?: { amount: number; currency: Currency; type?: string; observedAt: string };

  // Card specific
  expirationDate?: string; // MM/YY
  cardNetwork?: string; // Visa, Mastercard, etc.
  cardholderName?: string;
  /** How the card is drawn: a colour id, its shade, and a pattern id (see utils/cardStyle). */
  cardColor?: string;
  cardShade?: 'light' | 'dark';
  cardPattern?: string;

  // Investment specific
  subType?: InvestmentSubType;
  expectedRetirementYear?: number; // For Pension Funds
  annualContributionLimit?: number; // Optional annual tax-advantaged contribution cap
  inflationRate?: number; // Optional assumed annual inflation % for real-value pension projection
  monthlyTarget?: number; // Optional monthly target for Spare Change round-ups
  autoSweepThreshold?: number; // Suggest sweeping Spare Change once balance reaches this amount
  autoSweepTargetAccountId?: string; // Destination savings/goal account for Spare Change sweeps
  /** Optional brokerage cash model: 'direct_settlement' (simplified) or 'cash_account' (explicit settlement cash). */
  brokerCashModel?: 'direct_settlement' | 'cash_account';
  /** Linked checking/cash account for direct settlement or funding. */
  brokerCashAccountId?: string;
  /** Optional dated opening quantity for untraded holdings without trade history (IR-102). */
  openingQuantity?: number;
  openingCostBasis?: number;
  openingBasisKnown?: boolean;

  // Other Assets/Liabilities specific
  otherSubType?: OtherAssetSubType | OtherLiabilitySubType;
  counterparty?: string; // Who owes you or who you owe
  assetCondition?: string; // Mint, Good, Fair
  location?: string; // Physical location of asset
  serialNumber?: string;
  warrantyEndDate?: string;
  depreciationYears?: number; // Custom straight-line life (defaults to 5 for Electronics/Furniture)
  /** Saved defaults for one-tap meal voucher top-ups (e.g. Pluxee, Edenred, Monizze). */
  mealVoucherConfig?: MealVoucherTopUpConfig;

  // Credit Card specific fields
  statementStartDate?: number; // Day of the month (1-31)
  paymentDate?: number; // Day of themonth (1-31)
  settlementAccountId?: string; // ID of a checking account
  creditLimit?: number;
  apr?: number; // Annual percentage rate (%) charged on a carried balance
  annualFee?: number; // Yearly card fee, in the account currency
  annualFeeDate?: string; // A date the fee is charged (YYYY-MM-DD); it recurs every year on this day. Falls back to the opening date.
  minimumPayment?: number; // Smallest payment that keeps the statement in good standing

  // Loan specific
  totalAmount?: number;
  principalAmount?: number;
  interestAmount?: number;
  duration?: number; // in months
  interestRate?: number; // percentage
  loanStartDate?: string;
  linkedAccountId?: string; // Used for Loans (Debit account) and Spare Change (Source account)
  downPayment?: number;
  monthlyPayment?: number;
  paymentDayOfMonth?: number;
  linkedAssetId?: string; // For Loans: link to Property or Vehicle

  // Vehicle specific
  make?: string;
  model?: string;
  year?: number;
  licensePlate?: string;
  registrationCountryCode?: string;
  vin?: string;
  fuelType?: FuelType;
  ownership?: VehicleOwnership;
  // If Owned
  purchaseDate?: string;
  // If Leased
  leaseProvider?: string;
  leaseStartDate?: string;
  leaseEndDate?: string;
  annualMileageAllowance?: number;
  leasePaymentAmount?: number;
  /** Leased vehicles: the contract's residual (buy-out) value. Only then does the car count in net worth (Q5). */
  residualValue?: number;
  leasePaymentDay?: number;
  leasePaymentAccountId?: string;
  // Mileage
  mileageLogs?: MileageLog[];
  nextInspectionDate?: string; // Annual inspection (APK / keuring / contrôle technique)
  nextServiceDate?: string;
  nextServiceMileage?: number;
  imageUrl?: string;
  priceHistory?: PriceHistoryEntry[];

  // Property specific
  address?: string;
  propertyType?: PropertyType;
  purchasePrice?: number; // Shared with Vehicle
  purchaseClosingCosts?: number; // Notary, registration, and buyer closing fees
  principalOwned?: number;
  /** Legacy. The loan's `linkedAssetId` is the only link now; this is migrated on load and only sent by the form. */
  linkedLoanId?: string;
  propertySize?: number; // sq meters
  yearBuilt?: number;
  floors?: number;
  bedrooms?: number;
  bathrooms?: number;
  hasBasement?: boolean;
  hasAttic?: boolean;
  indoorParkingSpaces?: number;
  outdoorParkingSpaces?: number;
  hasGarden?: boolean;
  gardenSize?: number;
  hasTerrace?: boolean;
  terraceSize?: number;

  // Property Recurring Costs
  propertyTaxAmount?: number;
  propertyTaxDate?: string; // Next due date

  insuranceProvider?: string;
  insurancePolicyNumber?: string;
  insuranceAmount?: number;
  insuranceFrequency?: RecurrenceFrequency;
  insurancePaymentDate?: string;

  hoaFeeAmount?: number;
  hoaFeeFrequency?: RecurrenceFrequency;

  isRental?: boolean;
  rentalIncomeAmount?: number;
  rentalIncomeFrequency?: RecurrenceFrequency;
  /** Rentals: the months (YYYY-MM) the property stood empty. Rent isn't expected then. */
  vacantMonths?: string[];

  // Other Assets/Liabilities
  notes?: string;

  isPrimary?: boolean;
  includeInAnalytics?: boolean;
  /** AT-402: separate inclusion; each unset value falls back to includeInAnalytics (utils/accountScope.ts). */
  inNetWorth?: boolean;
  inReports?: boolean;
  inForecast?: boolean;
  /** Your part of the account, 1-100 percent; unset means all of it. Scales net worth only. */
  ownershipShare?: number;
  sureId?: string;
  status?: 'open' | 'closed';
  closureDetails?: AssetClosureDetails;
  /** AT-406: the day the account was closed (status 'closed'); cleared on reopen. */
  closedOn?: string;
  /** AT-406: a closed account at zero tucked away in Archived; its history stays. Cleared on reopen. */
  archivedOn?: string;
}

export type RecurrenceFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
export type WeekendAdjustment = 'before' | 'after' | 'on';

export type EnableBankingConnectionStatus = 'disconnected' | 'pending' | 'ready' | 'requires_update';

export interface EnableBankingAccount {
  id: string;
  /** Persistent Enable Banking hash identifying the account across consent renewals. */
  identificationHash?: string;
  name: string;
  bankName: string;
  currency: Currency;
  balance: number;
  /** ISO 20022 balance type for `balance` (e.g. CLBD, ITBD, ITAV, XPCD). */
  balanceType?: string;
  /** Booked balance (CLBD/ITBD) when reported alongside available/expected balance. */
  bookedBalance?: number;
  /** Available/expected balance (ITAV/XPCD/FWAV) when reported alongside booked balance. */
  availableBalance?: number;
  /** Bank-reported timestamp/date (`last_change_date_time` or `reference_date`) for the balance. */
  balanceUpdatedAt?: string;
  accountNumber?: string;
  /** ISO 20022 account type reported by the bank: CACC (current), SVGS (savings), CARD, LOAN, ... */
  cashAccountType?: string;
  linkedAccountId?: string;
  syncStartDate?: string;
  /** Opt-in: also fetch pending (`PDNG`) authorizations for this account. Defaults to false. */
  syncPending?: boolean;
  lastSyncedAt?: string;
  /** The bank's ids of synced transactions you deleted; sync skips them (utils/deletedSync.ts). */
  deletedTransactionIds?: string[];
  /** What the last sync of this account did (AT-201/204): counts, or why it failed. Failed data never advances lastSyncedAt. */
  lastResult?: { at: string; added: number; updated: number; skippedDeleted: number; error?: string; balanceError?: string };
}

export interface EnableBankingConnection {
  id: string;
  applicationId: string;
  countryCode: string;
  /** Never populated from the server; the private key is held server-side only (AUD-13). */
  clientCertificate?: string;
  status: EnableBankingConnectionStatus;
  selectedBank?: string;
  selectedBankId?: string;
  bankLogoUrl?: string;
  psuType?: 'personal' | 'business';
  /** Name of the bank's sign-in method chosen when connecting (from /aspsps `auth_methods`); reused on reconnect. */
  authMethod?: string;
  maximumConsentValidity?: number;
  /** The bank's `required_psu_headers` from /aspsps; the server sends all of them or none (see server/src/ebErrors.ts). */
  requiredPsuHeaders?: string[];
  sessionId?: string;
  sessionExpiresAt?: string;
  authorizationId?: string;
  accounts: EnableBankingAccount[];
  lastSyncedAt?: string;
  /** Last time `/sessions/{id}` was fetched, used to avoid redundant upstream calls on every sync. */
  lastSessionFetchAt?: string;
  lastError?: string;
}

export interface EnableBankingSyncOptions {
  transactionMode?: 'full' | 'incremental' | 'none';
  updateBalance?: boolean;
  syncStartDate?: string;
  targetAccountIds?: string[];
  /** Override per-account `syncPending` for this run. */
  includePending?: boolean;
  /** Suppress the per-connection success toast (used by "sync all", which reports once). */
  silent?: boolean;
}

export type EnableBankingLinkPayload =
  | { linkedAccountId: string; syncStartDate: string; syncPending?: boolean }
  | { newAccount: Omit<Account, 'id'>; syncStartDate: string; syncPending?: boolean };

export type SpendingAllowanceMode = 'manual' | 'auto';
export type AllowanceCarryPolicy = 'none' | 'carry-unused';

export interface AllowanceAccountAllocation {
  accountId: string;
  amount: number;
}

export interface AllowanceSeasonalAmount {
  id: string;
  fromDate: string;
  toDate: string;
  amount: number;
  label?: string;
}

export interface SpendingAllowanceConfig {
  kind: 'allowance';
  mode: SpendingAllowanceMode;
  accountAllocations?: AllowanceAccountAllocation[];
  eligibleAccountIds?: string[];
  eligibleCategories?: string[];
  excludedTransactionIds?: string[];
  carryPolicy?: AllowanceCarryPolicy;
  /** Optional auto-reconciliation setting to also deduct same-currency pending authorizations. */
  includePendingInAuto?: boolean;
  seasonalAmounts?: AllowanceSeasonalAmount[];
  originBudgetCategory?: string;
}

export type ScheduledIncomeKind = 'salary' | 'bonus' | 'holiday-pay' | 'additional-salary' | 'benefit' | 'reimbursement' | 'rent' | 'refund' | 'dividend' | 'sale-proceeds' | 'credited-interest';
export interface ScheduledIncomeDetails {
  kind?: ScheduledIncomeKind;
  conditional?: boolean;
}

export interface SubscriptionPriceRevision {
  id: string;
  effectiveDate: string;
  amount: number;
  status: 'confirmed' | 'estimated';
  note?: string;
}

export interface SubscriptionLifecycleDetails {
  cancellationDeadline?: string;
  accessEndsOn?: string;
  noticeDays?: number;
  billingTerm?: 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'custom';
  prepaidNonRefundable?: boolean;
  priceHistory?: SubscriptionPriceRevision[];
}

export interface RecurringTransaction {
  /** Evidence for an existing occurrence when its explicitly linked booked receipt disappears. */
  deletedReceiptIds?: Record<string, string>;
  /** Original native amounts of explicitly linked receipts that were reduced, by date and ledger ID. */
  reducedReceiptAmounts?: Record<string, Record<string, number>>;
  /** Keep this scheduled payment out of automatic date suggestions. */
  fixedPaymentDate?: boolean;
  incomeDetails?: ScheduledIncomeDetails;
  /** Optional subscription lifecycle metadata & effective-dated price revisions (P4-07, A61, A62). */
  subscriptionDetails?: SubscriptionLifecycleDetails;
  /** Optional explicit spending allowance semantics (P3-03 / P3-04). */
  spendingAllowance?: SpendingAllowanceConfig;
  id: string;
  accountId: string; // from account for transfers
  toAccountId?: string; // to account for transfers
  description: string;
  merchant?: string; // Explicit merchant name
  amount: number; // Always positive
  category?: string;
  type: 'income' | 'expense' | 'transfer';
  currency: Currency;
  frequency: RecurrenceFrequency;
  frequencyInterval?: number;
  startDate: string;
  endDate?: string;
  nextDueDate: string;
  dueDateOfMonth?: number; // Day of month (1-31) for monthly/yearly recurrences
  weekendAdjustment: WeekendAdjustment;
  nonBusinessDates?: string[]; // Additional user-configured closure dates for expected payments.
  isSynthetic?: boolean;
  /** The day you paused it. A paused item leaves totals and forecasts until you resume it (D-093). */
  pausedAt?: string;
  isSkipped?: boolean;
  /** Pays itself (a direct debit or card on file). Shown as a badge; no payment to make by hand. */
  autopay?: boolean;
  /** Where to pay or manage it online. */
  paymentUrl?: string;
  /** Days ahead to remind you (default 3). */
  notifyDaysBefore?: number;
  /** Days after the due date before it counts as overdue (default 0). */
  overdueGraceDays?: number;
  /** When a free trial ends and the first charge lands; you get a reminder. */
  trialEndsOn?: string;
  /** For synthetic loan/lending installments: principal and interest breakdown in `currency`. */
  principalAmount?: number;
  interestAmount?: number;
  loanInstallmentNumber?: number;
  /** For synthetic credit card payments: stable statement period ID (`cardId:start:end`). */
  statementId?: string;
}

export interface RecurringTransactionOverride {
  recurringTransactionId: string;
  originalDate: string; // The original date of the occurrence, YYYY-MM-DD
  date?: string; // New date if overridden
  amount?: number; // New amount if overridden (signed)
  description?: string; // New description if overridden
  isSkipped?: boolean;
  /**
   * Planning 3.0 occurrence override (ADR-001 §2). The key `recurringTransactionId|originalDate` also addresses
   * derived loan/card/property installments and bills (incl. warrant tax). All fields are forecast-only: they never
   * change a contract, a bill record or the Ledger.
   */
  /** Expected paying account for this occurrence only. */
  accountId?: string;
  /** Left out of the forecast and never regenerated as open (distinct from a user skip). */
  suppressed?: boolean;
  /** Marked resolved by hand, without a ledger transaction. No cash movement is created. */
  manualResolution?: boolean;
  /** Manually closed spending-allowance period without carry-forward debt (P3-03/P3-04). */
  closedPeriod?: boolean;
  reason?: string;
  /** Increases on every write; a stale write or undo with an older revision is a conflict. */
  revision?: number;
  updatedAt?: string;
  /** The source values when the override was first written, to show originals and detect source changes. */
  source?: { amount: number; date: string; accountId?: string };
}

export type LoanPaymentOverrides = Record<string, Record<number, Partial<ScheduledPayment>>>;

export interface Transaction {
  id: string;
  accountId: string;
  date: string;
  description: string;
  merchant?: string;
  amount: number;
  category: string;
  type: 'income' | 'expense';
  currency: Currency;
  transferId?: string;
  recurringSourceId?: string;
  /** The occurrence of `recurringSourceId` this transaction paid (its original date). */
  recurringOccurrenceDate?: string;
  importId?: string;
  sureId?: string;
  principalAmount?: number;
  interestAmount?: number;
  /** Optional explicit installment number on the loan's amortization schedule (1-based). */
  loanInstallmentNumber?: number;
  tagIds?: string[];
  notes?: string;
  /** A property or vehicle this money was for: rent received, repairs, fuel, insurance. Feeds the asset's page. */
  assetId?: string;
  // Location & Physical Address data
  address?: string; // Full formatted address string
  placeName?: string; // Business / POI / Building name
  street?: string; // Street name + house number
  city?: string;
  postalCode?: string; // Postal code / ZIP
  state?: string; // State / Region / Province
  country?: string;
  latitude?: number;
  longitude?: number;
  locationLabel?: string; // Branch name or nickname (e.g. "Zaventem Branch")
  // Investment helpers
  isMarketAdjustment?: boolean;
  isBalanceAdjustment?: boolean;
  // Hierarchy helpers for Split & Combine transactions
  parentTransactionId?: string;
  isSplitParent?: boolean;
  isCombinedParent?: boolean;
  /** Linked invoice ID if this transaction pays or settles an invoice. */
  linkedInvoiceId?: string;
  /** A one-off you do not want counted against budgets (a laptop, a deposit). Everything else still counts it. */
  excludeFromBudget?: boolean;
  /** Newly synced from a bank connection and awaiting quick review. */
  needsReview?: boolean;
  /** True when a bank-synced transaction is still pending/authorized rather than booked. */
  isPending?: boolean;
  /** True when this transaction has been explicitly reversed/returned. */
  isReversed?: boolean;
  /** You confirmed this row reverses (refunds) that transaction (AT-305). */
  reversesTransactionId?: string;
  /** Your edits, oldest first, at most 20 (utils/transactionHistory.ts, AT-302). */
  revisions?: import('./utils/transactionHistory').TransactionRevision[];
  /** ISO timestamp when this transaction arrived from a bank sync. */
  syncedAt?: string;
  /** Fields you edited on a bank-synced transaction. Sync leaves them alone (utils/lockedFields.ts). */
  lockedFields?: ('merchant' | 'description' | 'category' | 'amount' | 'date')[];
  /** A row from a file import that you changed afterwards; undoing the import keeps it (AT-207). */
  editedAfterImport?: boolean;
  /** Synced booked row that may be the settled version of this pending row (AT-203). A suggestion, never merged by itself. */
  settlesPendingId?: string;
  /** Synced rows: the bank's own values, kept as evidence apart from the values you edit (AT-105). */
  bankSource?: { merchant: string; description: string; amount: number; date: string };
  /** TXN-13 / A70: 'inferred' when the location was filled in from a merchant branch, not recorded at purchase. */
  locationSource?: 'inferred';
  /** Original foreign-currency amount reported by the bank (e.g. Revolut FX card payments). */
  originalAmount?: number;
  /** Original foreign currency code reported by the bank. */
  originalCurrency?: Currency;
  /** Exchange rate reported by the bank for foreign-currency transactions. */
  exchangeRate?: number;
  /** Verified structured payment reference (e.g. Belgian OGM/VCS `+++XXX/XXXX/XXXXX+++` or ISO 11649 RF reference). */
  structuredReference?: string;
}

export interface DisplayTransaction extends Transaction {
  accountName?: string;
  isTransfer?: boolean;
  fromAccountName?: string;
  toAccountName?: string;
  fromAccountId?: string;
  toAccountId?: string;
  transferKind?: 'credit_card_settlement' | 'mortgage_payment' | 'loan_payment' | 'spare_change';
  transferLabel?: string;
  originalId?: string; // To keep track of the real ID for editing transfers
  spareChangeAmount?: number;
  transferExpenseAmount?: number;
  transferExpenseCurrency?: Currency;
  transferIncomeAmount?: number;
  transferIncomeCurrency?: Currency;
  isSubTransaction?: boolean;
  subItemCount?: number;
  isExpanded?: boolean;
}

export type InvestmentEventType =
  | 'buy'
  | 'sell'
  | 'deposit'
  | 'withdrawal'
  | 'dividend'
  | 'interest'
  | 'reinvestment'
  | 'fee'
  | 'withholding'
  | 'grant'
  | 'vest'
  | 'split'
  | 'reverse_split'
  | 'spinoff'
  | 'merger'
  | 'transfer_in'
  | 'transfer_out'
  | 'redemption'
  | 'exercise'
  | 'expiry'
  | 'valuation'
  | 'opening_position'
  | 'correction';

export type InvestmentEventStatus = 'booked' | 'pending' | 'future' | 'reversed' | 'unresolved';

export interface InvestmentLotAllocation {
  lotId: string;
  quantity: number;
  unitCostReporting?: number;
}

export interface InvestmentTransaction {
  id: string;
  symbol: string;
  name: string;
  quantity: number;
  price: number; // Price per unit
  date: string;
  type: 'buy' | 'sell';
  /** Additive event classification for Investments 3.0 (buy/sell preserved for compatibility). */
  eventType?: InvestmentEventType;
  /** Account/broker holding this position. */
  accountId?: string;
  /** Canonical instrument ID and exchange-qualified listing ID. */
  instrumentId?: string;
  listingId?: string;
  positionId?: string;
  /** Explicit trade, settlement, and effective dates. */
  tradeDate?: string;
  settlementDate?: string;
  effectiveDate?: string;
  /** The currency of `price`. Older trades have none and count as EUR (D-026). */
  currency?: Currency;
  fee?: number;
  feeCurrency?: Currency;
  withholding?: number;
  withholdingCurrency?: Currency;
  grossAmount?: number;
  netAmount?: number;
  /** Explicit settled cash leg in settlement currency. */
  settlementAmount?: number;
  settlementCurrency?: Currency;
  fxRate?: number;
  fxSource?: string;
  linkedTransactionId?: string;
  linkedTransferId?: string;
  targetAccountId?: string;
  splitRatio?: number;
  /** Explicit basis override/known flag (e.g. for opening_position or transfer_in). */
  basisKnown?: boolean;
  /** Personal out-of-pocket cash cost per unit (distinct from grant FMV). */
  personalCashCost?: number;
  /** Taxable acquisition basis per unit when distinct from economic cost. */
  taxableBasis?: number;
  lotAllocations?: InvestmentLotAllocation[];
  status?: InvestmentEventStatus;
  lockedFields?: string[];
  sourceEvidence?: Record<string, unknown>;
  notes?: string;
}

export interface InvestmentInstrument {
  id: string;
  name: string;
  isin?: string;
  assetClass: 'equity' | 'etf' | 'crypto' | 'warrant' | 'pension' | 'spare_change' | 'bond' | 'other';
  subType?: InvestmentSubType;
  primaryListingId?: string;
  economicCurrency?: Currency;
  aliases: string[];
  sectorExposure?: Record<string, number>;
  geographyExposure?: Record<string, number>;
  fundDisclosures?: { asOfDate: string; underlyingHoldings?: Record<string, number>; accumulating?: boolean };
  isListed?: boolean;
}

export interface InvestmentListing {
  id: string;
  instrumentId: string;
  ticker: string;
  exchangeMic?: string;
  exchangeName?: string;
  quoteCurrency: Currency;
  unitScale?: number;
  providerMappings?: {
    twelveDataSymbol?: string;
    twelveDataExchange?: string;
    smartPriceUrl?: string;
  };
}

export interface InvestmentPosition {
  id: string;
  accountId: string;
  instrumentId: string;
  listingId?: string;
  openingDate?: string;
  openingQuantity?: number;
  openingCostBasis?: number;
  openingBasisCurrency?: Currency;
  basisKnown?: boolean;
  status: 'open' | 'closed';
}

export interface InstrumentCollision {
  id: string;
  symbol: string;
  reason: 'multiple_accounts' | 'multiple_currencies' | 'multiple_exchanges' | 'ambiguous_legacy';
  accountIds: string[];
  currencies: Currency[];
  exchanges: string[];
  resolvedInstrumentId?: string;
  resolvedAt?: string;
}

export interface InvestmentLibrary {
  instruments: InvestmentInstrument[];
  listings: InvestmentListing[];
  positions: InvestmentPosition[];
  unresolvedCollisions: InstrumentCollision[];
  migrationVersion?: number;
}

export interface HistoricalFxRateEntry {
  date: string; // YYYY-MM-DD
  currency: Currency;
  rateToEur: number;
  source: 'ecb' | 'twelvedata' | 'manual' | 'settlement';
  recordedAt: string;
  locked?: boolean;
  note?: string;
}

export interface HistoricalFxStore {
  /** Keyed by `${YYYY-MM-DD}:${CURRENCY}` -> entry. */
  rates: Record<string, HistoricalFxRateEntry>;
  /** Manual historical overrides keyed by `${YYYY-MM-DD}:${CURRENCY}` that survive provider refresh. */
  manualOverrides: Record<string, HistoricalFxRateEntry>;
  lastSyncedFrom?: string;
  lastSyncedTo?: string;
}

export interface HoldingSummary {
  symbol: string;
  name: string;
  quantity: number;
  remainingQuantity?: number;
  totalCost: number;
  currentValue: number;
  /** In the holding's own currency. `currentValue` and `totalCost` are in EUR. */
  currentPrice: number;
  currency?: Currency;
  /** True when no live or manual price exists, so currentValue falls back to the last trade price or cost basis. */
  priceUnavailable?: boolean;
  /** Quote status & provenance (IR-104/IR-206). */
  priceStatus?: QuoteObservation['status'];
  priceSource?: QuoteObservation['source'];
  priceDate?: string;
  priceLocked?: boolean;
  /** Whether all open lots have known acquisition basis (IR-102). */
  basisComplete?: boolean;
  /** Canonical identity & optional account scope (IR-101/IR-102). */
  instrumentId?: string;
  listingId?: string;
  accountId?: string;
  accountIds?: string[];
  type: 'Standard' | 'Warrant';
  subType?: InvestmentSubType;
  warrantId?: string;
  color?: string;
}

export interface HoldingDistribution {
  name: string;
  value: number;
  color: string;
  [key: string]: any;
}

export interface HoldingsOverview {
  holdings: HoldingSummary[];
  totalValue: number;
  totalCostBasis: number;
  /** Cost basis of holdings without a price; excluded from gain/loss percentages. */
  unpricedCostBasis?: number;
  unpricedValue?: number;
  investedCapital: number;
  grantedCapital: number;
  /** Personal cash invested vs grant FMV (IR-102/IR-305). */
  personalCashInvested?: number;
  distributionData: HoldingDistribution[];
  typeBreakdown: HoldingDistribution[];
}

export interface CategorySpending {
  name: string;
  value: number;
  color: string;
  icon?: string;
}

export interface User {
  firstName: string;
  lastName: string;
  email: string;
  profilePictureUrl: string;
  role: 'Administrator' | 'Member';
  phone?: string;
  address?: string;
  defaultCity?: string;
  is2FAEnabled: boolean;
  status: 'Active' | 'Inactive';
  lastLogin: string;
}


export interface Widget {
  id: string;
  name: string;
  component: React.ComponentType<any>;
  defaultW: number;
  defaultH: number;
  // FIX: Add props property to the Widget interface to fix type errors in Dashboard.tsx and AccountDetail.tsx
  props: any;
  icon?: string;
  description?: string;
}

export interface WidgetConfig {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  pinned?: boolean;
  collapsed?: boolean;
}

export type WatchlistItemKind = 'account' | 'holding' | 'category' | 'goal' | 'metric';

export interface DashboardWatchlistItem {
  id: string;
  kind: WatchlistItemKind;
  refId: string;
}

export interface DashboardCustomTemplate {
  id: string;
  name: string;
  icon?: string;
  tabs: Record<string, WidgetConfig[]>;
  createdAt: string;
}

export type GoalType = 'one-time' | 'recurring';

export type GoalCategory = 'savings' | 'expense' | 'income';

export type GoalKind =
  | 'virtual-reserve'
  | 'transfer'
  | 'expense-milestone'
  | 'expected-income'
  | 'investment'
  | 'debt-reduction'
  | 'ongoing'
  | 'project';

export type GoalPriority = 'mandatory' | 'protected' | 'flexible';

export interface GoalFundingSource {
  accountId: string;
  /** Share of each contribution sourced from this account (0-100). */
  sharePct?: number;
  /** Optional explicit contribution cap/amount per period from this account. */
  amount?: number;
}

export interface GoalSourceLink {
  kind: 'bill' | 'invoice' | 'trip' | 'recurring';
  id: string;
  label?: string;
}

export interface GoalMilestone {
  id: string;
  name: string;
  kind: 'deposit' | 'installment' | 'final-payment' | 'income';
  amount: number;
  date: string;
  accountId?: string;
  currency?: Currency;
  priority?: GoalPriority;
  sourceLink?: GoalSourceLink;
  paid?: boolean;
  paidTransactionId?: string;
}

export type GoalProjectionStatus = 'on-track' | 'at-risk' | 'off-track';

export interface GoalProjection {
  projectedDate: string;
  status: GoalProjectionStatus;
}

export interface GoalContributionLink {
  transactionId: string;
  /** Part of the saved manual baseline explicitly attributed to this receipt. */
  manualOverlap: number;
}

export interface FinancialGoal {
  id: string;
  name: string;
  type: GoalType;
  goalCategory?: GoalCategory;
  transactionType: 'income' | 'expense';
  amount: number; // This is the TARGET amount
  currentAmount: number; // Manual progress baseline, before explicit booked contribution reconciliation.
  bookedContributions?: GoalContributionLink[];
  currency: Currency;
  parentId?: string;
  isBucket?: boolean;
  paymentAccountId?: string;
  /** Savings goals: the account the money goes into. Contributions are a transfer from `paymentAccountId`. */
  destinationAccountId?: string;
  // One-time
  date?: string;
  // Recurring
  frequency?: RecurrenceFrequency;
  startDate?: string;
  endDate?: string;
  monthlyContribution?: number;
  dueDateOfMonth?: number;
  completed?: boolean;
  disabled?: boolean;
  /** Explicit Goal 3.0 lifecycle classification (P4-01). Legacy records derive a display kind without altering semantics. */
  goalKind?: GoalKind;
  /** Priority used for reserve allocation and funding optimization (mandatory > protected > flexible). */
  priority?: GoalPriority;
  /** Explicitly earmarks funded savings as a virtual account reserve without moving bank cash (P4-01/P4-03). */
  isVirtualReserve?: boolean;
  /** Account whose cash balance holds this virtual reserve (defaults to destinationAccountId or paymentAccountId). */
  reserveAccountId?: string;
  /** Marks this reserve as part of the user's emergency cushion (for global cushion overlap checks). */
  isEmergencyCushion?: boolean;
  /** Multiple funding accounts for contributions/sinking funds (P4-03). */
  fundingSources?: GoalFundingSource[];
  /** Links to external planning obligations (bills, invoices, trips, recurring series) so milestones never double-count. */
  sourceLinks?: GoalSourceLink[];
  /** Booked expense ledger transaction IDs that consumed/settled a reserved expense goal (A52). */
  expenseTransactionIds?: string[];
  /** Explicit manual expense settled override when a reserved expense has been spent. */
  expenseSettledAmount?: number;
  /** Project milestones for phased or multi-date project goals (P4-04). */
  milestones?: GoalMilestone[];
  /** User notes on the goal. */
  notes?: string;
  // For UI display, calculated dynamically
  projection?: GoalProjection;
}

export interface ContributionPlanStep {
  goalName: string;
  date: string;
  amount: number;
  accountName: string;
  notes?: string;
}

export interface Budget {
  id: string;
  categoryName: string; // Parent category name; kept in step with `categoryId` on load and on rename
  categoryId?: string; // Parent expense category id (Q8): survives a rename
  amount: number;
  period: 'monthly'; // For now, only monthly
  currency: Currency;
  /** Optional month-specific target overrides keyed by month number '1'..'12' (P3-02). */
  seasonalAmounts?: Record<string, number>;
  /** Optional analytics tag distinguishing essential vs discretionary spending limits (P3-02). */
  classification?: 'essential' | 'discretionary';
  /** Optional per-budget rollover of unused/overspent delta from previous month (P3-02). */
  rollover?: boolean;
}

export interface BudgetSuggestion {
  categoryName: string;
  averageSpending: number;
  suggestedBudget: number;
}

export type HistoryType = 'import' | 'export' | 'restore';
export type HistoryStatus = 'Complete' | 'Failed' | 'In Progress';
export type ImportDataType = 'transactions' | 'accounts' | 'categories' | 'tags' | 'budgets' | 'schedule' | 'investments' | 'mint' | 'all' | 'snapshot';

export interface ImportExportHistoryItem {
  id: string;
  type: HistoryType;
  dataType: ImportDataType;
  fileName: string;
  date: string;
  status: HistoryStatus;
  itemCount: number;
  details?: string; // Summary of changes (e.g. "Restored 15 accounts, 200 transactions")
  importedData?: Record<string, any>[];
  errors?: Record<number, Record<string, string>>;
}

export type DefaultAccountOrder = 'manual' | 'name' | 'balance';

export interface MerchantLocation {
  id: string; // Unique identifier for the branch
  label?: string; // Branch nickname or label (e.g. "Zaventem", "Flagship Store", "Downtown")
  address: string; // Full formatted address string
  placeName?: string; // Business / POI / Building name (e.g. "IKEA")
  street?: string; // Street name + house number
  city?: string; // City / Municipality
  postalCode?: string; // Postal code / ZIP
  state?: string; // State / Region
  country?: string; // Country name
  latitude?: number; // Geocoded latitude
  longitude?: number; // Geocoded longitude
  isPrimary?: boolean; // Indicates the primary or default branch
}

export interface MerchantRule {
  category?: string;
  website?: string;
  logo?: string; // Custom logo override (e.g. 'amazon.com')
  notes?: string;
  isHidden?: boolean;
  isOnline?: boolean; // Online / Digital business (e.g. Amazon, Netflix, Spotify)
  defaultDescription?: string;
  address?: string; // Full formatted address string (primary/fallback)
  placeName?: string; // Business / POI / Building name (e.g. 'IKEA')
  street?: string; // Street name and house number (e.g. 'Weiveldlaan 19')
  city?: string; // City / Town
  postalCode?: string; // Postal code / ZIP
  state?: string; // State / Province
  country?: string; // Country name
  latitude?: number; // Geocoded latitude
  longitude?: number; // Geocoded longitude
  locations?: MerchantLocation[]; // Multiple addresses / branches
}

export interface RegexCategorizationRule {
  id: string;
  pattern: string;
  category: string;
  isActive: boolean;
  description?: string;
}

export type RuleFieldCondition = 'description' | 'merchant' | 'amount' | 'type' | 'category' | 'text';
export type RuleOperator = 'contains' | 'equals' | 'greater_than' | 'less_than' | 'starts_with' | 'ends_with' | 'matches' | 'is_merchant';
/** assetId's value is a Property or Vehicle account id (D-148). */
export type RuleFieldAction = 'merchant' | 'description' | 'category' | 'assetId';

export interface TransactionRuleCondition {
  field: RuleFieldCondition;
  operator: RuleOperator;
  value: string;
  /** TXN-05: amount conditions only. Set: matches only transactions in this currency. Unset (older rules): any currency. */
  currency?: string;
}

export interface TransactionRuleAction {
  field: RuleFieldAction;
  value: string;
}

export interface TransactionRule {
  id: string;
  name: string;
  isActive: boolean;
  conditions: TransactionRuleCondition[];
  actions: TransactionRuleAction[];
  priority?: number; // Order/priority of evaluation (higher numbers executed first)
  conditionLogic?: 'AND' | 'OR'; // Defaults to 'AND' for backward compatibility
  /** "Always file": one merchant's category and description. These run before other rules (D-105). */
  kind?: 'always';
}

export interface RuleExecutionLog {
  id: string;
  ruleId: string;
  ruleName: string;
  timestamp: string;
  txId: string;
  txDescription: string;
  txAmount: number;
  changeDetails: string;
  isReverted?: boolean;
  batchId?: string;
}

export interface RuleRunBackup {
  id?: string;
  batchId?: string;
  timestamp: string;
  ruleName?: string;
  transactions: {
    id: string;
    originalCategory: string;
    originalMerchant: string;
    originalDescription: string;
    /** Only on runs that could set a property or vehicle. Older runs never changed it. */
    originalAssetId?: string;
    /** What the run set, per field (AT-107). Undo only reverts a field that still holds this value. Older runs lack it. */
    applied?: Partial<Record<'category' | 'merchant' | 'description' | 'assetId', string>>;
  }[];
}

export type AppFontCategory = 'sans' | 'serif' | 'display';

export type AppFont =
  | 'manrope'
  | 'plus-jakarta'
  | 'plus-jakarta-sans'
  | 'inter'
  | 'open-sans'
  | 'montserrat'
  | 'ubuntu'
  | 'delius'
  | 'crimson-pro'
  | 'neuton'
  | 'dm-serif-display'
  | 'noto-serif'
  | 'crete-round';

export interface SmartPriceBinding {
  url: string;
  selector: string;
  sourceKind?: 'selector' | 'json' | 'jsonld';
  jsonPath?: string;
  altSelectors?: string[];
  detectedCurrency?: Currency;
  multiplier?: number;
  hasCookies?: boolean;
  /** @deprecated Legacy plaintext cookies; migrated to encrypted server-side vault. */
  cookies?: string;
  lastFetchedPrice?: number;
  lastFetchedAt?: string;
  lastError?: string;
}

export type InvestmentPriceSource = 'twelvedata' | 'web' | 'manual';

export interface InvestmentPriceConfig {
  source?: InvestmentPriceSource;
  ticker?: string;
  /** The listing to quote, for tickers traded in several places (D-026). */
  exchange?: string;
  /** The currency its prices are in. Without one, they count as EUR. */
  currency?: Currency;
  binding?: SmartPriceBinding;
  lastFetchedPrice?: number;
  lastFetchedAt?: string;
  /** Manual price lock preserved across batch provider refreshes (AT-015). */
  locked?: boolean;
  lockedAt?: string;
  lockedPrice?: number;
}

export interface TripSettings {
  homeCountry?: string;
  /** default: the app's own basemap. custom: tiles from `tileUrl`. off: no map tiles, and nothing is fetched. */
  map?: 'default' | 'custom' | 'off';
  tileUrl?: string;
  /** Custom display names keyed by trip id (e.g. `trip:2025-07-10`). */
  customNames?: Record<string, string>;
  /** Transactions manually pinned to a trip (such as pre-booked flights or hotels). */
  pinnedTransactionIds?: Record<string, string[]>;
  /** Auto-detected transactions excluded from trips by the user. */
  excludedTransactionIds?: string[];
}

export interface SpareChangeCustomItem {
  label: string;
  unitPrice: number;
  icon?: string;
}

export interface SpareChangeSettings {
  /** User-configured unit prices keyed by equivalent id (coffee, streaming, cinema, book, dinner, weekend). */
  customPrices?: Record<string, number>;
  /** Optional custom goal item (e.g., "Concert ticket", 75). */
  customItem?: SpareChangeCustomItem;
}

export interface AppPreferences {
  savedReportViews?: import('./utils/reportsModel').SavedReportView[];
  // Choices that follow you across devices (S-002).
  ignoredSubscriptions?: string[];
  ignoredBillMatches?: string[];
  ignoredTransferMatches?: string[];
  /** Reversal suggestions you said are unrelated: `${reversalId}:${originalId}`. */
  ignoredReversalMatches?: string[];
  /** Manual-vs-bank duplicates you said are different (AT-306). */
  ignoredDuplicateMatches?: string[];
  /** Saved Ledger filters (utils/ledgerViews.ts, AT-301). */
  ledgerViews?: import('./utils/ledgerViews').LedgerView[];
  /** Financial independence plan (utils/fireCone.ts). Missing values use your own figures or the defaults. */
  fire?: import('./utils/fireCone').FireSettings;
  /** Trip mode (utils/trips.ts): the home country, if detecting it is wrong, and which map tiles to use. */
  trips?: TripSettings;
  dismissedBillNotifications?: string[];
  /** Insight card ids you dismissed on the Overview (utils/insightsModel.ts). */
  dismissedInsights?: string[];
  /** Dismissed historical spending-allowance suggestions (P3-05). */
  dismissedAllowanceSuggestions?: string[];
  /** A66: rule suggestions you dismissed on Rules (suggestion ids are built from the evidence, so new evidence shows again). */
  dismissedRuleSuggestions?: string[];
  /** AT-802: Data checks you dismissed on All accounts (ids come from the evidence). */
  dismissedDataIssues?: string[];
  matcherConfig?: import('./utils/matcherConfig').MatcherConfig;
  /** Import column choices per file layout (utils/importReview.ts). */
  importMappings?: Record<string, import('./utils/importReview').SavedImportMapping>;
  /** Goals counted in the forecast. Unset until the first time goals are known. */
  activeGoalIds?: string[];
  knownGoalIds?: string[];
  currency: string;
  displayCurrency?: Currency;
  financialYearStartMonth?: number; // 1-12 (1 = Jan, 4 = April)
  language: string;
  timezone: string;
  dateFormat: string;
  numberFormat?: 'auto' | 'en-US' | 'en-GB' | 'de-DE' | 'fr-FR';
  theme?: Theme;
  accent?: import('./utils/accent').AccentId;
  defaultPeriod: Duration;
  defaultAccountOrder: DefaultAccountOrder;
  country: string;
  appFont?: AppFont;
  backgroundStyle?: 'glow' | 'clean';
  defaultQuickCreatePeriod?: number;
  defaultForecastPeriod?: ForecastDuration;
  brandfetchClientId?: string;
  twelveDataApiKey?: string;
  /** The debt payoff planner: the extra paid each month, and a rate and payment for debts that have none. */
  debtPlan?: DebtPlanSettings;
  smartPriceBindings?: Record<string, SmartPriceBinding>;
  benchmarkPicks?: string[];
  investmentPriceConfigs?: Record<string, InvestmentPriceConfig>;
  conversionRates?: Record<string, number>;
  /** Rates you set yourself, as the value in EUR of one unit. They win over fetched rates. */
  manualRates?: Record<string, number>;
  ratesUpdatedAt?: string;
  merchantLogoOverrides?: Record<string, string>; // Deprecated in favor of merchantRules, kept for backward compat if needed
  merchantRules?: Record<string, MerchantRule>; // Key is normalized merchant name
  hiddenMerchants?: string[]; // Deprecated in favor of merchantRules[x].isHidden
  /** Tax pack: country override, cost-basis method, and custom deductible categories/tags. */
  taxPack?: {
    country?: string;
    costBasisMethod?: 'average' | 'fifo';
    customDeductibleCategories?: string[];
    excludedDeductibleCategories?: string[];
    deductibleTagIds?: string[];
  };
  /** Personalized prices and custom treat target for Spare Change equivalents. */
  spareChange?: SpareChangeSettings;
  isPrivacyMode?: boolean;
  excludeTransfersFromAnalytics?: boolean;
  dashboardLayouts?: Record<string, WidgetConfig[]>;
  /** Widget ids the user removed, per layout key; they are not re-added automatically. */
  dashboardHiddenWidgets?: Record<string, string[]>;
  dashboardActiveTemplateId?: string;
  dashboardCustomTemplates?: DashboardCustomTemplate[];
  dashboardQuickActionIds?: string[];
  dashboardShowQuickActions?: boolean;
  dashboardWatchlist?: DashboardWatchlistItem[];
  /** Held back from Safe to spend, in EUR. */
  safeToSpendCushion?: number;
  /** Financial Action Center (P7-01) user dismissals: issueKey -> ISO timestamp when dismissed. */
  actionIssueDismissals?: Record<string, string>;
  /** Financial Action Center (P7-01) user snoozes: issueKey -> wake YYYY-MM-DD date. */
  actionIssueSnoozes?: Record<string, string>;
  /** Optional recurring planning workflow configurations (P7-02). */
  recurringWorkflows?: RecurringWorkflowConfig[];
  /** Completion history for recurring planning workflows (P7-02). */
  workflowCompletionHistory?: WorkflowCompletionRecord[];
  /** Privacy default for workflow/action notifications: false (no monetary amounts in banners by default, P7-02). */
  actionNotificationShowAmounts?: boolean;
  /** Immutable, versioned as-of forecast snapshots (P7-03). */
  forecastSnapshots?: ForecastSnapshot[];
  /** Explicit auto-snapshot cadence and retention configuration (P7-03). */
  forecastSnapshotConfig?: ForecastSnapshotConfig;
  /** How goal virtual reserves combine with global `safeToSpendCushion`: stack both or avoid double-counting emergency overlap. */
  goalReserveCushionPolicy?: 'stack' | 'overlap';
  /** Account-level flag (kept with the data, not the browser) so onboarding does not reappear on a new device. */
  onboardingCompleted?: boolean;
  /** Savings sprints the user started; synced across devices. */
  activeSprints?: { id: string; startDate: string }[];
  showBalanceAdjustments?: boolean;
  /** Moved into transactionRules. Only old data has this (D-105). */
  regexCategorizationRules?: RegexCategorizationRule[];
  transactionRules?: TransactionRule[];
  rulesVersion?: number;
  /** Idle minutes before Crystal locks. 0 means never. Unset means the default. */
  autoLockMinutes?: number;
  rulesMigrationBackup?: import('./utils/rulesMigration').RulesMigrationBackup;
  lastRuleRunBackup?: RuleRunBackup;
  ruleExecutionHistory?: RuleRunBackup[];
  ruleExecutionLogs?: RuleExecutionLog[];
  /** Canonical instrument library, exchange listings, account positions, and unresolved symbol collisions (IR-101). */
  investmentLibrary?: InvestmentLibrary;
  /** Date-specific FX rates and manual historical overrides (IR-103). */
  historicalFx?: HistoricalFxStore;
}

// New types for Bills & Payments
export type BillPaymentStatus = 'unpaid' | 'partial' | 'paid' | 'withheld' | 'expired' | 'cancelled' | 'waived';

export interface BillPayment {
  /** Keep this scheduled payment out of automatic date suggestions. */
  fixedPaymentDate?: boolean;
  incomeDetails?: ScheduledIncomeDetails;
  /** Derived legacy tax amount whose currency has not been confirmed. */
  currencyUnverified?: boolean;
  /** Display history for a linked ledger payment that stopped covering this bill. */
  reopeningReason?: 'deleted' | 'reversed' | 'coverage-reduced';
  id: string;
  description: string;
  amount: number; // positive for deposit, negative for payment
  paidAmount?: number; // settled portion when status === 'partial'
  type: 'deposit' | 'payment' | 'transfer';
  currency: Currency;
  dueDate: string;
  status: BillPaymentStatus;
  resolvedDate?: string;
  linkedTransactionId?: string;
  /** Further payments that settle this bill with the first (P2-03, A28). */
  linkedTransactionIds?: string[];
  accountId?: string; // The account it was paid from/to
  toAccountId?: string; // Destination account when type === 'transfer'
  tripId?: string; // Explicit one-time payment created from Trips.
  warrantId?: string;
  merchant?: string;
  category?: string;
}

export interface AccountDetailProps {
  account: Account;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  setViewingAccountId: (id: string | null) => void;
  saveAccount: (account: Omit<Account, 'id'> & { id?: string }) => void;
}

export interface Membership {
  id: string;
  provider: string; // e.g. "British Airways", "Starbucks"
  memberId: string;
  tier?: string; // e.g. "Gold"
  holderName?: string; // New: e.g. "John Doe"
  memberSince?: string; // New: e.g. "2019" or ISO date
  points?: string; // New: e.g. "50,000 pts" or "€150.00"
  expiryDate?: string; // ISO date
  color: string;
  icon: string;
  notes?: string;
  website?: string;
  category?: string;
}

// Invoice & Quote Types
export type InvoiceType = 'quote' | 'invoice';
export type InvoiceDirection = 'sent' | 'received';
export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'accepted' | 'rejected';

export interface InvoiceItem {
  id: string;
  sku?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPercent?: number;
  total: number;
}

export type PaymentTermStatus = 'pending' | 'partial' | 'paid' | 'withheld' | 'expired' | 'cancelled' | 'waived';

export interface PaymentTerm {
  /** Native currency for warrant-tax terms. Older terms may have no recorded currency. */
  currency?: Currency;
  id: string;
  label: string; // e.g. "Deposit", "Completion"
  percentage: number; // % of total
  amount: number;
  paidAmount?: number; // Settled amount when status === 'partial'
  dueDate: string;
  /** Optional deferred forecast payment date; contractual `dueDate` remains unchanged (AT-035). */
  effectiveForecastDate?: string;
  status: PaymentTermStatus;
  accountId?: string;
  resolvedDate?: string;
  linkedTransactionId?: string;
  linkedTransactionIds?: string[]; // Additional booked installments for a warrant tax term.
  reopeningReason?: BillPayment['reopeningReason'];
}

export interface Invoice {
  id: string;
  type: InvoiceType;
  direction: InvoiceDirection;
  number: string;
  date: string; // ISO Date
  dueDate?: string; // ISO Date

  // Entity Info (Client if sent, Merchant if received)
  entityName: string;
  entityEmail?: string;
  entityAddress?: string;

  // Financials
  currency: Currency;
  items: InvoiceItem[];
  subtotal: number;
  globalDiscountValue?: number; // Flat discount on total
  taxRate?: number; // %
  taxAmount: number;
  total: number;

  // Payment Terms
  paymentTerms?: PaymentTerm[];

  status: InvoiceStatus;
  notes?: string;
  linkedTransactionId?: string;
  paidDate?: string; // ISO Date YYYY-MM-DD
  paymentAccountId?: string;
}

export interface UserStats {
  currentStreak: number;
  longestStreak: number;
  lastLogDate: string; // ISO Date YYYY-MM-DD
  predictionWins?: number;
  predictionTotal?: number;
}

export type PredictionType = 'spending_cap' | 'net_worth_goal' | 'price_target';
export type PredictionStatus = 'active' | 'won' | 'lost';

export type LifeEventKind = 'home' | 'job' | 'family' | 'move' | 'education' | 'travel' | 'health' | 'other';

/** A dated moment marked on the net-worth line, such as buying a home or changing jobs. */
export interface LifeEvent {
  id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  title: string;
  kind: LifeEventKind;
  note?: string;
}

export interface Prediction {
  id: string;
  type: PredictionType;
  targetId?: string; // Category Name for spending, Account ID for Net Worth (or null for total)
  targetName: string;
  targetAmount: number;
  startDate: string;
  endDate: string;
  status: PredictionStatus;
  finalAmount?: number; // Snapshot when resolved
}

// FIX: Move FinancialData interface from App.tsx to types.ts to resolve import error in mockData.ts
/** One edit a tidy-up proposes: a field on a transaction, from what it is now to what it should be. */
export interface CleanupChange {
  transactionId: string;
  field: 'merchant' | 'category';
  from: string;
  to: string;
}

/** A tidy-up waiting for your approval. Nothing changes until you approve it, and an applied one can be undone. */
export interface CleanupProposal {
  id: string;
  kind: 'merchant-spelling' | 'category-outlier' | 'assistant';
  title: string;
  detail: string;
  source: 'crystal' | 'assistant';
  status: 'pending' | 'applied' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
  changes: CleanupChange[];
}

export type ForecastScenarioChangeKind =
  | 'income-shift'
  | 'add-event'
  | 'defer-bill'
  | 'override-bill-amount'
  | 'suppress-bill'
  | 'adjust-allowance'
  | 'toggle-goal'
  | 'pause-series';

export interface ForecastScenarioChange {
  id: string;
  kind: ForecastScenarioChangeKind;
  label: string;
  targetId?: string;
  accountId?: string;
  amount?: number;
  date?: string;
  endDate?: string;
  cadence?: 'one-time' | 'monthly';
  pctDelta?: number;
  delayDays?: number;
  goalActive?: boolean;
  /** Captured target revision/value at authoring time for conflict checks during apply (A73). */
  snapshotValue?: string;
}

export interface ForecastScenarioAssumptions {
  incomeChange: number;
  excludeConditionalIncome?: boolean;
  excludeSpendingAllowances?: boolean;
  allowanceChange?: number;
  marketReturn: number;
  inflation: number;
  creditedInterestOnly?: boolean;
  fxShockPct?: number;
  incomeDelayDays?: number;
  extraMonthlyDebtCost?: number;
}

export interface ForecastScenario {
  id: string;
  name: string;
  description?: string;
  version: number;
  baselineRevision: string;
  createdAt: string;
  updatedAt: string;
  assumptions: ForecastScenarioAssumptions;
  changes: ForecastScenarioChange[];
  suppressDebtAccountIds?: string[];
  isStressPreset?: boolean;
}

export interface FinancialData {
  accounts: Account[];
  transactions: Transaction[];
  investmentTransactions: InvestmentTransaction[];
  recurringTransactions: RecurringTransaction[];
  recurringTransactionOverrides?: RecurringTransactionOverride[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  financialGoals: FinancialGoal[];
  goalOrder?: string[];
  budgets: Budget[];
  tasks: Task[];
  taskOrder?: string[];
  warrants: Warrant[];
  memberships?: Membership[];
  importExportHistory: ImportExportHistoryItem[];
  incomeCategories: Category[];
  expenseCategories: Category[];
  preferences: AppPreferences;
  billsAndPayments: BillPayment[];
  forecastScenarios?: ForecastScenario[];
  accountOrder?: string[];
  tags?: Tag[];
  manualWarrantPrices?: Record<string, number | undefined>;
  priceHistory?: Record<string, PriceHistoryEntry[]>; // New field for price history
  invoices?: Invoice[];
  userStats?: UserStats;
  predictions?: Prediction[];
  lifeEvents?: LifeEvent[];
  cleanupProposals?: CleanupProposal[];
  enableBankingConnections?: EnableBankingConnection[];
  lastUpdatedAt?: string;
  userProfile?: User;
}

// New types for Tasks feature
export type TaskStatus = 'To Do' | 'In Progress' | 'Done';
export type TaskPriority = 'Low' | 'Medium' | 'High';

export interface Task {
  id: string;
  title: string;
  description?: string;
  dueDate?: string;
  status: TaskStatus;
  priority: TaskPriority;
  reminderDate?: string;
  linkedPage?: Page;
  linkedEntityType?: 'goal' | 'bill' | 'account';
  linkedEntityId?: string;
  linkedEntityName?: string;
  /** Optional reference to a deterministic Financial Action Center issue key (P7-01). Completing the task never marks the financial obligation settled (A79). */
  sourceIssueKey?: string;
}

export type RecurringWorkflowTemplateId =
  | 'monthly-review'
  | 'annual-plan'
  | 'tax-prep'
  | 'insurance-renewal'
  | 'subscription-review'
  | 'loan-verification';

export type RecurringWorkflowCadence = 'monthly' | 'quarterly' | 'semi-annual' | 'yearly';

export interface RecurringWorkflowConfig {
  id: RecurringWorkflowTemplateId;
  title: string;
  cadence: RecurringWorkflowCadence;
  targetPage: Page;
  enabled: boolean;
  nextDueDate: string; // YYYY-MM-DD
  lastCompletedAt?: string;
}

export interface WorkflowCompletionRecord {
  id: string;
  workflowId: RecurringWorkflowTemplateId;
  completedDate: string; // YYYY-MM-DD
  completedAt: string; // ISO timestamp
  periodKey: string;
}

export type ForecastSnapshotCadence = 'off' | 'weekly' | 'monthly';

export interface ForecastSnapshotConfig {
  cadence: ForecastSnapshotCadence;
  maxRetained: number;
  lastAutoSnapshotDate?: string;
}

export interface ForecastSnapshot {
  id: string;
  version: number;
  createdAt: string;
  asOfDate: string;
  targetEndDate: string;
  horizonDays: number;
  scopeAccountIds: string[];
  currency: Currency;
  scenarioId: string;
  scenarioName: string;
  modeLabel: string;
  assumptions: {
    incomeChange: number;
    excludeConditionalIncome?: boolean;
    excludeSpendingAllowances?: boolean;
    allowanceChange?: number;
    marketReturn: number;
    inflation: number;
    creditedInterestOnly?: boolean;
  };
  conversionRatesSnapshot: Record<string, number>;
  baselineRevision: string;
  openingCash: number;
  projectedClosingCash: number;
  projectedLowestCash: number;
  projectedLowestDate: string;
  committedInflows: number;
  committedOutflows: number;
  estimatedAllowancesTotal: number;
  goalTransfersTotal: number;
  eventCount: number;
  sourceType: 'explicit' | 'scheduled';
  immutable: true;
}

export interface Warrant {
  id: string;
  isin: string;
  name: string;
  grantDate: string;
  quantity: number;
  grantPrice: number;
  /** Native denomination of the recorded grant price. */
  grantCurrency?: Currency;
  /** Personal cash contribution paid at grant/exercise if any (distinct from grant FMV). */
  personalCost?: number;
  /** Taxable acquisition basis per unit when distinct from grant FMV. */
  taxableBasisPerUnit?: number;
  /** Optional investment/broker account holding the granted units. */
  accountId?: string;
  grantTerms?: string;
  vestingDate?: string;
  restrictionEndDate?: string;
  taxType?: 'amount' | 'percentage';
  taxValue?: number;
  taxAmount?: number;
  /** Verified denomination of the fixed tax amount. */
  taxCurrency?: Currency;
  taxAccountId?: string;
  taxPayments?: PaymentTerm[];
}

// New types for Scraper feature
export interface ScraperResource {
  url: string;
  method: 'GET' | 'POST';
  authType: 'none' | 'basic' | 'digest';
  username?: string;
  password?: string;
  verifySsl: boolean;
  timeout: number;
  encoding: string;
}

export interface ScraperOptions {
  select: string;
  index: number;
  attribute: string;
}

export interface ScraperConfig {
  id: string; // ISIN
  resource: ScraperResource;
  options: ScraperOptions;
}

export interface DebtContractTerms {
  effectiveRateChanges?: { effectiveMonth: number; newRate: number }[];
  paymentHolidays?: number[];
  balloonAmount?: number;
  balloonMonth?: number;
  earlyRepaymentFeePct?: number;
  earlyRepaymentFeeFlat?: number;
  payoffCutoffMonths?: number;
}

/** What you set yourself in the debt payoff planner: extra monthly payment, lump sum, active strategy, excluded debts, and rate/payment overrides. */
export interface DebtPlanSettings {
  extra?: number;
  lumpSum?: number;
  strategy?: 'avalanche' | 'snowball' | 'minimums';
  excludedIds?: string[];
  overrides?: Record<string, { rate?: number; payment?: number }>;
  /** Optional Phase 6 contract & advanced strategy preferences (strictly additive). */
  fundingAccountId?: string;
  periodicLumpAmount?: number;
  periodicLumpEveryMonths?: number;
  targetPayoffMonths?: number;
  contracts?: Record<string, DebtContractTerms>;
}

export interface ScheduledPayment {
  paymentNumber: number;
  date: string;
  totalPayment: number;
  principal: number;
  interest: number;
  outstandingBalance: number;
  status: 'Paid' | 'Partial' | 'Due' | 'Upcoming' | 'Overdue' | 'Deferred';
  deferralType?: 'full' | 'interest_only';
  extraPrincipal?: number;
  transactionId?: string;
  /** All transaction IDs allocated to this installment (supports multiple partial/mixed payments). */
  transactionIds?: string[];
  /** Amount actually paid toward this installment so far. */
  paidAmount?: number;
  /** Remaining unpaid installment total (`0` when `Paid`). */
  remainingAmount?: number;
  /** Remaining unpaid principal portion for `Partial` installments. */
  remainingPrincipal?: number;
  /** Remaining unpaid interest portion for `Partial` installments. */
  remainingInterest?: number;
  /** Actual principal paid so far on `Partial` / `Paid` installments. */
  actualPrincipal?: number;
  /** Actual interest paid so far on `Partial` / `Paid` installments. */
  actualInterest?: number;
  note?: string;
}

// FIX: Moved ScheduledItem type from pages/Schedule.tsx to make it globally available.
export type ScheduledItem = {
  id: string;
  isRecurring: boolean;
  date: string;
  description: string;
  amount: number;
  accountName: string;
  isTransfer?: boolean;
  type: 'income' | 'expense' | 'transfer' | 'payment' | 'deposit';
  originalItem: RecurringTransaction | BillPayment;
  isOverride?: boolean;
  originalDateForOverride?: string;
  isSkipped?: boolean;
  category?: string;
  merchant?: string;
  accountId?: string;
};
