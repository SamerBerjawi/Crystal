import React, { useState } from 'react';
import { formatCurrency, getMainCurrency } from '../utils';
import type { AccountingBridge } from '../utils/forecastModel';
import type { ForecastWaterfallSummary, WaterfallStep } from '../utils/forecastCommandModel';
import { cn } from '../lib/utils';
import { Badge } from './ui/Display';
import { Amount } from './ui/Money';
import Icon from './ui/Icon';

interface ForecastWaterfallProps {
  waterfall: ForecastWaterfallSummary;
  bridge?: AccountingBridge;
  peakInTransit?: number;
  hasMissingRates?: boolean;
}

const BAR_BG: Record<WaterfallStep['kind'], string> = {
  opening: 'bg-ink/80',
  in: 'bg-money-in',
  out: 'bg-money-out/90',
  subtotal: 'bg-primary',
  valuation: 'bg-[var(--chart-4)]/80',
  closing: 'bg-[var(--chart-1)]',
};

const LABEL_TONE: Record<WaterfallStep['kind'], string> = {
  opening: 'text-ink',
  in: 'text-money-in',
  out: 'text-money-out',
  subtotal: 'text-ink',
  valuation: 'text-ink',
  closing: 'text-ink',
};

const compactAmount = (value: number, currency: ReturnType<typeof getMainCurrency>, showPlus: boolean) => {
  const abs = Math.abs(value);
  const formatted = formatCurrency(value, currency);
  if (abs === 0) return formatted;
  return showPlus && value > 0 ? `+${formatted}` : formatted;
};

/**
 * Slim CSS Cash-Flow & Valuation Waterfall:
 * Opening + expected inflows − outflows = closing cash (+ non-cash valuation = closing total).
 * Uses fixed-width HTML bars and crisp text labels so nothing scales into oversized blocks on wide screens.
 */
const ForecastWaterfall: React.FC<ForecastWaterfallProps> = ({
  waterfall,
  bridge,
  peakInTransit = 0,
  hasMissingRates,
}) => {
  const [bridgeOpen, setBridgeOpen] = useState(false);
  const mainCurrency = getMainCurrency();

  const rawValues = waterfall.steps.flatMap(step => [0, step.startY, step.endY]);
  const fullMin = Math.min(...rawValues);
  const fullMax = Math.max(...rawValues);
  const fullSpan = Math.max(1, fullMax - fullMin);

  // Hide tiny valuation slivers (< 1% of chart span) and the duplicate Closing total bar from the visual plot;
  // they are still shown cleanly in the footer chip and Accounting bridge disclosure.
  const hasVisibleValuation = Math.abs(waterfall.valuation) / fullSpan >= 0.01;
  const visibleSteps = hasVisibleValuation
    ? waterfall.steps
    : waterfall.steps.filter(step => step.kind !== 'valuation' && step.kind !== 'closing');

  const plotValues = visibleSteps.flatMap(step => [0, step.startY, step.endY]);
  const minVal = Math.min(...plotValues);
  const maxVal = Math.max(...plotValues);
  const span = Math.max(1, maxVal - minVal);
  const pct = (val: number) => ((val - minVal) / span) * 100;
  const zeroPct = pct(0);

  const hasNonZeroValuation = Math.abs(waterfall.valuation) >= 0.005;
  const hasGoalReserves = Math.abs(waterfall.reservedCash) >= 0.005;
  const hasInternalTransfers = Math.abs(waterfall.internalTransferVolume) >= 0.005;
  const hasAvailableCredit = Math.abs(waterfall.availableCredit) >= 0.005;
  const hasAnyChip = hasGoalReserves || hasInternalTransfers || hasAvailableCredit || (!hasVisibleValuation && hasNonZeroValuation);

  return (
    <section aria-label="Cash flow waterfall" className="surface-card flex flex-col rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="type-card-title text-ink">Cash-flow waterfall</h2>
          <p className="type-caption text-muted">
            Opening + inflows − outflows = closing cash{hasVisibleValuation ? ' (+ valuation = closing total)' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={waterfall.reconcilesExact ? 'positive' : 'attention'}>
            {waterfall.reconcilesExact ? 'Reconciled' : 'Check rounding'}
          </Badge>
          {hasMissingRates && <Badge tone="attention">Partial FX rates</Badge>}
        </div>
      </div>

      {/* Slim CSS waterfall bars */}
      <div className="mt-5 overflow-x-auto pt-6">
        <div className={cn(visibleSteps.length > 4 ? 'min-w-[420px]' : 'min-w-[280px]')}>
          <div
            className="relative grid h-[152px] gap-2"
            style={{ gridTemplateColumns: `repeat(${visibleSteps.length}, minmax(0, 1fr))` }}
            role="img"
            aria-label={`Cash flow waterfall from opening ${formatCurrency(waterfall.openingCash, mainCurrency)} to closing cash ${formatCurrency(waterfall.closingCash, mainCurrency)}`}
          >
            {/* Zero baseline */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 border-t border-line-strong"
              style={{ bottom: `${zeroPct}%` }}
            />

            {visibleSteps.map((step, index) => {
              const low = Math.min(step.startY, step.endY);
              const high = Math.max(step.startY, step.endY);
              const bottomPct = pct(low);
              const heightPct = Math.max(0, pct(high) - bottomPct);
              const nextStep = visibleSteps[index + 1];
              const isResetAnchor = step.kind === 'opening' || step.kind === 'subtotal' || step.kind === 'closing';
              const valueLabel = compactAmount(step.amount, mainCurrency, !isResetAnchor);
              const connectorPct = pct(step.endY);

              return (
                <div key={step.id} className="relative h-full">
                  {nextStep && nextStep.kind !== 'subtotal' && nextStep.kind !== 'closing' && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute hidden border-t border-dashed border-line-strong sm:block"
                      style={{
                        bottom: `${connectorPct}%`,
                        left: 'calc(50% + 18px)',
                        right: 'calc(-50% + 10px)',
                      }}
                    />
                  )}
                  <div
                    className="absolute inset-x-0 flex flex-col items-center justify-end"
                    style={{ bottom: `${bottomPct}%`, height: `${heightPct}%`, minHeight: 4 }}
                  >
                    <span
                      className={cn(
                        'privacy-blur pointer-events-none absolute bottom-full mb-1.5 whitespace-nowrap text-[11px] font-semibold tabular-nums',
                        LABEL_TONE[step.kind],
                      )}
                    >
                      {valueLabel}
                    </span>
                    <div
                      className={cn(
                        'w-8 max-w-full flex-1 rounded-[6px] sm:w-9',
                        BAR_BG[step.kind],
                      )}
                      style={{ minHeight: 4 }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Step labels */}
          <div
            className="mt-2.5 grid gap-2 border-t border-line pt-2 text-center"
            style={{ gridTemplateColumns: `repeat(${visibleSteps.length}, minmax(0, 1fr))` }}
          >
            {visibleSteps.map(step => (
              <span key={step.id} className="type-caption truncate font-medium text-muted">
                {step.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Non-zero disclosure chips + Accounting bridge toggle */}
      {(hasAnyChip || bridge) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {hasGoalReserves && (
              <span className="type-caption inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-inset/50 px-2 py-1 text-muted">
                Goal reserves <strong className="privacy-blur font-semibold tabular-nums text-ink">{formatCurrency(waterfall.reservedCash, mainCurrency)}</strong>
              </span>
            )}
            {hasInternalTransfers && (
              <span className="type-caption inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-inset/50 px-2 py-1 text-muted">
                Internal transfers <strong className="privacy-blur font-semibold tabular-nums text-ink">{formatCurrency(waterfall.internalTransferVolume, mainCurrency)}</strong>
              </span>
            )}
            {!hasVisibleValuation && hasNonZeroValuation && (
              <span className="type-caption inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-inset/50 px-2 py-1 text-muted">
                Valuation <strong className="privacy-blur font-semibold tabular-nums text-ink">{compactAmount(waterfall.valuation, mainCurrency, true)}</strong>
              </span>
            )}
            {hasAvailableCredit && (
              <span className="type-caption inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-inset/50 px-2 py-1 text-muted">
                Available credit <strong className="privacy-blur font-semibold tabular-nums text-ink">{formatCurrency(waterfall.availableCredit, mainCurrency)}</strong>
              </span>
            )}
          </div>

          {bridge && (
            <button
              type="button"
              onClick={() => setBridgeOpen(open => !open)}
              aria-expanded={bridgeOpen}
              className="type-caption inline-flex cursor-pointer items-center gap-1 font-medium text-primary hover:underline"
            >
              <span>Accounting bridge</span>
              <Icon name={bridgeOpen ? 'arrow-up-01' : 'arrow-down-01'} size={14} />
            </button>
          )}
        </div>
      )}

      {/* Collapsible accounting bridge (replaces standalone sidebar card) */}
      {bridge && bridgeOpen && (
        <dl className="mt-3 space-y-1.5 border-t border-line pt-3">
          <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Opening cash</dt><dd className="type-caption font-medium tabular-nums text-ink"><Amount value={bridge.openingTotal} currency={mainCurrency} /></dd></div>
          <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Net cash flow</dt><dd className="type-caption font-medium tabular-nums text-ink"><Amount value={bridge.netCash} currency={mainCurrency} tone="flow" /></dd></div>
          {bridge.creditedInterest > 0 && (
            <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Includes credited interest</dt><dd className="type-caption tabular-nums text-muted"><Amount value={bridge.creditedInterest} currency={mainCurrency} /></dd></div>
          )}
          {bridge.transferFees > 0 && (
            <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Transfer fees</dt><dd className="type-caption tabular-nums text-money-out"><Amount value={-bridge.transferFees} currency={mainCurrency} tone="flow" /></dd></div>
          )}
          <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-caption font-semibold text-ink">Closing cash</dt><dd className="type-caption font-semibold tabular-nums text-ink"><Amount value={bridge.closingCash} currency={mainCurrency} /></dd></div>
          {bridge.reservedCash > 0 && (
            <>
              <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Reserved cash</dt><dd className="type-caption tabular-nums text-attention-text"><Amount value={bridge.reservedCash} currency={mainCurrency} /></dd></div>
              <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Discretionary cash</dt><dd className="type-caption tabular-nums text-ink"><Amount value={bridge.discretionaryCash} currency={mainCurrency} /></dd></div>
            </>
          )}
          {(bridge.accruedInterest !== 0 || bridge.marketValuation !== 0) && (
            <>
              {bridge.accruedInterest !== 0 && (
                <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Accrued APY interest</dt><dd className="type-caption tabular-nums text-ink"><Amount value={bridge.accruedInterest} currency={mainCurrency} tone="flow" /></dd></div>
              )}
              {bridge.marketValuation !== 0 && (
                <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Market valuation</dt><dd className="type-caption tabular-nums text-ink"><Amount value={bridge.marketValuation} currency={mainCurrency} tone="flow" /></dd></div>
              )}
              <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-caption font-semibold text-ink">Closing total</dt><dd className="type-caption font-semibold tabular-nums text-ink"><Amount value={bridge.closingTotal} currency={mainCurrency} /></dd></div>
            </>
          )}
          {(peakInTransit > 0 || bridge.inTransitStart > 0 || bridge.inTransitEnd > 0) && (
            <div className="flex justify-between gap-3"><dt className="type-caption text-muted">Funds in transit (peak)</dt><dd className="type-caption tabular-nums text-attention-text"><Amount value={peakInTransit} currency={mainCurrency} /></dd></div>
          )}
          {bridge.unassigned !== 0 && (
            <div className="flex justify-between gap-3"><dt className="type-caption text-attention-text">Unassigned exposure</dt><dd className="type-caption tabular-nums text-attention-text"><Amount value={bridge.unassigned} currency={mainCurrency} tone="flow" /></dd></div>
          )}
          {bridge.availableCredit > 0 && (
            <div className="flex justify-between gap-3 border-t border-line pt-1.5"><dt className="type-caption text-muted">Available credit (not cash)</dt><dd className="type-caption tabular-nums text-muted"><Amount value={bridge.availableCredit} currency={mainCurrency} /></dd></div>
          )}
        </dl>
      )}

      {waterfall.unassignedExposure !== 0 && (
        <p className="type-caption mt-2.5 text-attention-text">
          Includes <Amount value={waterfall.unassignedExposure} currency={mainCurrency} tone="flow" /> in unassigned cash exposure without an owning account.
        </p>
      )}
    </section>
  );
};

export default ForecastWaterfall;
