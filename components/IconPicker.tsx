import React, { useEffect, useMemo, useState, useDeferredValue } from 'react';
import type { IconSvgElement } from '@hugeicons/react';
import { SidePanel } from './ui/Overlays';
import { TextInput } from './ui/Fields';
import { Select } from './ui/Pickers';
import { EmptyState } from './ui/States';
import { Button } from './ui/Actions';
import Icon, { getStaticIconElement } from './ui/Icon';
import { cn } from '../lib/utils';
import {
  PHOSPHOR_CATEGORIES,
  PhosphorCategory,
  searchPhosphorIcons,
  groupIconsByCategory,
} from '../utils/phosphorIcons';
import {
  formatHugeiconLabel,
  getCachedHugeiconIndex,
  loadHugeiconIndex,
  normalizeIconKey,
  preloadHugeiconShardsForNames,
  searchHugeiconNames,
} from '../utils/hugeiconsCatalog';

interface IconPickerProps {
  onClose: () => void;
  onSelect: (icon: string) => void;
  iconList?: string[];
  selectedIcon?: string;
}

type PickerCategory = PhosphorCategory | 'All Hugeicons';

const ALL_HUGEICONS: PickerCategory = 'All Hugeicons';
const PAGE_SIZE = 96;
const ICON_GRID = 'grid grid-cols-3 gap-2 sm:grid-cols-4';

interface TileItem {
  name: string;
  label: string;
  title: string;
}

const IconTile: React.FC<{ item: TileItem; isCurrent: boolean; onPick: (name: string) => void }> = ({ item, isCurrent, onPick }) => (
  <button
    type="button"
    aria-pressed={isCurrent}
    title={item.title}
    onClick={() => onPick(item.name)}
    className={cn(
      'flex min-h-[5.5rem] flex-col items-center justify-start gap-1.5 rounded-[var(--radius-md)] border p-2 text-ink outline-hidden transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] pointer-coarse:min-h-24',
      isCurrent ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:bg-inset'
    )}
  >
    <Icon name={item.name} size={28} aria-hidden />
    <span className="type-caption line-clamp-2 w-full break-words text-center">{item.label}</span>
  </button>
);

/** Pick an icon from curated categories or search across the full Hugeicons catalog. Saved icon names are unchanged. */
const IconPicker: React.FC<IconPickerProps> = ({ onClose, onSelect, selectedIcon }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<PickerCategory>('View all');
  const [hugeiconNames, setHugeiconNames] = useState<string[] | null>(() => getCachedHugeiconIndex());
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>(() =>
    getCachedHugeiconIndex() ? 'ready' : 'loading'
  );
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const deferredSearch = useDeferredValue(searchTerm);
  const hasQuery = deferredSearch.trim().length > 0;

  useEffect(() => {
    if (hugeiconNames) return;
    let active = true;
    loadHugeiconIndex()
      .then(names => {
        if (!active) return;
        setHugeiconNames(names);
        setCatalogStatus('ready');
      })
      .catch(() => {
        if (!active) return;
        setCatalogStatus('error');
      });
    return () => {
      active = false;
    };
  }, [hugeiconNames]);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [deferredSearch, selectedCategory]);

  const isAllHugeicons = selectedCategory === ALL_HUGEICONS;

  const filteredCurated = useMemo(() => {
    if (isAllHugeicons) return [];
    return searchPhosphorIcons(deferredSearch, selectedCategory);
  }, [deferredSearch, selectedCategory, isAllHugeicons]);

  const groupedSections = useMemo(
    () => (selectedCategory === 'View all' && !hasQuery ? groupIconsByCategory(filteredCurated) : null),
    [selectedCategory, hasQuery, filteredCurated]
  );

  // Pre-map static SVG elements -> Hugeicons canonical names once when the index arrives.
  const staticSvgToHugeiconNames = useMemo(() => {
    const map = new Map<IconSvgElement, string[]>();
    if (!hugeiconNames) return map;
    for (const name of hugeiconNames) {
      const el = getStaticIconElement(name);
      if (!el) continue;
      const list = map.get(el);
      if (list) list.push(name.toLowerCase());
      else map.set(el, [name.toLowerCase()]);
    }
    return map;
  }, [hugeiconNames]);

  // Exclude Hugeicons entries that duplicate an already-shown curated icon (same name or same static SVG).
  const curatedExcludeKeys = useMemo(() => {
    if (isAllHugeicons || !hasQuery) return null;
    const keys = new Set<string>();

    for (const item of filteredCurated) {
      keys.add(item.name.toLowerCase());
      keys.add(normalizeIconKey(item.name));
      const el = getStaticIconElement(item.name);
      const matches = el ? staticSvgToHugeiconNames.get(el) : undefined;
      if (matches) {
        for (const match of matches) keys.add(match);
      }
    }

    return keys;
  }, [isAllHugeicons, hasQuery, filteredCurated, staticSvgToHugeiconNames]);

  const allHugeiconCount = useMemo(() => {
    if (!hugeiconNames) return null;
    if (!hasQuery) return hugeiconNames.length;
    return searchHugeiconNames(hugeiconNames, deferredSearch, { limit: 0 }).total;
  }, [hugeiconNames, hasQuery, deferredSearch]);

  const hugeiconMatches = useMemo(() => {
    if (!hugeiconNames) return { items: [] as string[], total: 0 };
    if (isAllHugeicons) {
      return searchHugeiconNames(hugeiconNames, deferredSearch, { limit: visibleLimit });
    }
    if (selectedCategory === 'View all' && hasQuery) {
      return searchHugeiconNames(hugeiconNames, deferredSearch, {
        limit: visibleLimit,
        exclude: curatedExcludeKeys ?? undefined,
      });
    }
    return { items: [] as string[], total: 0 };
  }, [hugeiconNames, isAllHugeicons, selectedCategory, hasQuery, deferredSearch, visibleLimit, curatedExcludeKeys]);

  // Used when filtered to a curated category so we can offer a quick jump to all Hugeicons matches.
  const otherHugeiconCount = hasQuery && !isAllHugeicons && selectedCategory !== 'View all' ? (allHugeiconCount ?? 0) : 0;

  useEffect(() => {
    if (hugeiconMatches.items.length > 0) {
      preloadHugeiconShardsForNames(hugeiconMatches.items);
    }
  }, [hugeiconMatches.items]);

  const categoryOptions = useMemo(() => {
    const curatedOptions = PHOSPHOR_CATEGORIES.map(category => ({
      id: category,
      label: `${category} (${searchPhosphorIcons(deferredSearch, category).length})`,
    }));
    const hugeLabel = allHugeiconCount !== null ? `${ALL_HUGEICONS} (${allHugeiconCount})` : ALL_HUGEICONS;
    return [...curatedOptions, { id: ALL_HUGEICONS, label: hugeLabel }];
  }, [deferredSearch, allHugeiconCount]);

  const pick = (name: string) => {
    onSelect(name);
    onClose();
  };

  const selectedLower = selectedIcon?.trim().toLowerCase() ?? '';
  const selectedNormalized = selectedIcon ? normalizeIconKey(selectedIcon) : '';

  const isCurrent = (name: string, label: string) => {
    if (!selectedLower) return false;
    return (
      selectedLower === name.toLowerCase() ||
      selectedLower === label.toLowerCase() ||
      selectedNormalized === normalizeIconKey(name)
    );
  };

  const remainingHugeicons = Math.max(0, hugeiconMatches.total - hugeiconMatches.items.length);
  const showEmpty =
    (isAllHugeicons && catalogStatus !== 'loading' && hugeiconMatches.total === 0) ||
    (!isAllHugeicons &&
      filteredCurated.length === 0 &&
      hugeiconMatches.total === 0 &&
      !(selectedCategory === 'View all' && hasQuery && catalogStatus === 'loading'));

  return (
    <SidePanel isOpen onClose={onClose} title="Choose an icon" width={640}>
      <div className="flex flex-col gap-4">
        <div className="sticky top-0 z-[var(--z-sticky)] -mx-1 grid gap-3 bg-solid px-1 pb-3 sm:grid-cols-2">
          <TextInput
            label="Search"
            type="search"
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Ferry, wallet, card, home"
            autoFocus
          />
          <Select
            label="Category"
            options={categoryOptions}
            value={selectedCategory}
            onChange={id => setSelectedCategory(id as PickerCategory)}
          />
        </div>

        {showEmpty ? (
          <EmptyState
            icon="search-01"
            title={hasQuery ? `No icons match "${searchTerm}"` : 'Could not load Hugeicons catalog'}
            description={
              isAllHugeicons && catalogStatus === 'error'
                ? 'Try picking a curated category while offline.'
                : 'Try another word, or search all Hugeicons.'
            }
            actionLabel={
              !isAllHugeicons && (otherHugeiconCount > 0 || selectedCategory !== 'View all')
                ? otherHugeiconCount > 0
                  ? `Search all Hugeicons (${otherHugeiconCount})`
                  : 'Search every category'
                : isAllHugeicons && catalogStatus === 'error'
                  ? 'View curated icons'
                  : undefined
            }
            onAction={
              !isAllHugeicons && (otherHugeiconCount > 0 || selectedCategory !== 'View all')
                ? () => setSelectedCategory(otherHugeiconCount > 0 ? ALL_HUGEICONS : 'View all')
                : isAllHugeicons && catalogStatus === 'error'
                  ? () => setSelectedCategory('View all')
                  : undefined
            }
          />
        ) : isAllHugeicons ? (
          <section aria-label={ALL_HUGEICONS} className="flex flex-col gap-3">
            {catalogStatus === 'loading' ? (
              <p className="type-caption py-6 text-center text-muted">Loading Hugeicons catalog…</p>
            ) : (
              <>
                <h3 className="type-label text-muted">
                  Hugeicons <span className="font-normal">({hugeiconMatches.total})</span>
                </h3>
                <div className={ICON_GRID}>
                  {hugeiconMatches.items.map(name => {
                    const label = formatHugeiconLabel(name);
                    return (
                      <IconTile
                        key={name}
                        item={{ name, label, title: `${label}, Hugeicons` }}
                        isCurrent={isCurrent(name, label)}
                        onPick={pick}
                      />
                    );
                  })}
                </div>
                {remainingHugeicons > 0 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="self-center"
                    onPress={() => setVisibleLimit(prev => prev + PAGE_SIZE)}
                  >
                    Show more ({remainingHugeicons} left)
                  </Button>
                )}
              </>
            )}
          </section>
        ) : groupedSections ? (
          groupedSections.map(group => (
            <section key={group.category} aria-label={group.category} className="flex flex-col gap-2">
              <h3 className="type-label text-muted">
                {group.category} <span className="font-normal">({group.icons.length})</span>
              </h3>
              <div className={ICON_GRID}>
                {group.icons.map(item => (
                  <IconTile
                    key={item.name}
                    item={{ name: item.name, label: item.label, title: `${item.label}, ${item.category}` }}
                    isCurrent={isCurrent(item.name, item.label)}
                    onPick={pick}
                  />
                ))}
              </div>
            </section>
          ))
        ) : (
          <div className="flex flex-col gap-5">
            {filteredCurated.length > 0 && (
              <section aria-label={hasQuery ? 'Curated' : selectedCategory} className="flex flex-col gap-2">
                {hasQuery && selectedCategory === 'View all' && (
                  <h3 className="type-label text-muted">
                    Curated <span className="font-normal">({filteredCurated.length})</span>
                  </h3>
                )}
                <div className={ICON_GRID}>
                  {filteredCurated.map(item => (
                    <IconTile
                      key={item.name}
                      item={{ name: item.name, label: item.label, title: `${item.label}, ${item.category}` }}
                      isCurrent={isCurrent(item.name, item.label)}
                      onPick={pick}
                    />
                  ))}
                </div>
              </section>
            )}

            {selectedCategory === 'View all' && hasQuery && (
              catalogStatus === 'loading' ? (
                <p className="type-caption text-muted">Searching all Hugeicons…</p>
              ) : hugeiconMatches.items.length > 0 ? (
                <section aria-label="More from Hugeicons" className="flex flex-col gap-3">
                  <h3 className="type-label text-muted">
                    {filteredCurated.length > 0 ? 'More from Hugeicons' : 'Hugeicons'}{' '}
                    <span className="font-normal">({hugeiconMatches.total})</span>
                  </h3>
                  <div className={ICON_GRID}>
                    {hugeiconMatches.items.map(name => {
                      const label = formatHugeiconLabel(name);
                      return (
                        <IconTile
                          key={name}
                          item={{ name, label, title: `${label}, Hugeicons` }}
                          isCurrent={isCurrent(name, label)}
                          onPick={pick}
                        />
                      );
                    })}
                  </div>
                  {remainingHugeicons > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="self-center"
                      onPress={() => setVisibleLimit(prev => prev + PAGE_SIZE)}
                    >
                      Show more ({remainingHugeicons} left)
                    </Button>
                  )}
                </section>
              ) : catalogStatus === 'error' ? (
                <p className="type-caption text-muted">Hugeicons catalog could not be loaded right now.</p>
              ) : null
            )}

            {selectedCategory !== 'View all' && hasQuery && otherHugeiconCount > 0 && (
              <Button
                variant="secondary"
                size="sm"
                className="self-center"
                onPress={() => setSelectedCategory(ALL_HUGEICONS)}
              >
                Search all Hugeicons ({otherHugeiconCount})
              </Button>
            )}
          </div>
        )}
      </div>
    </SidePanel>
  );
};

export default IconPicker;
