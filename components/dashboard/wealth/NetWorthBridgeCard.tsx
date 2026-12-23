import React from 'react';
import type { Duration } from '../../../types';
import { useIsDark } from '../../../hooks/useIsDark';
import NetWorthBridgeWidget from '../../NetWorthBridgeWidget';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface NetWorthBridgeCardProps {
  duration: Duration;
  accountIds: string[];
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Wealth #4 · Net worth bridge (current waterfall layout in the Dynamic Island container). */
export const NetWorthBridgeCard: React.FC<NetWorthBridgeCardProps> = ({
  duration,
  accountIds,
  onInspect,
}) => {
  const isDark = useIsDark();

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const focusBtn = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111315]';

  return (
    <section
      aria-label="Net worth bridge"
      className={cn(
        'group flex h-full w-full flex-col gap-3 overflow-hidden rounded-[30px] p-5 transition-transform duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Dynamic Island Container Header */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span
          className={cn(
            'text-[11px] font-bold uppercase tracking-[0.08em]',
            isDark ? 'text-white/65' : 'text-[#575C66]'
          )}
        >
          Net worth bridge
        </span>

        <button
          type="button"
          onClick={onInspect}
          aria-label="Open Net worth bridge inspector"
          className={cn(
            'inline-flex size-7 cursor-pointer items-center justify-center rounded-full transition-colors motion-reduce:transition-none',
            isDark
              ? 'text-white/65 hover:bg-white/10 hover:text-white'
              : 'text-[#646A75] hover:bg-black/5 hover:text-[#111315]',
            focusBtn
          )}
        >
          <Icon name="ChevronRight" size={16} />
        </button>
      </div>

      {/* Preserved Waterfall Layout */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <NetWorthBridgeWidget duration={duration} accountIds={accountIds} variant="island" />
      </div>
    </section>
  );
};

export default NetWorthBridgeCard;
