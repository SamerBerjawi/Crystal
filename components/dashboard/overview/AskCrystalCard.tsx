import React, { useState } from 'react';
import type { Page } from '../../../types';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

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

/** Locked Widget #9 · Ask Crystal (D2 · Cobalt Glass Bar — Spotlight launcher). */
export const AskCrystalCard: React.FC<AskCrystalCardProps> = ({
  aiReady,
  onOpenAssistant,
  setCurrentPage,
}) => {
  const box = useWidgetBox();
  const [query, setQuery] = useState('');
  const isShort = box.height > 0 && box.height < 130;
  const isCompact = box.width > 0 && box.width < 420;

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: '#090E1A',
    backgroundImage: 'linear-gradient(135deg, #0D1629 0%, #090E1A 100%)',
    boxShadow:
      '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(125,211,252,0.24)',
  };

  const submitPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setQuery('');
    onOpenAssistant?.(trimmed);
  };

  return (
    <div
      className={cn(
        'di-dark flex h-full w-full flex-col justify-center overflow-hidden rounded-[30px] text-white',
        isShort ? 'px-4 py-3' : isCompact ? 'gap-2.5 p-4' : 'gap-3 px-5 py-4'
      )}
      style={surfaceStyle}
    >
      {aiReady ? (
        <>
          <form
            className="flex w-full items-center gap-2.5 rounded-full border border-sky-300/22 bg-white/[0.06] py-1.5 pl-4 pr-1.5 transition-colors focus-within:border-sky-300/45 focus-within:bg-white/[0.09]"
            onSubmit={e => {
              e.preventDefault();
              submitPrompt(query);
            }}
          >
            <Icon name="auto_awesome" size={16} className="shrink-0 text-sky-400" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Ask Crystal about your money…"
              aria-label="Ask Crystal"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] font-medium text-white outline-none placeholder:text-blue-100/55"
            />
            <button
              type="submit"
              aria-label="Send prompt"
              disabled={!query.trim()}
              className={cn(
                'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-sky-400 text-[#061926] transition-opacity',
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
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1 text-[11.5px] font-semibold text-blue-50/90 transition-colors hover:bg-sky-400/22 hover:text-white"
                >
                  <span aria-hidden="true" className="text-sky-400">✦</span>
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex w-full items-center justify-between gap-2.5 rounded-full border border-sky-300/18 bg-white/[0.05] py-1.5 pl-4 pr-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <Icon name="auto_awesome" size={15} className="shrink-0 text-sky-400" />
              <span className="truncate text-[13px] font-medium text-blue-100/78">
                {isCompact ? 'AI off · Connect model' : 'AI off · Connect a model to ask your finances'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCurrentPage('Integrations')}
              className="shrink-0 cursor-pointer whitespace-nowrap rounded-full bg-sky-400 px-3.5 py-1.5 text-xs font-extrabold text-[#061926] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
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
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1 text-[11.5px] font-semibold text-blue-50/90 transition-colors hover:bg-sky-400/20 hover:text-white"
                >
                  <Icon name={item.icon} size={13} className="text-sky-400" />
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
