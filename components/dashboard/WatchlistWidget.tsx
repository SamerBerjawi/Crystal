import React, { useMemo, useState } from 'react';
import type { Currency, Page, WatchlistItemKind } from '../../types';
import type { ResolvedWatchlistEntry, WatchlistPickerOption } from '../../utils/watchlistModel';
import Icon from '../ui/Icon';
import { Button, IconButton } from '../ui/Actions';
import { Amount } from '../ui/Money';
import { Popover } from '../ui/Overlays';
import { EmptyState } from '../ui/States';

interface WatchlistWidgetProps {
  entries: ResolvedWatchlistEntry[];
  options: WatchlistPickerOption[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onAdd: (kind: WatchlistItemKind, refId: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, step: number) => void;
  onPinDefaults: () => void;
  onNavigate: (page: Page) => void;
  onOpenAccount: (id: string) => void;
  size?: 's' | 'm' | 'l';
}

const WatchlistWidget: React.FC<WatchlistWidgetProps> = ({
  entries,
  options,
  currency,
  eurToDisplay,
  onAdd,
  onRemove,
  onMove,
  onPinDefaults,
  onNavigate,
  onOpenAccount,
}) => {
  const [isManaging, setIsManaging] = useState(false);

  const pinnedKeys = useMemo(
    () => new Set(entries.map(e => `${e.kind}:${e.refId}`)),
    [entries],
  );
  const available = useMemo(
    () => options.filter(o => !pinnedKeys.has(`${o.kind}:${o.refId}`)),
    [options, pinnedKeys],
  );
  const groupedAvailable = useMemo(() => {
    const groups = new Map<string, WatchlistPickerOption[]>();
    for (const opt of available) {
      const list = groups.get(opt.group) ?? [];
      list.push(opt);
      groups.set(opt.group, list);
    }
    return [...groups.entries()];
  }, [available]);

  const pinPopover = (
    <Popover
      title="Pin to watchlist"
      placement="bottom end"
      trigger={
        <Button size="sm" variant="soft" icon="pin" isDisabled={available.length === 0}>
          Pin
        </Button>
      }
    >
      {close => (
        <div className="max-h-72 w-60 space-y-2.5 overflow-y-auto">
          {groupedAvailable.map(([group, list]) => (
            <div key={group} className="space-y-1">
              <span className="type-label px-1 text-muted">{group}</span>
              {list.map(opt => (
                <button
                  key={`${opt.kind}:${opt.refId}`}
                  type="button"
                  onClick={() => {
                    onAdd(opt.kind, opt.refId);
                    close();
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-md)] px-2 py-1.5 text-left type-body hover:bg-inset"
                >
                  <span className="truncate text-ink">{opt.label}</span>
                  <Icon name="add-01" size={14} className="shrink-0 text-primary" />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </Popover>
  );

  if (entries.length === 0) {
    return (
      <EmptyState
        icon="pin"
        title="Watchlist is empty"
        description="Pin key metrics, accounts, holdings, or goals."
        actionLabel="Pin defaults"
        onAction={onPinDefaults}
        className="h-full py-4"
      />
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="type-caption text-muted">{entries.length} pinned</span>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={isManaging ? 'primary' : 'ghost'}
            onPress={() => setIsManaging(v => !v)}
          >
            {isManaging ? 'Done' : 'Order'}
          </Button>
          {pinPopover}
        </div>
      </div>

      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
        {entries.map((entry, idx) => (
          <li key={entry.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
            <button
              type="button"
              onClick={() => {
                if (entry.accountId) onOpenAccount(entry.accountId);
                else onNavigate(entry.page);
              }}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left hover:opacity-80"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-inset text-primary">
                <Icon name={entry.icon} size={15} />
              </span>
              <div className="min-w-0">
                <p className="type-body-strong truncate text-ink">{entry.label}</p>
                <p className="type-caption truncate text-muted">{entry.sublabel}</p>
              </div>
            </button>

            {isManaging ? (
              <div className="flex shrink-0 items-center gap-0.5">
                <IconButton
                  icon="arrow_upward"
                  label={`Move ${entry.label} up`}
                  iconSize={15}
                  isDisabled={idx === 0}
                  onPress={() => onMove(entry.id, -1)}
                />
                <IconButton
                  icon="arrow_downward"
                  label={`Move ${entry.label} down`}
                  iconSize={15}
                  isDisabled={idx === entries.length - 1}
                  onPress={() => onMove(entry.id, 1)}
                />
                <IconButton
                  icon="close"
                  label={`Unpin ${entry.label}`}
                  iconSize={15}
                  onPress={() => onRemove(entry.id)}
                />
              </div>
            ) : (
              <span className="type-figure-row shrink-0 text-ink tabular-nums">
                {entry.format === 'money' ? (
                  <Amount value={eurToDisplay(entry.value)} currency={currency} tone={entry.tone} />
                ) : entry.format === 'percent' ? (
                  `${entry.value}%`
                ) : (
                  `${entry.value} mo`
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default WatchlistWidget;
