import React, { useMemo, useState } from 'react';
import { OVERVIEW_TABS, type OverviewTab } from '../utils/overviewLayout';
import Icon from './ui/Icon';
import { Badge } from './ui/Display';
import { controlStyles } from './ui/Fields';
import { Dialog } from './ui/Overlays';
import { EmptyState } from './ui/States';
import { cn } from '../lib/utils';

export interface WidgetGalleryItem {
  id: string;
  name: string;
  description: string;
  icon: string;
  tab: OverviewTab;
  span: number;
  rows: number;
  isAdded: boolean;
}

interface AddWidgetModalProps {
  isOpen: boolean;
  onClose: () => void;
  widgets: WidgetGalleryItem[];
  activeTab: OverviewTab;
  viewLabel: string;
  onAddWidget: (widgetId: string) => void;
}

type GalleryFilter = 'recommended' | 'all' | OverviewTab;

const AddWidgetModal: React.FC<AddWidgetModalProps> = ({
  isOpen,
  onClose,
  widgets,
  activeTab,
  viewLabel,
  onAddWidget,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<GalleryFilter>('recommended');

  const filterChips: { id: GalleryFilter; label: string }[] = useMemo(() => [
    { id: 'recommended', label: `For ${viewLabel}` },
    { id: 'all', label: 'All' },
    ...OVERVIEW_TABS.map(tab => ({ id: tab.id as GalleryFilter, label: tab.label })),
  ], [viewLabel]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return widgets
      .filter(item => {
        if (filter === 'recommended' && item.tab !== activeTab) return false;
        if (filter !== 'recommended' && filter !== 'all' && item.tab !== filter) return false;
        if (!q) return true;
        return item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
      })
      .sort((a, b) => Number(a.isAdded) - Number(b.isAdded));
  }, [widgets, filter, activeTab, query]);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Widget gallery"
      description={`Add widgets to ${viewLabel}.`}
      width={600}
    >
      <div className="space-y-4">
        <div className="relative">
          <Icon name="search" size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search widgets..."
            aria-label="Search widgets"
            className={cn(controlStyles, 'h-10 pr-3 pl-9 text-sm font-medium max-md:h-11 max-md:text-base')}
          />
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Widget categories">
          {filterChips.map(chip => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(chip.id)}
                className={cn(
                  'h-8 cursor-pointer rounded-full px-3 type-caption font-semibold transition-colors',
                  active ? 'bg-pill text-on-pill' : 'bg-inset text-muted hover:text-ink',
                )}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {filtered.length > 0 ? (
          <div className="-mx-2 max-h-[52dvh] divide-y divide-line overflow-y-auto px-2">
            {filtered.map(widget => {
              const tabLabel = OVERVIEW_TABS.find(t => t.id === widget.tab)?.label;
              return (
                <button
                  key={widget.id}
                  type="button"
                  disabled={widget.isAdded}
                  onClick={() => {
                    onAddWidget(widget.id);
                    onClose();
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 py-3 text-left transition-colors',
                    widget.isAdded ? 'cursor-default opacity-60' : 'cursor-pointer hover:bg-inset/60 rounded-[var(--radius-md)] px-2 -mx-2',
                  )}
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-inset text-ink">
                    <Icon name={widget.icon || 'dashboard-square-add'} size={18} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="type-body-strong truncate text-ink">{widget.name}</span>
                      <span className="rounded-full bg-inset px-2 py-0.5 type-caption text-muted tabular-nums">
                        {widget.span}×{widget.rows}
                      </span>
                      {filter === 'all' && tabLabel && (
                        <span className="type-caption text-muted">{tabLabel}</span>
                      )}
                    </div>
                    <p className="type-caption truncate text-muted">{widget.description}</p>
                  </div>
                  {widget.isAdded ? (
                    <Badge tone="positive" className="shrink-0">On view</Badge>
                  ) : (
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                      <Icon name="add-01" size={16} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="search"
            title="No matching widgets"
            description="Try another search or switch category."
            className="py-8"
          />
        )}
      </div>
    </Dialog>
  );
};

export default AddWidgetModal;
