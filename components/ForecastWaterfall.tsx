import React from 'react';
import { formatCurrency, getMainCurrency } from '../utils';
import type { ForecastWaterfallSummary, WaterfallStep } from '../utils/forecastCommandModel';
import { cn } from '../lib/utils';
import { Badge } from './ui/Display';
import { Amount } from './ui/Money';

interface ForecastWaterfallProps {
  waterfall: ForecastWaterfallSummary;
  hasMissingRates?: boolean;
}

const STEP_COLOUR: Record<WaterfallStep['kind'], string> = {
  opening: 'var(--ink)',
  in: 'var(--money-in)',
  out: 'var(--money-out)',
  subtotal: 'var(--primary)',
  valuation: 'var(--chart-4)',
  closing: 'var(--chart-1)',
};

/**
 * Reconciled Cash-Flow & Valuation Waterfall (P5-02):
 * Opening + Net Cash Flow = Closing Cash (+ Non-Cash Valuation = Closing Total).
 */
const ForecastWaterfall: React.FC<ForecastWaterfallProps> = ({ waterfall, hasMissingRates }) => {
  const mainCurrency = getMainCurrency();
  const { steps } = waterfall;

  const allValues = steps.flatMap(step => [0, step.startY, step.endY]);
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(1, rawMax - rawMin);

  const chartHeight = 148;
  const topPad = 24;
  const bottomPad = 22;
  const plotHeight = chartHeight - topPad - bottomPad;
  const yOf = (val: number) => topPad + ((rawMax - val) / span) * plotHeight;
  const zeroY = yOf(0);

  return (
    <section aria-label="Cash flow waterfall" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="type-card-title text-ink">Cash-flow waterfall</h2>
          <p className="type-caption text-muted">
            Opening + expected inflows − outflows = closing cash{waterfall.valuation !== 0 ? ' (+ non-cash valuation = closing total)' : ''}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={waterfall.reconcilesExact ? 'positive' : 'attention'}>
            {waterfall.reconcilesExact ? 'Reconciled' : 'Check rounding'}
          </Badge>
          {hasMissingRates && <Badge tone="attention">Partial FX rates</Badge>}
        </div>
      </div>

      {/* Visual waterfall bridge */}
      <div className="mt-4 overflow-x-auto">
        <div className="min-w-[460px]">
          <svg
            viewBox={`0 0 ${Math.max(460, steps.length * 104)} ${chartHeight + 28}`}
            className="w-full"
            role="img"
            aria-label={`Cash flow waterfall from opening ${formatCurrency(waterfall.openingCash, mainCurrency)} to closing cash ${formatCurrency(waterfall.closingCash, mainCurrency)}`}
          >
            {/* Zero baseline */}
            <line x1={12} x2={Math.max(460, steps.length * 104) - 12} y1={zeroY} y2={zeroY} stroke="var(--line-strong)" strokeWidth={1} />

            {steps.map((step, index) => {
              const colW = Math.max(460, steps.length * 104) / steps.length;
              const cx = colW * index + colW / 2;
              const barW = Math.min(54, colW * 0.52);
              const y1 = yOf(step.startY);
              const y2 = yOf(step.endY);
              const top = Math.min(y1, y2);
              const barH = Math.max(3, Math.abs(y2 - y1));
              const fill = STEP_COLOUR[step.kind];
              const nextStep = steps[index + 1];
              const isResetAnchor = step.kind === 'opening' || step.kind === 'subtotal' || step.kind === 'closing';
              const valueLabel = `${step.amount >= 0 && !isResetAnchor ? '+' : ''}${formatCurrency(step.amount, mainCurrency)}`;

              return (
                <g key={step.id}>
                  {/* Connector line to next step */}
                  {nextStep && nextStep.kind !== 'subtotal' && nextStep.kind !== 'closing' && (
                    <line
                      x1={cx + barW / 2}
                      x2={colW * (index + 1) + colW / 2 - barW / 2}
                      y1={y2}
                      y2={y2}
                      stroke="var(--line-strong)"
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                  )}
                  <rect
                    x={cx - barW / 2}
                    y={top}
                    width={barW}
                    height={barH}
                    rx={6}
                    fill={fill}
                    fillOpacity={step.kind === 'valuation' ? 0.72 : 0.92}
                  />
                  <text
                    x={cx}
                    y={Math.max(12, top - 6)}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={700}
                    fill="var(--ink)"
                    className="privacy-blur tabular-nums"
                  >
                    {valueLabel}
                  </text>
                  <text
                    x={cx}
                    y={chartHeight + 16}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={600}
                    fill="var(--muted)"
                  >
                    {step.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Classification disclosures (strict cash vs reserve vs internal vs credit) */}
      <dl className="mt-4 grid grid-cols-2 gap-2.5 border-t border-line pt-3 sm:grid-cols-4">
        <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2">
          <dt className="type-caption text-muted">Discretionary closing</dt>
          <dd className={cn('type-figure-row', waterfall.discretionaryCash < 0 ? 'text-money-out' : 'text-ink')}>
            <Amount value={waterfall.discretionaryCash} currency={mainCurrency} />
          </dd>
        </div>
        <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2">
          <dt className="type-caption text-muted">Goal reserves (earmarked)</dt>
          <dd className="type-figure-row text-attention-text">
            <Amount value={waterfall.reservedCash} currency={mainCurrency} />
          </dd>
        </div>
        <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2">
          <dt className="type-caption text-muted">Internal transfers (net 0)</dt>
          <dd className="type-figure-row text-ink">
            <Amount value={waterfall.internalTransferVolume} currency={mainCurrency} />
          </dd>
        </div>
        <div className="rounded-[var(--radius-md)] bg-inset/50 px-3 py-2">
          <dt className="type-caption text-muted">Available credit (not cash)</dt>
          <dd className="type-figure-row text-muted">
            <Amount value={waterfall.availableCredit} currency={mainCurrency} />
          </dd>
        </div>
      </dl>

      {waterfall.unassignedExposure !== 0 && (
        <p className="type-caption mt-2.5 text-attention-text">
          Includes <Amount value={waterfall.unassignedExposure} currency={mainCurrency} tone="flow" /> in unassigned cash exposure without an owning account.
        </p>
      )}
    </section>
  );
};

export default ForecastWaterfall;
