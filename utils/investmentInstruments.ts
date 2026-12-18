import type {
  Account,
  Currency,
  InstrumentCollision,
  InvestmentInstrument,
  InvestmentLibrary,
  InvestmentListing,
  InvestmentPosition,
  InvestmentPriceConfig,
  InvestmentSubType,
  InvestmentTransaction,
  Warrant,
} from '../types';

export const emptyInvestmentLibrary = (): InvestmentLibrary => ({
  instruments: [],
  listings: [],
  positions: [],
  unresolvedCollisions: [],
  migrationVersion: 1,
});

export const normalizeTicker = (symbol: string): string => symbol.trim().toUpperCase();

export const canonicalListingKey = (ticker: string, exchangeMic?: string): string => {
  const sym = normalizeTicker(ticker);
  const mic = exchangeMic?.trim().toUpperCase();
  return mic ? `${sym}:${mic}` : sym;
};

export const assetClassFromSubType = (subType?: InvestmentSubType): InvestmentInstrument['assetClass'] => {
  switch (subType) {
    case 'ETF':
      return 'etf';
    case 'Crypto':
      return 'crypto';
    case 'Warrant':
      return 'warrant';
    case 'Pension Fund':
      return 'pension';
    case 'Spare Change':
      return 'spare_change';
    case 'Other':
      return 'other';
    default:
      return 'equity';
  }
};

export const isListedSubType = (subType?: InvestmentSubType): boolean =>
  subType === 'Stock' || subType === 'ETF' || subType === 'Crypto' || subType === undefined;

export const createInstrument = (
  input: Omit<InvestmentInstrument, 'aliases'> & { aliases?: string[] },
): InvestmentInstrument => ({
  ...input,
  aliases: [...new Set((input.aliases ?? []).map(normalizeTicker).filter(Boolean))],
});

export const createListing = (
  input: Omit<InvestmentListing, 'id'> & { id?: string },
): InvestmentListing => {
  const ticker = normalizeTicker(input.ticker);
  const mic = input.exchangeMic?.trim().toUpperCase() || undefined;
  return {
    ...input,
    id: input.id ?? `lst:${canonicalListingKey(ticker, mic)}:${input.quoteCurrency.toUpperCase()}`,
    ticker,
    exchangeMic: mic,
    quoteCurrency: input.quoteCurrency.toUpperCase(),
  };
};

export const createPosition = (
  input: Omit<InvestmentPosition, 'id'> & { id?: string },
): InvestmentPosition => ({
  ...input,
  id: input.id ?? `pos:${input.accountId}:${input.instrumentId}`,
});

export interface InstrumentResolution {
  instrument?: InvestmentInstrument;
  listing?: InvestmentListing;
  ambiguous: boolean;
  candidates: InvestmentInstrument[];
}

export const resolveInstrumentForSymbol = (
  library: InvestmentLibrary | undefined,
  symbol: string,
  opts: {
    instrumentId?: string;
    listingId?: string;
    exchangeMic?: string;
    isin?: string;
    currency?: Currency;
  } = {},
): InstrumentResolution => {
  const lib = library ?? emptyInvestmentLibrary();

  if (opts.instrumentId) {
    const instrument = lib.instruments.find(i => i.id === opts.instrumentId);
    const listing = opts.listingId
      ? lib.listings.find(l => l.id === opts.listingId)
      : instrument?.primaryListingId
        ? lib.listings.find(l => l.id === instrument.primaryListingId)
        : undefined;
    if (instrument) return { instrument, listing, ambiguous: false, candidates: [instrument] };
  }

  if (opts.listingId) {
    const listing = lib.listings.find(l => l.id === opts.listingId);
    if (listing) {
      const instrument = lib.instruments.find(i => i.id === listing.instrumentId);
      if (instrument) return { instrument, listing, ambiguous: false, candidates: [instrument] };
    }
  }

  const normalizedIsin = opts.isin?.trim().toUpperCase();
  if (normalizedIsin) {
    const byIsin = lib.instruments.filter(i => i.isin?.trim().toUpperCase() === normalizedIsin);
    if (byIsin.length === 1) {
      const inst = byIsin[0];
      const matchingListings = lib.listings.filter(l => l.instrumentId === inst.id);
      const exactListing = matchingListings.find(l =>
        (!opts.exchangeMic || l.exchangeMic === opts.exchangeMic.trim().toUpperCase())
        && (!opts.currency || l.quoteCurrency === opts.currency.toUpperCase()),
      ) ?? matchingListings.find(l => !opts.currency || l.quoteCurrency === opts.currency.toUpperCase())
        ?? matchingListings[0];
      return { instrument: inst, listing: exactListing, ambiguous: false, candidates: [inst] };
    }
  }

  const ticker = normalizeTicker(symbol);
  if (!ticker) return { ambiguous: false, candidates: [] };
  const mic = opts.exchangeMic?.trim().toUpperCase();
  const curr = opts.currency?.toUpperCase();

  // Check exact exchange + ticker listings first (AT-002: same ticker on two exchanges stays distinct)
  let matchingListings = lib.listings.filter(l => l.ticker === ticker);
  if (mic) matchingListings = matchingListings.filter(l => l.exchangeMic === mic);
  if (curr && matchingListings.length > 1) {
    const byCurr = matchingListings.filter(l => l.quoteCurrency === curr);
    if (byCurr.length > 0) matchingListings = byCurr;
  }

  if (matchingListings.length === 1) {
    const listing = matchingListings[0];
    const instrument = lib.instruments.find(i => i.id === listing.instrumentId);
    if (instrument) return { instrument, listing, ambiguous: false, candidates: [instrument] };
  }

  const instrumentMatches = lib.instruments.filter(inst => {
    const idMatches = inst.id.toUpperCase() === `INST:${ticker}`;
    const aliasMatches = inst.aliases.map(normalizeTicker).includes(ticker);
    const isinMatches = inst.isin?.trim().toUpperCase() === ticker;
    return idMatches || aliasMatches || isinMatches;
  });

  // If exchange was specified and multiple instruments share the ticker across exchanges, narrow via listings
  if (mic && instrumentMatches.length > 1) {
    const scoped = instrumentMatches.filter(inst =>
      lib.listings.some(l => l.instrumentId === inst.id && l.ticker === ticker && l.exchangeMic === mic),
    );
    if (scoped.length === 1) {
      const listing = lib.listings.find(l => l.instrumentId === scoped[0].id && l.ticker === ticker && l.exchangeMic === mic);
      return { instrument: scoped[0], listing, ambiguous: false, candidates: scoped };
    }
  }

  if (instrumentMatches.length === 1) {
    const inst = instrumentMatches[0];
    const listing = lib.listings.find(l => l.instrumentId === inst.id && (!mic || l.exchangeMic === mic) && (!curr || l.quoteCurrency === curr))
      ?? lib.listings.find(l => l.instrumentId === inst.id);
    return { instrument: inst, listing, ambiguous: false, candidates: [inst] };
  }

  const uniqueCandidates = new Map<string, InvestmentInstrument>();
  for (const inst of instrumentMatches) uniqueCandidates.set(inst.id, inst);
  for (const l of matchingListings) {
    const inst = lib.instruments.find(i => i.id === l.instrumentId);
    if (inst) uniqueCandidates.set(inst.id, inst);
  }
  const candidates = [...uniqueCandidates.values()];
  return { ambiguous: candidates.length > 1, candidates };
};

export const detectInstrumentCollisions = (
  accounts: Account[],
  trades: InvestmentTransaction[],
  warrants: Warrant[],
  priceConfigs: Record<string, InvestmentPriceConfig> = {},
  library?: InvestmentLibrary,
): InstrumentCollision[] => {
  const bySymbol = new Map<string, {
    accounts: Set<string>;
    currencies: Set<Currency>;
    exchanges: Set<string>;
    explicitInstruments: Set<string>;
  }>();

  const touch = (sym: string) => {
    const key = normalizeTicker(sym);
    let entry = bySymbol.get(key);
    if (!entry) {
      entry = { accounts: new Set(), currencies: new Set(), exchanges: new Set(), explicitInstruments: new Set() };
      bySymbol.set(key, entry);
    }
    return entry;
  };

  for (const acc of accounts) {
    if (acc.type !== 'Investment' || !acc.symbol) continue;
    const entry = touch(acc.symbol);
    entry.accounts.add(acc.id);
    if (acc.currency) entry.currencies.add(acc.currency.toUpperCase());
    const cfg = priceConfigs[acc.symbol] ?? priceConfigs[normalizeTicker(acc.symbol)];
    if (cfg?.exchange) entry.exchanges.add(cfg.exchange.trim().toUpperCase());
    if (cfg?.currency) entry.currencies.add(cfg.currency.toUpperCase());
  }

  for (const tx of trades) {
    if (!tx.symbol) continue;
    const entry = touch(tx.symbol);
    if (tx.accountId) entry.accounts.add(tx.accountId);
    if (tx.currency) entry.currencies.add(tx.currency.toUpperCase());
    if (tx.instrumentId) entry.explicitInstruments.add(tx.instrumentId);
    if (tx.listingId && library) {
      const lst = library.listings.find(l => l.id === tx.listingId);
      if (lst?.exchangeMic) entry.exchanges.add(lst.exchangeMic);
    }
  }

  for (const w of warrants) {
    if (!w.isin) continue;
    const entry = touch(w.isin);
    if (w.accountId) entry.accounts.add(w.accountId);
    if (w.grantCurrency) entry.currencies.add(w.grantCurrency.toUpperCase());
  }

  if (library) {
    for (const lst of library.listings) {
      const entry = touch(lst.ticker);
      if (lst.exchangeMic) entry.exchanges.add(lst.exchangeMic);
      if (lst.quoteCurrency) entry.currencies.add(lst.quoteCurrency.toUpperCase());
      entry.explicitInstruments.add(lst.instrumentId);
    }
  }

  const existingResolved = new Map(
    (library?.unresolvedCollisions ?? [])
      .filter(c => c.resolvedInstrumentId)
      .map(c => [normalizeTicker(c.symbol), c]),
  );

  const collisions: InstrumentCollision[] = [];
  for (const [symbol, info] of bySymbol.entries()) {
    // If all references already resolve to one confirmed instrumentId without conflicting currencies/exchanges, skip.
    const singleConfirmed = info.explicitInstruments.size === 1 && info.currencies.size <= 1 && info.exchanges.size <= 1;
    if (singleConfirmed) continue;

    let reason: InstrumentCollision['reason'] | null = null;
    if (info.exchanges.size > 1) reason = 'multiple_exchanges';
    else if (info.currencies.size > 1) reason = 'multiple_currencies';
    else if (info.accounts.size > 1 && info.explicitInstruments.size === 0) reason = 'multiple_accounts';
    else if (info.explicitInstruments.size > 1) reason = 'ambiguous_legacy';

    if (!reason) continue;
    const resolved = existingResolved.get(symbol);
    collisions.push({
      id: `col:${symbol}:${reason}`,
      symbol,
      reason,
      accountIds: [...info.accounts].sort(),
      currencies: [...info.currencies].sort(),
      exchanges: [...info.exchanges].sort(),
      resolvedInstrumentId: resolved?.resolvedInstrumentId,
      resolvedAt: resolved?.resolvedAt,
    });
  }

  return collisions.sort((a, b) => a.symbol.localeCompare(b.symbol));
};

export const resolveCollision = (
  library: InvestmentLibrary,
  collisionId: string,
  instrumentId: string,
  nowIso: string,
): InvestmentLibrary => ({
  ...library,
  unresolvedCollisions: library.unresolvedCollisions.map(c =>
    c.id === collisionId ? { ...c, resolvedInstrumentId: instrumentId, resolvedAt: nowIso } : c,
  ),
});

export interface ConsolidatedInstrumentSummary<T extends { accountId?: string; instrumentId?: string; symbol: string; quantity: number }> {
  consolidationKey: string;
  instrumentId?: string;
  symbol: string;
  totalQuantity: number;
  positions: T[];
  consolidated: boolean;
}

/**
 * Consolidates positions ONLY when `instrumentId` is confirmed identical (or when there is a single position).
 * Ambiguous positions sharing a symbol without a verified `instrumentId` remain separate (AT-001, AT-004).
 */
export const consolidateByInstrument = <T extends { accountId?: string; instrumentId?: string; symbol: string; quantity: number }>(
  positions: T[],
  library?: InvestmentLibrary,
): ConsolidatedInstrumentSummary<T>[] => {
  const groups = new Map<string, T[]>();
  const unresolvedSymbols = new Set(
    (library?.unresolvedCollisions ?? [])
      .filter(c => !c.resolvedInstrumentId)
      .map(c => normalizeTicker(c.symbol)),
  );

  for (const pos of positions) {
    const sym = normalizeTicker(pos.symbol);
    let key: string;
    if (pos.instrumentId) {
      key = `inst:${pos.instrumentId}`;
    } else if (unresolvedSymbols.has(sym) && pos.accountId) {
      key = `pos:${pos.accountId}:${sym}`;
    } else {
      key = `sym:${sym}`;
    }
    const list = groups.get(key) ?? [];
    list.push(pos);
    groups.set(key, list);
  }

  return [...groups.entries()].map(([consolidationKey, group]) => ({
    consolidationKey,
    instrumentId: group[0].instrumentId,
    symbol: group[0].symbol,
    totalQuantity: group.reduce((sum, p) => sum + p.quantity, 0),
    positions: group,
    consolidated: group.length > 1 && !!group[0].instrumentId,
  }));
};
