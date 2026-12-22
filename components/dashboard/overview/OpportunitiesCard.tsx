import React from 'react';
import type { Page } from '../../../types';
import type { OpportunityConfidence, OpportunityItem } from '../../../utils/opportunitiesModel';
import { useIsDark } from '../../../hooks/useIsDark';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface OpportunitiesCardProps {
  items: OpportunityItem[];
  onNavigate: (page: Page) => void;
  onInspect: (selectedId?: string) => void;
  size?: 's' | 'm' | 'l';
}

const DARK_CONF_META: Record<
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

const LIGHT_CONF_META: Record<
  OpportunityConfidence,
  { label: string; dot: string; badgeClass: string; textClass: string }
> = {
  high: {
    label: 'High confidence',
    dot: '#10B981',
    badgeClass: 'bg-[#D1FAE5] text-[#047857]',
    textClass: 'text-[#047857]',
  },
  medium: {
    label: 'Medium',
    dot: '#F59E0B',
    badgeClass: 'bg-[#FEF3C7] text-[#92400E]',
    textClass: 'text-[#B45309]',
  },
  low: {
    label: 'Low',
    dot: '#94A3B8',
    badgeClass: 'bg-black/[0.07] text-[#4C525C]',
    textClass: 'text-[#4C525C]',
  },
};

/** Locked Widget #7 · Opportunities (B1 · Midnight Forest Spotlight in dark, L2 Pure Apple Studio in light). */
export const OpportunitiesCard: React.FC<OpportunitiesCardProps> = ({
  items,
  onNavigate,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isStacked = box.width > 0 && box.width < 520;
  const confMeta = isDark ? DARK_CONF_META : LIGHT_CONF_META;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#07110E',
        backgroundImage:
          'radial-gradient(ellipse 65% 80% at 15% 20%, rgba(52,211,153,0.22) 0%, transparent 55%)',
        boxShadow:
          '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(110,231,183,0.18)',
      }
    : LIGHT_APPLE_SURFACE;

  if (items.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Opportunities: all optimised"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-[30px] p-6 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div>
          <p className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-emerald-300/80' : 'text-[#065F46]')}>
            Opportunities
          </p>
          <p className={cn('mt-1 text-xl font-extrabold tracking-tight', isDark ? 'text-emerald-300' : 'text-[#047857]')}>
            All optimised
          </p>
          <p className={cn('mt-1 max-w-[40ch] text-xs', isDark ? 'text-white/65' : 'text-[#646A75]')}>
            No idle cash, duplicate subscriptions, or debt savings detected right now.
          </p>
        </div>
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5',
            isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
          )}
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  const top = items[0];
  const rest = items.slice(1);
  const topConf = confMeta[top.confidence];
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
        'group grid h-full w-full cursor-pointer items-stretch overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        rest.length === 0
          ? 'grid-cols-1'
          : isStacked
            ? 'grid-cols-1 gap-3.5'
            : 'grid-cols-1 gap-5 md:grid-cols-[minmax(0,1.02fr)_minmax(0,1.25fr)]'
      )}
      style={surfaceStyle}
    >
      {/* Top Move Spotlight Pod */}
      <div
        className={cn(
          'flex min-w-0 flex-col justify-between gap-3 rounded-[22px] border p-4 sm:p-5',
          isDark ? 'border-emerald-400/25 bg-emerald-400/[0.12]' : 'border-emerald-600/18 bg-[#ECFDF5]'
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-emerald-200/85' : 'text-[#065F46]')}>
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
                className={cn(
                  'transition-transform duration-200 group-hover:translate-x-0.5',
                  isDark ? 'text-white/65 group-hover:text-white' : 'text-[#065F46]/70 group-hover:text-[#064E3B]'
                )}
              >
                <Icon name="ChevronRight" size={16} />
              </span>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <div className={cn('tabular-nums text-[clamp(1.5rem,2.4vw,2rem)] font-extrabold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#064E3B]')}>
            {top.impactLabel}
          </div>
          <p className={cn('mt-1.5 truncate text-[15px] font-bold', isDark ? 'text-white' : 'text-[#111315]')}>
            {top.title}
          </p>
          <p className={cn('mt-1 line-clamp-2 text-xs leading-relaxed', isDark ? 'text-white/72' : 'text-[#1F4A3A]')}>
            {top.why}
          </p>
        </div>

        <div>
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              onNavigate(top.page);
            }}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300',
              isDark ? 'bg-white text-[#07110E]' : 'bg-[#064E3B] text-white'
            )}
          >
            Open {top.actionLabel} ›
          </button>
        </div>
      </div>

      {/* Right Queue */}
      {rest.length > 0 && (
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
            <span className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/55' : 'text-[#646A75]')}>
              Next {rest.length} opportunit{rest.length === 1 ? 'y' : 'ies'}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'transition-transform duration-200 group-hover:translate-x-0.5',
                isDark ? 'text-white/55 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
              )}
            >
              <Icon name="ChevronRight" size={16} />
            </span>
          </div>
          <ul className={cn('no-scrollbar flex min-h-0 flex-1 flex-col divide-y overflow-y-auto', isDark ? 'divide-white/[0.08]' : 'divide-black/[0.07]')}>
            {visibleRest.map(item => {
              const meta = confMeta[item.confidence];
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
                        <span className={cn('truncate text-[13px] font-bold', isDark ? 'text-white' : 'text-[#111315]')}>
                          {item.title}
                        </span>
                      </div>
                      <p className={cn('mt-0.5 truncate pl-[15px] text-[11px]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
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
            <span className={cn('mt-1.5 shrink-0 text-right text-[11px] font-semibold', isDark ? 'text-white/55' : 'text-[#646A75]')}>
              +{rest.length - visibleRest.length} more in Inspector
            </span>
          )}
        </div>
      )}
    </div>
  );
};
