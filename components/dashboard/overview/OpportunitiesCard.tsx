import React from 'react';
import type { Page } from '../../../types';
import type { OpportunityConfidence, OpportunityItem } from '../../../utils/opportunitiesModel';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

export interface OpportunitiesCardProps {
  items: OpportunityItem[];
  onNavigate: (page: Page) => void;
  onInspect: (selectedId?: string) => void;
  size?: 's' | 'm' | 'l';
}

const CONF_META: Record<
  OpportunityConfidence,
  { label: string; dot: string; badgeClass: string; textClass: string }
> = {
  high: {
    label: 'High confidence',
    dot: '#34D399',
    badgeClass: 'bg-emerald-400/20 text-emerald-200',
    textClass: 'text-emerald-300',
  },
  medium: {
    label: 'Medium',
    dot: '#FBBF24',
    badgeClass: 'bg-amber-400/20 text-amber-200',
    textClass: 'text-amber-300',
  },
  low: {
    label: 'Low',
    dot: '#94A3B8',
    badgeClass: 'bg-white/14 text-white/80',
    textClass: 'text-white/75',
  },
};

/** Locked Widget #7 · Opportunities (B1 · Midnight Forest Spotlight). */
export const OpportunitiesCard: React.FC<OpportunitiesCardProps> = ({
  items,
  onNavigate,
  onInspect,
}) => {
  const box = useWidgetBox();
  const isStacked = box.width > 0 && box.width < 520;

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: '#07110E',
    backgroundImage:
      'radial-gradient(ellipse 65% 80% at 15% 20%, rgba(52,211,153,0.22) 0%, transparent 55%)',
    boxShadow:
      '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(110,231,183,0.18)',
  };

  if (items.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Opportunities: all optimised"
        className="di-dark group flex h-full w-full cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-[30px] p-6 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        style={surfaceStyle}
      >
        <div>
          <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-emerald-300/80">
            Opportunities
          </p>
          <p className="mt-1 text-xl font-extrabold tracking-tight text-emerald-300">
            All optimised
          </p>
          <p className="mt-1 max-w-[40ch] text-xs text-white/65">
            No idle cash, duplicate subscriptions, or debt savings detected right now.
          </p>
        </div>
        <span
          aria-hidden="true"
          className="shrink-0 text-white/60 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  const top = items[0];
  const rest = items.slice(1);
  const topConf = CONF_META[top.confidence];
  const rowCap = box.height > 0 ? Math.max(2, Math.floor((box.height - 72) / 56)) : 3;
  const visibleRest = rest.slice(0, rowCap);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onInspect()}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect();
        }
      }}
      aria-label={`Opportunities, ${items.length} active. Top move: ${top.title}. Open inspector.`}
      className={cn(
        'di-dark group grid h-full w-full cursor-pointer items-stretch overflow-hidden rounded-[30px] p-5 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
        rest.length === 0
          ? 'grid-cols-1'
          : isStacked
            ? 'grid-cols-1 gap-3.5'
            : 'grid-cols-1 gap-5 md:grid-cols-[minmax(0,1.02fr)_minmax(0,1.25fr)]'
      )}
      style={surfaceStyle}
    >
      {/* Top Move Spotlight Pod */}
      <div className="flex min-w-0 flex-col justify-between gap-3 rounded-[22px] border border-emerald-400/25 bg-emerald-400/[0.12] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-emerald-200/85">
            Top move
          </span>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10.5px] font-bold',
                topConf.badgeClass
              )}
            >
              {topConf.label}
            </span>
            {rest.length === 0 && (
              <span
                aria-hidden="true"
                className="text-white/65 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
              >
                <Icon name="ChevronRight" size={16} />
              </span>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <div className="tabular-nums text-[clamp(1.5rem,2.4vw,2rem)] font-extrabold leading-none tracking-tight text-white">
            {top.impactLabel}
          </div>
          <p className="mt-1.5 truncate text-[15px] font-bold text-white">{top.title}</p>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-white/72">{top.why}</p>
        </div>

        <div>
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              onNavigate(top.page);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#07110E] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
          >
            Open {top.actionLabel} ›
          </button>
        </div>
      </div>

      {/* Right Queue */}
      {rest.length > 0 && (
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-white/55">
              Next {rest.length} opportunit{rest.length === 1 ? 'y' : 'ies'}
            </span>
            <span
              aria-hidden="true"
              className="text-white/55 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
            >
              <Icon name="ChevronRight" size={16} />
            </span>
          </div>
          <ul className="no-scrollbar flex min-h-0 flex-1 flex-col divide-y divide-white/[0.08] overflow-y-auto">
            {visibleRest.map(item => {
              const meta = CONF_META[item.confidence];
              return (
                <li key={item.id} className="py-2.5 first:pt-1.5 last:pb-0">
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onInspect(item.id);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[12px] text-left transition-opacity hover:opacity-85"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-[7px] shrink-0 rounded-full"
                          style={{ backgroundColor: meta.dot }}
                        />
                        <span className="truncate text-[13px] font-bold text-white">
                          {item.title}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate pl-[15px] text-[11px] text-white/60">
                        {item.why}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 whitespace-nowrap text-xs font-extrabold tabular-nums',
                        meta.textClass
                      )}
                    >
                      {item.impactLabel}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rest.length > visibleRest.length && (
            <span className="mt-1.5 shrink-0 text-right text-[11px] font-semibold text-white/55">
              +{rest.length - visibleRest.length} more in Inspector
            </span>
          )}
        </div>
      )}
    </div>
  );
};
