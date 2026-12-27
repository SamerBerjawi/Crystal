import React, { useState } from 'react';
import type { Page } from '../../types';
import Icon from '../ui/Icon';
import { Button } from '../ui/Actions';
import { controlStyles } from '../ui/Fields';
import { cn } from '../../lib/utils';

interface AskCrystalWidgetProps {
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

const AskCrystalWidget: React.FC<AskCrystalWidgetProps> = ({
  aiReady,
  onOpenAssistant,
  setCurrentPage,
  size = 'l',
}) => {
  const [query, setQuery] = useState('');

  if (!aiReady) {
    return (
      <div className="flex h-full flex-col justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {FALLBACK_SHORTCUTS.map(item => (
            <button
              key={item.page}
              type="button"
              onClick={() => setCurrentPage(item.page)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-inset px-3.5 type-caption font-bold text-ink transition-colors hover:bg-surface pointer-coarse:min-h-11 max-md:min-h-11"
            >
              <Icon name={item.icon} size={15} className="text-primary" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 type-caption text-muted">
            <Icon name="auto_awesome" size={14} />
            AI off
          </span>
          <Button
            size="sm"
            variant="soft"
            icon="auto_awesome"
            onPress={() => setCurrentPage('Integrations')}
          >
            Enable AI
          </Button>
        </div>
      </div>
    );
  }

  const submitPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setQuery('');
    onOpenAssistant?.(trimmed);
  };

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <form
        className="flex items-center gap-2"
        onSubmit={e => {
          e.preventDefault();
          submitPrompt(query);
        }}
      >
        <div className="relative flex-1">
          <Icon name="auto_awesome" size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-primary" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Ask Crystal..."
            aria-label="Ask Crystal"
            className={cn(controlStyles, 'h-10 pr-3 pl-9 text-sm font-medium max-md:h-11 max-md:text-base')}
          />
        </div>
        <button
          type="submit"
          aria-label="Ask"
          disabled={!query.trim()}
          className={cn(
            'flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors max-md:size-11',
            query.trim()
              ? 'bg-primary text-on-primary hover:bg-primary-hover'
              : 'bg-inset text-muted opacity-60 cursor-default',
          )}
        >
          <Icon name="send" size={16} />
        </button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        {PROMPT_CHIPS.slice(0, size === 's' ? 2 : 4).map(chip => (
          <button
            key={chip.label}
            type="button"
            onClick={() => submitPrompt(chip.prompt)}
            className="inline-flex h-8 cursor-pointer items-center rounded-full bg-inset px-3 type-caption font-semibold text-ink transition-colors hover:bg-primary-soft pointer-coarse:min-h-10 max-md:min-h-11"
          >
            {chip.label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default AskCrystalWidget;
