import React from 'react';
import { getTimeGreeting, type PriorityItem, type PriorityTone } from '../../utils/priorityCenter';
import Icon from '../ui/Icon';
import { Button } from '../ui/Actions';
import { cn } from '../../lib/utils';

const TONE_BG: Record<PriorityTone, string> = {
  negative: 'bg-money-out-soft hover:brightness-95',
  attention: 'bg-amber-soft hover:brightness-95',
  positive: 'bg-money-in-soft hover:brightness-95',
  neutral: 'bg-inset hover:bg-surface',
};

const TONE_ICON: Record<PriorityTone, string> = {
  negative: 'text-money-out',
  attention: 'text-attention-text',
  positive: 'text-money-in',
  neutral: 'text-muted',
};

interface WelcomePriorityCenterProps {
  firstName?: string;
  items: PriorityItem[];
  aiReady?: boolean;
  onSelectPriority: (item: PriorityItem) => void;
  onOpenBriefing?: () => void;
  asHeading?: 'h1' | 'h2';
  className?: string;
}

const WelcomePriorityCenter: React.FC<WelcomePriorityCenterProps> = ({
  firstName,
  items,
  aiReady = false,
  onSelectPriority,
  onOpenBriefing,
  asHeading = 'h2',
  className,
}) => {
  const greeting = getTimeGreeting(firstName);
  const HeadingTag = asHeading;

  return (
    <section aria-label="Priority summary" className={cn('space-y-2.5', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <HeadingTag className="type-section-title text-ink">{greeting}</HeadingTag>
        {aiReady && onOpenBriefing && (
          <Button
            size="sm"
            variant="soft"
            icon="auto_awesome"
            onPress={onOpenBriefing}
          >
            Briefing
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {items.length === 0 ? (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-money-in-soft px-3 type-caption font-semibold text-ink">
            <Icon name="check" size={14} className="text-money-in" />
            All clear
          </span>
        ) : (
          items.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPriority(item)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 type-caption transition-all pointer-coarse:min-h-11 max-md:min-h-11',
                TONE_BG[item.tone],
              )}
            >
              <Icon name={item.icon} size={14} className={cn('shrink-0', TONE_ICON[item.tone])} />
              <span className="max-w-[20ch] truncate font-bold text-ink">{item.label}</span>
              {item.detail && <span className="shrink-0 text-muted tabular-nums">{item.detail}</span>}
            </button>
          ))
        )}
      </div>
    </section>
  );
};

export default WelcomePriorityCenter;
