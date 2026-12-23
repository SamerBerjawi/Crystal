import React, { useState } from 'react';
import type { Page } from '../../../types';
import { useIsDark } from '../../../hooks/useIsDark';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface AskCrystalCardProps {
  aiReady: boolean;
  onOpenAssistant?: (initialPrompt?: string) => void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  size?: 's' | 'm' | 'l';
}

const PROMPT_CHIPS: { label: string; prompt: string }[] = [
  { label: 'Safe to spend?', prompt: 'What is safe to spend right now?' },
  { label: 'Top spending', prompt: 'Break down my spending by category this month' },
  { label: 'Cash in 30d', prompt: 'What does my cash forecast look like over the next 30 days?' },
  { label: 'Subscriptions', prompt: 'Which subscriptions cost the most?' },
];

const FALLBACK_SHORTCUTS: { label: string; icon: string; page: Page }[] = [
  { label: 'Forecast', icon: 'fast_forward', page: 'Forecasting' },
  { label: 'Reports', icon: 'bar_chart', page: 'Reports' },
  { label: 'Subscriptions', icon: 'repeat', page: 'Subscriptions' },
  { label: 'Goals', icon: 'target', page: 'Goals' },
];

/** Locked Widget #9 · Ask Crystal (D2 · Cobalt Glass Bar in dark, L2 Pure Apple Studio in light). */
export const AskCrystalCard: React.FC<AskCrystalCardProps> = ({
  aiReady,
  onOpenAssistant,
  setCurrentPage,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const [query, setQuery] = useState('');
  const isShort = box.height > 0 && box.height < 130;
  const isCompact = box.width > 0 && box.width < 420;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#090E1A',
        backgroundImage: 'linear-gradient(135deg, #0D1629 0%, #090E1A 100%)',
        boxShadow:
          '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(125,211,252,0.24)',
      }
    : LIGHT_APPLE_SURFACE;

  const submitPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setQuery('');
    onOpenAssistant?.(trimmed);
  };

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center overflow-hidden rounded-[30px]',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        isShort ? 'px-4 py-3' : isCompact ? 'gap-2.5 p-4' : 'gap-3 px-5 py-4'
      )}
      style={surfaceStyle}
    >
      {aiReady ? (
        <>
          <form
            className={cn(
              'flex w-full items-center gap-2.5 rounded-full border py-1.5 pl-4 pr-1.5 transition-colors',
              isDark
                ? 'border-sky-300/22 bg-white/[0.06] focus-within:border-sky-300/45 focus-within:bg-white/[0.09]'
                : 'border-black/[0.10] bg-[#F5F6F8] focus-within:border-sky-500/60 focus-within:bg-white'
            )}
            onSubmit={e => {
              e.preventDefault();
              submitPrompt(query);
            }}
          >
            <Icon name="auto_awesome" size={16} className={cn('shrink-0', isDark ? 'text-sky-400' : 'text-[#0284C7]')} />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Ask Crystal about your money…"
              aria-label="Ask Crystal"
              className={cn(
                'min-w-0 flex-1 bg-transparent text-[13.5px] font-medium outline-none',
                isDark ? 'text-white placeholder:text-blue-100/55' : 'text-[#111315] placeholder:text-[#64748B]'
              )}
            />
            <button
              type="submit"
              aria-label="Send prompt"
              disabled={!query.trim()}
              className={cn(
                'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-opacity',
                isDark ? 'bg-sky-400 text-[#061926]' : 'bg-[#0284C7] text-white',
                query.trim() ? 'hover:opacity-90' : 'cursor-default opacity-50'
              )}
            >
              <Icon name="arrow_upward" size={15} />
            </button>
          </form>

          {!isShort && (
            <div className="flex flex-wrap items-center gap-1.5">
              {PROMPT_CHIPS.slice(0, isCompact ? 2 : 4).map(chip => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => submitPrompt(chip.prompt)}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold transition-colors',
                    isDark
                      ? 'bg-white/[0.07] text-blue-50/90 hover:bg-sky-400/22 hover:text-white'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E0F2FE] hover:text-[#0369A1]'
                  )}
                >
                  <span aria-hidden="true" className={isDark ? 'text-sky-400' : 'text-[#0284C7]'}>✦</span>
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div
            className={cn(
              'flex w-full items-center justify-between gap-2.5 rounded-full border py-1.5 pl-4 pr-1.5',
              isDark ? 'border-sky-300/18 bg-white/[0.05]' : 'border-black/[0.10] bg-[#F5F6F8]'
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <Icon name="auto_awesome" size={15} className={cn('shrink-0', isDark ? 'text-sky-400' : 'text-[#0284C7]')} />
              <span className={cn('truncate text-[13px] font-medium', isDark ? 'text-blue-100/78' : 'text-[#475569]')}>
                {isCompact ? 'AI off · Connect model' : 'AI off · Connect a model to ask your finances'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCurrentPage('Integrations')}
              className={cn(
                'shrink-0 cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300',
                isDark ? 'bg-sky-400 text-[#061926]' : 'bg-[#0284C7] text-white'
              )}
            >
              Enable AI ›
            </button>
          </div>

          {!isShort && (
            <div className="flex flex-wrap items-center gap-1.5">
              {FALLBACK_SHORTCUTS.map(item => (
                <button
                  key={item.page}
                  type="button"
                  onClick={() => setCurrentPage(item.page)}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold transition-colors',
                    isDark
                      ? 'bg-white/[0.07] text-blue-50/90 hover:bg-sky-400/20 hover:text-white'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E0F2FE] hover:text-[#0369A1]'
                  )}
                >
                  <Icon name={item.icon} size={13} className={isDark ? 'text-sky-400' : 'text-[#0284C7]'} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
