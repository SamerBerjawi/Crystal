import type {
  FinancialData,
  InvestmentInstrument,
  InvestmentLibrary,
  InvestmentListing,
  InvestmentPosition,
  InvestmentTransaction,
} from '../types';
import {
  assetClassFromSubType,
  canonicalListingKey,
  createInstrument,
  createListing,
  createPosition,
  detectInstrumentCollisions,
  emptyInvestmentLibrary,
  isListedSubType,
  normalizeTicker,
} from './investmentInstruments';

export interface Ir3MigrationReport {
  addedInstruments: number;
  addedListings: number;
  addedPositions: number;
  backfilledTrades: number;
  unresolvedCollisions: number;
  changed: boolean;
}

/**
 * Pure, additive, idempotent backfill for Investments & Reports 3.0 (IR-107, AT-108).
 * - Preserves all original fields, manual locks, priceHistory, warrants, invoices, trips, and saved views.
 * - Never destructively merges ambiguous symbols (same ticker across exchanges, currencies, or unlinked accounts).
 */
export function migrateInvestmentsAndReportsData(data: FinancialData): {
  data: FinancialData;
  report: Ir3MigrationReport;
} {
  const existingLib: InvestmentLibrary = data.preferences?.investmentLibrary ?? emptyInvestmentLibrary();
  const instruments = new Map<string, InvestmentInstrument>(existingLib.instruments.map(i => [i.id, i]));
  const listings = new Map<string, InvestmentListing>(existingLib.listings.map(l => [l.id, l]));
  const positions = new Map<string, InvestmentPosition>(existingLib.positions.map(p => [p.id, p]));

  const accounts = data.accounts ?? [];
  const trades = data.investmentTransactions ?? [];
  const warrants = data.warrants ?? [];
  const priceConfigs = data.preferences?.investmentPriceConfigs ?? {};

  const collisions = detectInstrumentCollisions(accounts, trades, warrants, priceConfigs, existingLib);
  const ambiguousSymbols = new Set(
    collisions.filter(c => !c.resolvedInstrumentId).map(c => normalizeTicker(c.symbol)),
  );
  const resolvedCollisionMap = new Map(
    collisions.filter(c => c.resolvedInstrumentId).map(c => [normalizeTicker(c.symbol), c.resolvedInstrumentId!]),
  );

  const invAccounts = accounts.filter(a => a.type === 'Investment');
  const uniqueAccountBySymbol = new Map<string, typeof invAccounts[number]>();
  for (const acc of invAccounts) {
    if (!acc.symbol) continue;
    const sym = normalizeTicker(acc.symbol);
    if (!ambiguousSymbols.has(sym) && !uniqueAccountBySymbol.has(sym)) {
      uniqueAccountBySymbol.set(sym, acc);
    }
  }

  let addedInstruments = 0;
  let addedListings = 0;
  let addedPositions = 0;
  let backfilledTrades = 0;

  const ensureSymbolCatalog = (
    rawSymbol: string,
    opts: { name?: string; subType?: typeof invAccounts[number]['subType']; isin?: string; accountId?: string; currency?: string; openingDate?: string; openingQuantity?: number; openingCostBasis?: number; openingBasisKnown?: boolean; status?: 'open' | 'closed' },
  ) => {
    const sym = normalizeTicker(rawSymbol);
    if (!sym || ambiguousSymbols.has(sym)) return null;

    const resolvedId = resolvedCollisionMap.get(sym);
    const instId = resolvedId ?? `inst:${sym}`;
    const cfg = priceConfigs[rawSymbol] ?? priceConfigs[sym];
    const quoteCurrency = (opts.currency ?? cfg?.currency ?? 'EUR').toUpperCase();
    const exchangeMic = cfg?.exchange?.trim().toUpperCase() || undefined;
    const listingId = `lst:${canonicalListingKey(sym, exchangeMic)}:${quoteCurrency}`;

    if (!instruments.has(instId)) {
      instruments.set(
        instId,
        createInstrument({
          id: instId,
          name: opts.name || sym,
          isin: opts.isin,
          assetClass: assetClassFromSubType(opts.subType),
          subType: opts.subType,
          primaryListingId: listingId,
          economicCurrency: quoteCurrency,
          aliases: [sym],
          isListed: isListedSubType(opts.subType),
        }),
      );
      addedInstruments++;
    }

    if (!listings.has(listingId)) {
      listings.set(
        listingId,
        createListing({
          id: listingId,
          instrumentId: instId,
          ticker: sym,
          exchangeMic,
          quoteCurrency,
          providerMappings: cfg
            ? {
                twelveDataSymbol: cfg.ticker,
                twelveDataExchange: cfg.exchange,
                smartPriceUrl: cfg.binding?.url,
              }
            : undefined,
        }),
      );
      addedListings++;
    }

    if (opts.accountId) {
      const posId = `pos:${opts.accountId}:${instId}`;
      if (!positions.has(posId)) {
        positions.set(
          posId,
          createPosition({
            id: posId,
            accountId: opts.accountId,
            instrumentId: instId,
            listingId,
            openingDate: opts.openingDate,
            openingQuantity: opts.openingQuantity,
            openingCostBasis: opts.openingCostBasis,
            openingBasisCurrency: quoteCurrency,
            basisKnown: opts.openingBasisKnown,
            status: opts.status ?? 'open',
          }),
        );
        addedPositions++;
      }
    }

    return { instId, listingId };
  };

  for (const acc of invAccounts) {
    if (!acc.symbol) continue;
    ensureSymbolCatalog(acc.symbol, {
      name: acc.name,
      subType: acc.subType,
      accountId: acc.id,
      currency: acc.currency,
      openingDate: acc.openingDate,
      openingQuantity: acc.openingQuantity,
      openingCostBasis: acc.openingCostBasis,
      openingBasisKnown: acc.openingBasisKnown,
      status: acc.status === 'closed' ? 'closed' : 'open',
    });
  }

  for (const w of warrants) {
    if (!w.isin) continue;
    const matchedAcc = w.accountId ? invAccounts.find(a => a.id === w.accountId) : uniqueAccountBySymbol.get(normalizeTicker(w.isin));
    ensureSymbolCatalog(w.isin, {
      name: w.name || w.isin,
      subType: 'Warrant',
      isin: w.isin,
      accountId: w.accountId ?? matchedAcc?.id,
      currency: w.grantCurrency ?? priceConfigs[w.isin]?.currency ?? 'EUR',
      openingDate: w.grantDate,
    });
  }

  const nextTrades: InvestmentTransaction[] = trades.map(tx => {
    const sym = normalizeTicker(tx.symbol || '');
    if (!sym || ambiguousSymbols.has(sym)) return tx;
    const matchedAcc = tx.accountId ? invAccounts.find(a => a.id === tx.accountId) : uniqueAccountBySymbol.get(sym);
    const catalog = ensureSymbolCatalog(tx.symbol, {
      name: tx.name || sym,
      subType: matchedAcc?.subType,
      accountId: matchedAcc?.id,
      currency: tx.currency ?? priceConfigs[tx.symbol]?.currency ?? 'EUR',
    });
    if (!catalog) return tx;

    const nextEventType = tx.eventType ?? (tx.type?.toLowerCase() === 'sell' ? 'sell' : 'buy');
    const nextInstrumentId = tx.instrumentId ?? catalog.instId;
    const nextListingId = tx.listingId ?? catalog.listingId;
    const nextAccountId = tx.accountId ?? matchedAcc?.id;
    const nextPositionId = tx.positionId ?? (nextAccountId ? `pos:${nextAccountId}:${nextInstrumentId}` : undefined);

    if (
      nextEventType === tx.eventType &&
      nextInstrumentId === tx.instrumentId &&
      nextListingId === tx.listingId &&
      nextAccountId === tx.accountId &&
      nextPositionId === tx.positionId
    ) {
      return tx;
    }
    backfilledTrades++;
    return {
      ...tx,
      eventType: nextEventType,
      instrumentId: nextInstrumentId,
      listingId: nextListingId,
      ...(nextAccountId ? { accountId: nextAccountId } : {}),
      ...(nextPositionId ? { positionId: nextPositionId } : {}),
    };
  });

  const nextLibrary: InvestmentLibrary = {
    instruments: [...instruments.values()].sort((a, b) => a.id.localeCompare(b.id)),
    listings: [...listings.values()].sort((a, b) => a.id.localeCompare(b.id)),
    positions: [...positions.values()].sort((a, b) => a.id.localeCompare(b.id)),
    unresolvedCollisions: collisions,
    migrationVersion: 1,
  };

  const collisionsChanged = JSON.stringify(existingLib.unresolvedCollisions ?? []) !== JSON.stringify(collisions);
  const changed =
    addedInstruments > 0 ||
    addedListings > 0 ||
    addedPositions > 0 ||
    backfilledTrades > 0 ||
    collisionsChanged ||
    !data.preferences?.investmentLibrary;

  if (!changed) {
    return {
      data,
      report: {
        addedInstruments: 0,
        addedListings: 0,
        addedPositions: 0,
        backfilledTrades: 0,
        unresolvedCollisions: collisions.filter(c => !c.resolvedInstrumentId).length,
        changed: false,
      },
    };
  }

  return {
    data: {
      ...data,
      investmentTransactions: backfilledTrades > 0 ? nextTrades : data.investmentTransactions,
      preferences: {
        ...data.preferences,
        investmentLibrary: nextLibrary,
      },
    },
    report: {
      addedInstruments,
      addedListings,
      addedPositions,
      backfilledTrades,
      unresolvedCollisions: collisions.filter(c => !c.resolvedInstrumentId).length,
      changed: true,
    },
  };
}
