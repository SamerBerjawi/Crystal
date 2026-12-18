import React, { useMemo, useState } from 'react';
import type { Account, Currency, HoldingSummary, InvestmentTransaction, PriceHistoryEntry, Warrant } from '../types';
import { convertCurrency, formatCurrency, parseLocalDate, toLocalISOString, getMainCurrency } from '../utils';
import { CANDLE_MIN_POINTS, formatHoldingType } from '../utils/investments';
import { replayInvestmentPositions, type AcquisitionLot, type DisposalRecord } from '../utils/investmentEngine';
import { buildInvestmentActivityRows } from '../utils/investmentLedger';
import { summarizeInvestmentIncome } from '../utils/investmentIncome';
import { resolveQuoteOnDate } from '../utils/investmentValuations';
import { curveNatural } from '@visx/curve';
import { ChartMarkers, ChartTooltip, Grid, Line, LineChart, LineSeriesTerminalMarker, XAxis, YAxis, type ChartMarker } from '../src/components/charts';
import { SpotlightIndicator } from '../src/components/charts/spotlight-indicator';
import { priceRange } from '../utils/portfolioInsights';
import { HorizonArea } from './ForecastHorizonChart';
import { fitTick, spanTick } from './investments/PortfolioHero';
import { Legend, ShareBar } from './accounts/charts';
import InvestmentCandlestickChart from './InvestmentCandlestickChart';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { Menu } from './ui/Menu';
import { Amount } from './ui/Money';
import { SidePanel } from './ui/Overlays';
import SegmentedControl from './ui/SegmentedControl';

const CHART_MODES = [{ id: 'line', label: 'Line' }, { id: 'candle', label: 'Candles' }];
const PRICE_RANGES = [{ id: '91', label: '3M' }, { id: '365', label: '1Y' }, { id: 'all', label: 'All' }];
const DAY_MS = 86_400_000;
const fullDate = (date: string) => parseLocalDate(date.slice(0, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

interface HoldingPanelProps {
  holding: HoldingSummary;
  account?: Account;
  accounts?: Account[];
  toEur?: (amount: number, currency: Currency) => number;
  trades: InvestmentTransaction[];
  grants: Warrant[];
  priceLog: PriceHistoryEntry[];
  onClose: () => void;
  onLogPrice: (entry?: PriceHistoryEntry) => void;
  onDeletePrice: (date: string) => void;
  onTrade: () => void;
  onEditTrade: (trade: InvestmentTransaction) => void;
  onEditGrant: (grant: Warrant) => void;
  /** Share of the portfolio, in percent. */
  weight?: number;
}

/** A holding beside the portfolio (D-025): what it's worth, how it got there, and its logged prices. */
const HoldingPanel: React.FC<HoldingPanelProps> = ({ holding, account, accounts, toEur, trades, grants, priceLog, onClose, onLogPrice, onDeletePrice, onTrade, onEditTrade, onEditGrant, weight }) => {
  const [priceRangeId, setPriceRangeId] = useState('all');
  const [chartMode, setChartMode] = useState('line');
  const [priceLogShown, setPriceLogShown] = useState(12);
  const currency = holding.currency ?? 'EUR';
  const canShowCandles = priceLog.length >= CANDLE_MIN_POINTS;
  const gain = holding.priceUnavailable ? null : holding.currentValue - holding.totalCost;
  const gainPct = gain !== null && holding.totalCost > 0 ? (gain / holding.totalCost) * 100 : null;
  const averageCost = holding.quantity > 0 ? holding.totalCost / holding.quantity : 0;
  const nativeAverageCost = holding.quantity > 0 ? convertCurrency(averageCost, getMainCurrency(), currency) : 0;
  const lastLogged = priceLog[priceLog.length - 1];
  const windowLog = useMemo(() => {
    if (priceRangeId === 'all') return priceLog;
    const since = Date.now() - Number(priceRangeId) * DAY_MS;
    const recent = priceLog.filter(entry => parseLocalDate(entry.date.slice(0, 10)).getTime() >= since);
    return recent.length > 1 ? recent : priceLog.slice(-2);
  }, [priceLog, priceRangeId]);
  const chartData = useMemo(() => windowLog.map(entry => ({ date: parseLocalDate(entry.date.slice(0, 10)), value: entry.price, ...(holding.quantity > 0 && nativeAverageCost > 0 ? { cost: nativeAverageCost } : {}) })), [windowLog, holding.quantity, nativeAverageCost]);
  const tick = useMemo(() => spanTick(chartData), [chartData]);
  const range = useMemo(() => priceRange(windowLog, holding.currentPrice), [windowLog, holding.currentPrice]);
  const markers = useMemo<ChartMarker[]>(() => {
    if (windowLog.length < 2) return [];
    const start = parseLocalDate(windowLog[0].date.slice(0, 10)).getTime();
    const end = parseLocalDate(windowLog[windowLog.length - 1].date.slice(0, 10)).getTime();
    return [
      ...trades.map(trade => ({ trade, buy: trade.type?.toLowerCase() === 'buy' })).map(({ trade, buy }) => ({
        date: parseLocalDate(trade.date.slice(0, 10)),
        title: `${buy ? 'Bought' : 'Sold'} ${trade.quantity.toLocaleString()}`,
        description: `at ${formatCurrency(trade.price, trade.currency ?? 'EUR')}, ${fullDate(trade.date)}`,
        color: buy ? 'var(--money-in)' : 'var(--amber)',
        onClick: () => onEditTrade(trade),
      })),
      ...grants.map(grant => ({
        date: parseLocalDate(grant.grantDate.slice(0, 10)),
        title: `Granted ${grant.quantity.toLocaleString()}`,
        description: fullDate(grant.grantDate),
        color: 'var(--blue)',
        onClick: () => onEditGrant(grant),
      })),
    ].filter(marker => marker.date.getTime() >= start && marker.date.getTime() <= end);
  }, [windowLog, trades, grants, currency, onEditTrade, onEditGrant]);
  const rising = windowLog.length > 1 && windowLog[windowLog.length - 1].price >= windowLog[0].price;
  const lineColor = rising ? 'var(--money-in)' : 'var(--money-out)';
  const holdingSince = useMemo(() => {
    const dates = [...trades.map(trade => trade.date), ...grants.map(grant => grant.grantDate)].filter(Boolean).sort();
    return dates[0];
  }, [trades, grants]);

  const descendingLog = useMemo(() => [...priceLog].reverse(), [priceLog]);
  const todayIso = toLocalISOString(new Date());
  const reportingCurrency = getMainCurrency();
  const quoteInfo = useMemo(() => resolveQuoteOnDate(priceLog, todayIso, { holdingCurrency: currency }), [priceLog, todayIso, currency]);
  const scopedAccounts = useMemo(() => accounts ?? (account ? [account] : []), [accounts, account]);
  const accountById = useMemo(() => new Map(scopedAccounts.map(a => [a.id, a])), [scopedAccounts]);
  const positionReplay = useMemo(() => replayInvestmentPositions({
    accounts: scopedAccounts,
    trades,
    warrants: grants,
    today: todayIso,
    method: 'fifo',
    toEur: toEur ?? (amt => amt),
    currencyOf: () => currency,
    positionGrouping: 'account_and_instrument',
  }), [scopedAccounts, trades, grants, todayIso, toEur, currency]);
  const openLots = useMemo(
    () => positionReplay.positions.flatMap(p => p.lots.filter(l => l.remainingQuantity > 1e-8)),
    [positionReplay.positions]
  );

  const mergedActivity = useMemo(() => {
    const lotsByEventId = new Map<string, AcquisitionLot>();
    for (const pos of positionReplay.positions) {
      for (const lot of pos.lots) lotsByEventId.set(lot.sourceEventId, lot);
    }
    const disposalsByEventId = new Map<string, DisposalRecord>();
    for (const disp of positionReplay.disposals) {
      disposalsByEventId.set(disp.eventId, disp);
    }

    const activityRows = buildInvestmentActivityRows({
      trades,
      warrants: grants,
      accounts: scopedAccounts,
      today: todayIso,
      unresolvedEvents: positionReplay.unresolvedEvents,
      currencyOf: () => currency,
    });

    const matchedLotIds = new Set<string>();
    const fmtQty = (q: number) => q.toLocaleString(undefined, { maximumFractionDigits: 6 });

    type MergedActivityItem = {
      id: string;
      date: string;
      kindLabel: string;
      badgeTone: 'positive' | 'attention' | 'neutral' | 'negative';
      statusLabel?: string;
      statusTone?: 'attention' | 'negative' | 'neutral';
      basisMissing?: boolean;
      primaryText: React.ReactNode;
      lotNote?: string;
      totalAmount: number;
      currency: Currency;
      onEdit?: () => void;
    };

    const items: MergedActivityItem[] = activityRows.map(row => {
      const lot = row.isGrant && row.grant
        ? (lotsByEventId.get(`warrant:${row.grant.id}`) ?? lotsByEventId.get(row.grant.id))
        : lotsByEventId.get(row.id);
      if (lot) matchedLotIds.add(lot.id);
      const disposal = disposalsByEventId.get(row.id);

      let lotNote: string | undefined;
      let basisMissing = false;
      if (lot) {
        if (!lot.basisKnown) basisMissing = true;
        if (lot.remainingQuantity <= 1e-8) {
          lotNote = 'Closed lot';
        } else if (Math.abs(lot.remainingQuantity - lot.originalQuantity) < 1e-8) {
          lotNote = 'Open FIFO lot';
        } else {
          lotNote = `${fmtQty(lot.remainingQuantity)} of ${fmtQty(lot.originalQuantity)} left (FIFO)`;
        }
      } else if (disposal) {
        if (!disposal.basisComplete || disposal.gainReporting === null) {
          basisMissing = true;
          lotNote = 'FIFO basis incomplete';
        } else {
          const g = disposal.gainReporting;
          lotNote = `FIFO ${g >= 0 ? '+' : '−'}${formatCurrency(Math.abs(g), reportingCurrency)}`;
        }
      }

      const cashOnly = row.eventType === 'dividend' || row.eventType === 'interest' || row.eventType === 'fee' || row.eventType === 'withholding';
      const badgeTone: MergedActivityItem['badgeTone'] =
        row.eventType === 'sell' || row.eventType === 'fee' || row.eventType === 'transfer_out' || row.eventType === 'expiry'
          ? 'attention'
          : row.eventType === 'grant' || row.eventType === 'split' || row.eventType === 'reverse_split'
            ? 'neutral'
            : 'positive';

      return {
        id: row.id,
        date: row.date,
        kindLabel: row.kindLabel,
        badgeTone,
        statusLabel: row.status !== 'booked' ? row.status : undefined,
        statusTone: row.status === 'unresolved' ? 'negative' : row.status === 'pending' || row.status === 'future' ? 'attention' : 'neutral',
        basisMissing,
        primaryText: cashOnly
          ? <>Cash <Amount value={row.netNative} currency={row.currency} /></>
          : <>{fmtQty(row.quantity)} at <Amount value={row.price} currency={row.currency} /></>,
        lotNote,
        totalAmount: cashOnly ? row.netNative : row.grossNative,
        currency: row.currency,
        onEdit: row.trade
          ? () => onEditTrade(row.trade!)
          : row.grant
            ? () => onEditGrant(row.grant!)
            : undefined,
      };
    });

    // Include any opening-position (or unmatched) lots so no lot is hidden
    for (const pos of positionReplay.positions) {
      for (const lot of pos.lots) {
        if (matchedLotIds.has(lot.id)) continue;
        const closed = lot.remainingQuantity <= 1e-8;
        const lotNote = closed
          ? 'Closed lot'
          : Math.abs(lot.remainingQuantity - lot.originalQuantity) < 1e-8
            ? 'Open FIFO lot'
            : `${fmtQty(lot.remainingQuantity)} of ${fmtQty(lot.originalQuantity)} left (FIFO)`;
        items.push({
          id: lot.id,
          date: lot.acquiredDate,
          kindLabel: 'Opening',
          badgeTone: 'neutral',
          basisMissing: !lot.basisKnown,
          primaryText: <>{fmtQty(lot.originalQuantity)} at <Amount value={lot.unitCostNative} currency={lot.nativeCurrency} /></>,
          lotNote,
          totalAmount: lot.originalQuantity * lot.unitCostNative,
          currency: lot.nativeCurrency,
        });
      }
    }

    return items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [positionReplay, trades, grants, scopedAccounts, todayIso, currency, reportingCurrency, onEditTrade, onEditGrant]);
  const symbolIncome = useMemo(
    () => summarizeInvestmentIncome({ transactions: trades, reportingCurrency: getMainCurrency(), asOfDate: todayIso }),
    [trades, todayIso]
  );

  return (
    <SidePanel
      isOpen
      onClose={onClose}
      width={640}
      title={holding.name || holding.symbol}
      description={[holding.symbol, holding.type === 'Warrant' ? 'Warrant' : formatHoldingType(account?.subType || holding.subType), account?.financialInstitution].filter(Boolean).join(', ')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={() => onLogPrice()}>Log a price</Button>
          <Button onPress={onTrade}>Trade</Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-lg)] border border-line/60 bg-surface/40 p-4">
        <div>
          <dt className="type-label text-muted">Value</dt>
          <dd className="type-figure-lg mt-0.5 text-ink"><Amount value={holding.currentValue} currency={getMainCurrency()} /></dd>
        </div>
        <div>
          <dt className="type-label text-muted">Total return</dt>
          <dd className="type-figure-lg mt-0.5 text-ink">
            {gain === null ? (
              <span className="type-body text-muted">No price yet</span>
            ) : (
              <span className="flex flex-wrap items-center gap-2">
                <span className={gain >= 0 ? 'text-money-in' : 'text-money-out'}><Amount value={gain} currency={getMainCurrency()} tone="flow" /></span>
                {gainPct !== null && <Badge tone={gain >= 0 ? 'positive' : 'negative'}>{gainPct >= 0 ? '+' : '−'}{Math.abs(gainPct).toFixed(1)}%</Badge>}
              </span>
            )}
          </dd>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
        <div><dt className="type-label text-muted">Average cost</dt><dd className="type-figure-row text-ink"><Amount value={averageCost} currency={getMainCurrency()} /></dd></div>
        <div>
          <dt className="type-label text-muted">Market price</dt>
          <dd className="type-figure-row flex items-center gap-1.5 text-ink">
            <Amount value={holding.currentPrice} currency={currency} />
            {quoteInfo.locked && <Badge tone="neutral">Locked</Badge>}
            {quoteInfo.status === 'stale' && <Badge tone="attention">Stale</Badge>}
            {quoteInfo.status === 'zero_valued' && <Badge tone="neutral">Zero valued</Badge>}
          </dd>
          {lastLogged && <dd className="type-caption text-muted">Logged {fullDate(lastLogged.date)}</dd>}
        </div>
        <div><dt className="type-label text-muted">Units</dt><dd className="type-figure-row text-ink">{holding.quantity.toLocaleString(undefined, { maximumFractionDigits: 6 })}</dd></div>
        <div><dt className="type-label text-muted">Cost</dt><dd className="type-figure-row text-ink"><Amount value={holding.totalCost} currency={getMainCurrency()} /></dd></div>
        {weight !== undefined && (
          <div>
            <dt className="type-label text-muted">Share of portfolio</dt>
            <dd className="type-figure-row text-ink">{weight.toFixed(1)}%</dd>
            <dd className="mt-1 w-28"><ShareBar value={weight} label="Share of portfolio" /></dd>
          </div>
        )}
        {holdingSince && <div><dt className="type-label text-muted">Held since</dt><dd className="type-figure-row text-ink">{fullDate(holdingSince)}</dd></div>}
      </dl>

      <section aria-label="Price" className="mt-5 border-t border-line pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="type-card-title text-ink">Price</h3>
          <div className="flex flex-wrap gap-2">
            {chartMode === 'line' && priceLog.length > 2 && <SegmentedControl items={PRICE_RANGES} activeId={priceRangeId} onChange={setPriceRangeId} />}
            {canShowCandles && <SegmentedControl items={CHART_MODES} activeId={chartMode} onChange={setChartMode} />}
          </div>
        </div>
        {priceLog.length < 2 ? (
          <p className="type-body text-muted">Log at least two prices to see a chart.</p>
        ) : chartMode === 'candle' && canShowCandles ? (
          <>
            <InvestmentCandlestickChart currentValue={holding.currentPrice} costBasis={holding.quantity > 0 ? nativeAverageCost : undefined} priceHistory={priceLog} currency={currency} />
            <p className="type-caption mt-1 text-muted">Candles come from the prices logged in each period, not from market trading data.</p>
          </>
        ) : (
          <>
            <LineChart data={chartData} xDataKey="date" revealSignature={`${priceRangeId}-${chartData.length}`} yDomainTween fitYDomain aspectRatio="" className="h-[240px] w-full" margin={{ top: 16, right: 12, bottom: 24, left: 48 }}>
              <Grid horizontal numTicksRows={4} stroke="var(--line)" />
              <SpotlightIndicator seriesKey="value" color={lineColor} />
              <HorizonArea seriesKey="value" color={lineColor} curve={curveNatural} />
              <XAxis numTicks={4} tickMode="domain" tickFormatter={tick} />
              <YAxis numTicks={4} tickFormatter={fitTick} />
              {'cost' in (chartData[0] ?? {}) && <Line dataKey="cost" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="5,5" curve={curveNatural} fadeEdges={false} />}
              <Line dataKey="value" stroke={lineColor} strokeWidth={2.25} curve={curveNatural} fadeEdges={false} />
              <LineSeriesTerminalMarker dataKey="value" stroke={lineColor} fill={lineColor} />
              {markers.length > 0 && <ChartMarkers items={markers} size={20} />}
              <ChartTooltip
                rows={point => [
                  { color: lineColor, label: 'Price', value: formatCurrency(Number(point.value) || 0, currency) },
                  ...(typeof point.cost === 'number' ? [{ color: 'var(--muted)', label: 'Your average cost', value: formatCurrency(point.cost, currency) }] : []),
                ]}
              />
            </LineChart>
            <Legend
              className="mt-2"
              items={[
                { label: 'Price', color: lineColor },
                ...('cost' in (chartData[0] ?? {}) ? [{ label: 'Average cost', color: 'var(--muted)', dashed: true }] : []),
                ...(markers.length ? [{ label: 'Trades', color: 'var(--amber)', dashed: true }] : []),
              ]}
            />
          </>
        )}
        {range && (
          <div className="mt-4 rounded-[var(--radius-lg)] border border-line/60 bg-inset/50 p-3">
            <div className="type-caption flex justify-between text-muted">
              <span>Low <span className="tabular-nums font-medium text-ink"><Amount value={range.low} currency={currency} /></span></span>
              <span>High <span className="tabular-nums font-medium text-ink"><Amount value={range.high} currency={currency} /></span></span>
            </div>
            <div className="relative mt-2.5 h-1.5 rounded-full bg-line-strong overflow-visible">
              <div className="h-full rounded-full bg-primary/40" style={{ width: `${Math.min(100, Math.max(0, range.position))}%` }} />
              <span
                aria-hidden="true"
                className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-ink shadow-sm transition-transform hover:scale-125"
                style={{ left: `${Math.min(100, Math.max(0, range.position))}%` }}
              />
            </div>
            <p className="type-caption mt-2 text-muted">Now {Math.round(range.position)}% of the way from the low to the high in this range.</p>
          </div>
        )}
      </section>

      <section aria-label="Activity and lots" className="mt-5 border-t border-line pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="type-card-title text-ink">Activity & lots</h3>
            {mergedActivity.length > 0 && <span className="type-caption text-muted">({mergedActivity.length})</span>}
          </div>
          <div className="flex items-center gap-3">
            {openLots.length > 0 && (
              <span className="type-caption text-muted">{openLots.length} open FIFO</span>
            )}
            <Button variant="ghost" size="sm" icon="add-01" onPress={onTrade}>Add trade</Button>
          </div>
        </div>
        {mergedActivity.length === 0 ? <p className="type-body mt-1 text-muted">No trades or open lots yet.</p> : (
          <ul className="mt-1 divide-y divide-line">
            {mergedActivity.map(item => (
              <li key={item.id} className="flex min-h-12 items-center gap-2 py-1.5">
                <div className="flex shrink-0 items-center gap-1">
                  <Badge tone={item.badgeTone}>{item.kindLabel}</Badge>
                  {item.statusLabel && <Badge tone={item.statusTone ?? 'neutral'}>{item.statusLabel}</Badge>}
                  {item.basisMissing && <Badge tone="attention">Basis unknown</Badge>}
                </div>
                <span className="min-w-0 flex-1">
                  <span className="type-body block truncate text-ink">{item.primaryText}</span>
                  <span className="type-caption block text-muted">
                    {fullDate(item.date)}{item.lotNote ? ` · ${item.lotNote}` : ''}
                  </span>
                </span>
                <span className="type-figure-row shrink-0 text-ink"><Amount value={item.totalAmount} currency={item.currency} /></span>
                {item.onEdit && (
                  <IconButton icon="pencil-edit-02" label={`Edit ${item.kindLabel.toLowerCase()} from ${fullDate(item.date)}`} tooltipPlacement="left" onPress={item.onEdit} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {positionReplay.positions.filter(p => p.quantity > 1e-8).length > 1 && (
        <section aria-label="Positions by account" className="mt-5 border-t border-line pt-4">
          <h3 className="type-card-title mb-2 text-ink">Positions by account</h3>
          <ul className="divide-y divide-line">
            {positionReplay.positions.filter(p => p.quantity > 1e-8).map(pos => {
              const acc = pos.accountId ? accountById.get(pos.accountId) : undefined;
              return (
                <li key={pos.positionKey} className="flex min-h-10 items-center justify-between gap-2 py-1">
                  <span className="type-body text-ink">{acc?.name ?? acc?.financialInstitution ?? 'Unassigned account'}</span>
                  <span className="type-caption text-muted tabular-nums">
                    {pos.quantity.toLocaleString(undefined, { maximumFractionDigits: 6 })} units · cost <Amount value={pos.totalCostReporting} currency={getMainCurrency()} />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(symbolIncome.grossDividendsReporting > 0 || symbolIncome.reinvestedIncomeReporting > 0 || symbolIncome.feesReporting > 0 || symbolIncome.withholdingReporting > 0) && (
        <section aria-label="Income and fees" className="mt-5 border-t border-line pt-4">
          <h3 className="type-card-title mb-2 text-ink">Income & fees</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <div><dt className="type-caption text-muted">Gross dividends</dt><dd className="type-figure-row text-ink"><Amount value={symbolIncome.grossDividendsReporting} currency={getMainCurrency()} /></dd></div>
            <div><dt className="type-caption text-muted">Withholding tax</dt><dd className="type-figure-row text-ink"><Amount value={symbolIncome.withholdingReporting} currency={getMainCurrency()} /></dd></div>
            <div><dt className="type-caption text-muted">Net cash received</dt><dd className="type-figure-row text-money-in"><Amount value={symbolIncome.netCashDividendsReporting} currency={getMainCurrency()} /></dd></div>
            <div><dt className="type-caption text-muted">Reinvested / fees</dt><dd className="type-figure-row text-ink"><Amount value={symbolIncome.reinvestedIncomeReporting} currency={getMainCurrency()} /> / <Amount value={symbolIncome.feesReporting} currency={getMainCurrency()} /></dd></div>
          </dl>
        </section>
      )}

      <section aria-label="Price log" className="mt-5 border-t border-line pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="type-card-title text-ink">Price log</h3>
            {descendingLog.length > 0 && <span className="type-caption text-muted">({descendingLog.length})</span>}
          </div>
          <Button variant="ghost" size="sm" icon="add-01" onPress={() => onLogPrice()}>Log price</Button>
        </div>
        {descendingLog.length === 0 ? <p className="type-body mt-1 text-muted">No prices logged yet.</p> : (
          <>
            <ul className="mt-1 divide-y divide-line">
              {descendingLog.slice(0, priceLogShown).map(entry => (
                <li key={entry.date} className="flex min-h-11 items-center gap-2">
                  <span className="type-body min-w-0 flex-1 text-ink">{fullDate(entry.date)}</span>
                  <span className="type-figure-row shrink-0 text-ink"><Amount value={entry.price} currency={currency} /></span>
                  <Menu
                    title={fullDate(entry.date)}
                    trigger={<IconButton icon="more-horizontal" label={`Actions for ${fullDate(entry.date)}`} tooltipPlacement="left" />}
                    items={[
                      { id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onAction: () => onLogPrice(entry) },
                      { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => onDeletePrice(entry.date) },
                    ]}
                  />
                </li>
              ))}
            </ul>
            {descendingLog.length > 12 && (
              <div className="mt-3 flex items-center justify-between border-t border-line/40 pt-2">
                <span className="type-caption text-muted">
                  Showing {Math.min(priceLogShown, descendingLog.length)} of {descendingLog.length}
                </span>
                <div className="flex gap-2">
                  {priceLogShown < descendingLog.length ? (
                    <Button variant="ghost" size="sm" onPress={() => setPriceLogShown(c => Math.min(c + 24, descendingLog.length))}>
                      Show more ({descendingLog.length - priceLogShown})
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" onPress={() => setPriceLogShown(12)}>
                      Show less
                    </Button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </SidePanel>
  );
};

export default HoldingPanel;
