import { v4 as uuidv4 } from 'uuid';
import type {
  BillPayment,
  Currency,
  MerchantRule,
  Transaction,
  TripSettings,
} from '../types';
import { convertToMain, round2, safeAdd, safeDivide, safeSubtract } from '../utils';
import { detectHomeCountry, detectTrips, spanDays, type Trip } from './trips';

export interface ConfirmedTripRecord {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  countries: string[];
  cities: string[];
  travelersCount: number;
  isDomestic: boolean;
  externalId?: string;
  pinnedTransactionIds: string[];
  excludedTransactionIds: string[];
  /** Informational travel budget/goal only; NEVER creates Planning forecast movements (AT-079). */
  informationalBudget?: number;
  informationalBudgetCurrency?: Currency;
  source: 'manual' | 'confirmed_cluster' | 'wandergrid';
}

export interface TripCostWorkspace {
  tripId: string;
  title: string;
  days: number;
  travelersCount: number;
  grossSpend: number;
  refundsAndReimbursements: number;
  netPersonalCost: number;
  costPerDay: number;
  costPerTraveler: number;
  cashPaidCount: number;
  outstandingApprovedCommitments: number;
  linkedTransactionIds: string[];
  unlinkedCount: number;
}

export interface WanderGridBookingInput {
  id: string;
  description: string;
  amount: number;
  currency: Currency;
  dueDate: string;
  accountId?: string;
  userApprovedCommitment?: boolean;
}

export interface WanderGridTripImportInput {
  externalTripId: string;
  title: string;
  startDate: string;
  endDate: string;
  countries?: string[];
  cities?: string[];
  travelersCount?: number;
  informationalBudget?: number;
  informationalBudgetCurrency?: Currency;
  bookings?: WanderGridBookingInput[];
}

export function filterOnlineMerchantsForTripDetection(
  transactions: Transaction[],
  merchantRules: Record<string, MerchantRule> = {}
): Transaction[] {
  return transactions.filter(tx => {
    const key = (tx.merchant || '').trim();
    const rule = merchantRules[key] ?? merchantRules[key.toLowerCase()];
    if (rule?.isOnline) return false;
    return true;
  });
}

export function createManualTrip(input: {
  id?: string;
  title: string;
  startDate: string;
  endDate: string;
  countries?: string[];
  cities?: string[];
  travelersCount?: number;
  isDomestic?: boolean;
  pinnedTransactionIds?: string[];
  informationalBudget?: number;
  informationalBudgetCurrency?: Currency;
}): ConfirmedTripRecord {
  return {
    id: input.id ?? `trip-manual:${uuidv4()}`,
    title: input.title.trim() || 'Trip',
    startDate: input.startDate.slice(0, 10),
    endDate: input.endDate.slice(0, 10),
    countries: input.countries ?? [],
    cities: input.cities ?? [],
    travelersCount: Math.max(1, input.travelersCount ?? 1),
    isDomestic: input.isDomestic ?? (input.countries?.length ?? 0) <= 1,
    pinnedTransactionIds: [...new Set(input.pinnedTransactionIds ?? [])],
    excludedTransactionIds: [],
    informationalBudget: input.informationalBudget,
    informationalBudgetCurrency: input.informationalBudgetCurrency,
    source: 'manual',
  };
}

/**
 * Reconciles detected travel clusters with permanent confirmed trips,
 * preserving confirmed IDs, custom titles, pinned pre-bookings, and excluded items across redetection (AT-075).
 */
export function reconcileTripsWithDetections(input: {
  confirmedTrips: ConfirmedTripRecord[];
  transactions: Transaction[];
  merchantRules?: Record<string, MerchantRule>;
  homeCountry?: string | null;
  settings?: TripSettings;
}): { confirmed: ConfirmedTripRecord[]; unconfirmedSuggestions: Trip[] } {
  const nonOnlineTxs = filterOnlineMerchantsForTripDetection(input.transactions, input.merchantRules);
  const home = input.homeCountry ?? input.settings?.homeCountry ?? detectHomeCountry(nonOnlineTxs);
  const detected = detectTrips(nonOnlineTxs, home, input.settings);

  const byStart = new Map(input.confirmedTrips.map(t => [t.startDate, t]));
  const matchedIds = new Set<string>();
  const nextConfirmed = input.confirmedTrips.map(trip => ({
    ...trip,
    pinnedTransactionIds: [...trip.pinnedTransactionIds],
    excludedTransactionIds: [...trip.excludedTransactionIds],
  }));

  const unconfirmedSuggestions: Trip[] = [];
  for (const cluster of detected) {
    const existing = byStart.get(cluster.start)
      ?? nextConfirmed.find(t =>
        (cluster.id === t.id) ||
        (cluster.start <= t.endDate && cluster.end >= t.startDate)
      );
    if (existing) {
      matchedIds.add(cluster.id);
      const excluded = new Set(existing.excludedTransactionIds);
      const pinSet = new Set(existing.pinnedTransactionIds);
      for (const txId of cluster.transactionIds) {
        if (!excluded.has(txId) && !pinSet.has(txId)) {
          existing.pinnedTransactionIds.push(txId);
          pinSet.add(txId);
        }
      }
    } else {
      unconfirmedSuggestions.push(cluster);
    }
  }

  return {
    confirmed: nextConfirmed,
    unconfirmedSuggestions,
  };
}

/**
 * Computes Gross Cost, Refunds/Reimbursements, Net Personal Cost, Cost per Day, Cost per Traveler,
 * and Approved Commitments without double counting transfers or credit-card settlements (AT-076..AT-078).
 */
export function computeTripCostWorkspace(input: {
  trip: ConfirmedTripRecord;
  transactions: Transaction[];
  bills?: BillPayment[];
  convert?: (amount: number, currency: Currency) => number;
  refundTransactionIds?: string[];
}): TripCostWorkspace {
  const convert = input.convert ?? ((a, c) => convertToMain(a, c));
  const excluded = new Set(input.trip.excludedTransactionIds);
  const explicitPins = new Set(input.trip.pinnedTransactionIds);
  const refundIds = new Set(input.refundTransactionIds ?? []);

  const linkedTxs = input.transactions.filter(tx => {
    if (excluded.has(tx.id)) return false;
    if (tx.transferId || tx.isSplitParent || tx.isCombinedParent || tx.isBalanceAdjustment || tx.isMarketAdjustment) {
      return false;
    }
    return explicitPins.has(tx.id) || refundIds.has(tx.id);
  });

  // Deduplicate by transaction ID so pre-booked flights outside travel dates count once (AT-076)
  const uniqueTxs = Array.from(new Map(linkedTxs.map(t => [t.id, t])).values());

  let grossSpend = 0;
  let refundsAndReimbursements = 0;
  for (const tx of uniqueTxs) {
    const val = Math.abs(convert(tx.amount, tx.currency));
    if (tx.type === 'expense') {
      grossSpend = round2(safeAdd(grossSpend, val));
    } else if (tx.type === 'income') {
      refundsAndReimbursements = round2(safeAdd(refundsAndReimbursements, val));
    }
  }

  const netPersonalCost = round2(Math.max(0, safeSubtract(grossSpend, refundsAndReimbursements)));
  const days = Math.max(1, spanDays(input.trip.startDate, input.trip.endDate));
  const travelers = Math.max(1, input.trip.travelersCount || 1);

  const outstandingApprovedCommitments = round2(
    (input.bills ?? [])
      .filter(b => b.tripId === input.trip.id && (b.status === 'unpaid' || b.status === 'partial'))
      .reduce((sum, b) => {
        const rem = b.status === 'partial'
          ? Math.max(0, Math.abs(b.amount) - (b.paidAmount ?? 0))
          : Math.abs(b.amount);
        return safeAdd(sum, Math.abs(convert(rem, b.currency)));
      }, 0)
  );

  return {
    tripId: input.trip.id,
    title: input.trip.title,
    days,
    travelersCount: travelers,
    grossSpend,
    refundsAndReimbursements,
    netPersonalCost,
    costPerDay: round2(safeDivide(netPersonalCost, days)),
    costPerTraveler: round2(safeDivide(netPersonalCost, travelers)),
    cashPaidCount: uniqueTxs.length,
    outstandingApprovedCommitments,
    linkedTransactionIds: uniqueTxs.map(t => t.id),
    unlinkedCount: Math.max(0, explicitPins.size - uniqueTxs.length),
  };
}

/**
 * Optional idempotent WanderGrid bridge (IR-603):
 * - Deduplicates repeated imports by `externalTripId` & booking ID (AT-080).
 * - Informational travel budgets NEVER enter Planning forecast (AT-079).
 * - Bookings become Planning commitments ONLY with explicit user approval + account.
 */
export function importWanderGridPayload(input: {
  payloads: WanderGridTripImportInput[];
  existingTrips: ConfirmedTripRecord[];
  existingBills: BillPayment[];
}): {
  trips: ConfirmedTripRecord[];
  bills: BillPayment[];
  addedTripIds: string[];
  addedCommitmentIds: string[];
} {
  const nextTrips = [...input.existingTrips];
  const nextBills = [...input.existingBills];
  const addedTripIds: string[] = [];
  const addedCommitmentIds: string[] = [];

  for (const raw of input.payloads) {
    let trip = nextTrips.find(t => t.externalId === raw.externalTripId);
    if (!trip) {
      trip = {
        id: `trip-wg:${raw.externalTripId}`,
        externalId: raw.externalTripId,
        title: raw.title,
        startDate: raw.startDate.slice(0, 10),
        endDate: raw.endDate.slice(0, 10),
        countries: raw.countries ?? [],
        cities: raw.cities ?? [],
        travelersCount: Math.max(1, raw.travelersCount ?? 1),
        isDomestic: (raw.countries?.length ?? 0) <= 1,
        pinnedTransactionIds: [],
        excludedTransactionIds: [],
        informationalBudget: raw.informationalBudget,
        informationalBudgetCurrency: raw.informationalBudgetCurrency,
        source: 'wandergrid',
      };
      nextTrips.push(trip);
      addedTripIds.push(trip.id);
    } else {
      trip.informationalBudget = raw.informationalBudget ?? trip.informationalBudget;
      trip.informationalBudgetCurrency = raw.informationalBudgetCurrency ?? trip.informationalBudgetCurrency;
    }

    for (const booking of raw.bookings ?? []) {
      if (!booking.userApprovedCommitment || !booking.accountId || !(booking.amount > 0)) {
        continue;
      }
      const commitId = `wg-booking:${raw.externalTripId}:${booking.id}`;
      if (nextBills.some(b => b.id === commitId)) {
        continue;
      }
      nextBills.push({
        id: commitId,
        description: booking.description,
        amount: -round2(Math.abs(booking.amount)),
        type: 'payment',
        currency: booking.currency,
        dueDate: booking.dueDate.slice(0, 10),
        status: 'unpaid',
        accountId: booking.accountId,
        tripId: trip.id,
        category: 'Travel',
      });
      addedCommitmentIds.push(commitId);
    }
  }

  return {
    trips: nextTrips,
    bills: nextBills,
    addedTripIds,
    addedCommitmentIds,
  };
}
