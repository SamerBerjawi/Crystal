import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, MapContainer, Tooltip, useMap } from 'react-leaflet';
import { countries, type TCountryCode } from 'countries-list';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Currency, Transaction } from '../../../types';
import { convertToMain, getMainCurrency, safeRound } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { VectorBasemap } from '../../VectorBasemap';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

type CountryCode = Lowercase<TCountryCode>;

function getFlagEmoji(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) return '🌐';
  const uppercase = countryCode.toUpperCase();
  try {
    return String.fromCodePoint(127397 + uppercase.charCodeAt(0)) + String.fromCodePoint(127397 + uppercase.charCodeAt(1));
  } catch {
    return '🌐';
  }
}

const countryNameToCodeMap: Record<string, CountryCode> = {};
Object.entries(countries).forEach(([code, data]) => {
  const lowerCode = code.toLowerCase() as CountryCode;
  countryNameToCodeMap[lowerCode] = lowerCode;
  countryNameToCodeMap[data.name.toLowerCase()] = lowerCode;
});
countryNameToCodeMap['usa'] = 'us';
countryNameToCodeMap['united states'] = 'us';
countryNameToCodeMap['united states of america'] = 'us';
countryNameToCodeMap['uk'] = 'gb';
countryNameToCodeMap['united kingdom'] = 'gb';
countryNameToCodeMap['great britain'] = 'gb';
countryNameToCodeMap['uae'] = 'ae';
countryNameToCodeMap['united arab emirates'] = 'ae';
countryNameToCodeMap['south korea'] = 'kr';
countryNameToCodeMap['korea'] = 'kr';
countryNameToCodeMap['republic of korea'] = 'kr';

function getCountryMeta(countryInput?: string): { countryCode: CountryCode; flagEmoji: string; countryName: string } {
  if (!countryInput) return { countryCode: 'us', flagEmoji: '🌐', countryName: 'Unknown' };
  const normalized = countryInput.trim().toLowerCase();
  const code = countryNameToCodeMap[normalized];
  if (code && countries[code.toUpperCase() as TCountryCode]) {
    const data = countries[code.toUpperCase() as TCountryCode];
    return { countryCode: code, flagEmoji: getFlagEmoji(code), countryName: data.name };
  }
  if (normalized.length === 2) {
    const uppercaseCode = normalized.toUpperCase() as TCountryCode;
    const countryData = countries[uppercaseCode];
    return { countryCode: normalized as CountryCode, flagEmoji: getFlagEmoji(normalized), countryName: countryData ? countryData.name : countryInput };
  }
  return { countryCode: 'us', flagEmoji: '🌐', countryName: countryInput };
}

export interface MapLocationGroup {
  id: string;
  lat: number;
  lon: number;
  count: number;
  total: number;
  label: string;
  address?: string;
  city: string;
  country: string;
  flagEmoji: string;
}

export function groupMapLocations(
  transactions: Transaction[],
  eurToDisplay: (eur: number) => number = v => v
): MapLocationGroup[] {
  type Grouped = { key: string; lat: number; lon: number; count: number; total: number; transactions: Transaction[] };
  const grouped = transactions
    .filter(tx => tx.latitude !== undefined && tx.latitude !== null && tx.longitude !== undefined && tx.longitude !== null)
    .reduce((map: Map<string, Grouped>, tx) => {
      const key =
        tx.city && tx.country
          ? `${tx.city.trim().toLowerCase()}|${tx.country.trim().toLowerCase()}`
          : `${Number(tx.latitude!.toFixed(2))},${Number(tx.longitude!.toFixed(2))}`;
      const amount = eurToDisplay(convertToMain(tx.amount, tx.currency));
      const current = map.get(key);
      if (current) {
        current.count += 1;
        current.total = safeRound(current.total + amount, 2);
        current.transactions.push(tx);
      } else {
        map.set(key, {
          key,
          lat: Number(tx.latitude!.toFixed(4)),
          lon: Number(tx.longitude!.toFixed(4)),
          count: 1,
          total: safeRound(amount, 2),
          transactions: [tx],
        });
      }
      return map;
    }, new Map<string, Grouped>());

  return Array.from(grouped.values())
    .map(group => {
      const first = group.transactions[0];
      const meta = getCountryMeta(first.country);
      const city = first.city || 'Unknown city';
      return {
        id: group.key,
        lat: group.lat,
        lon: group.lon,
        count: group.count,
        total: group.total,
        label: first.locationLabel || first.placeName || city,
        address: first.address,
        city,
        country: meta.countryName || first.country || '',
        flagEmoji: meta.flagEmoji,
      };
    })
    .sort((a, b) => b.count - a.count);
}

interface MapApi {
  zoomIn: () => void;
  zoomOut: () => void;
  fitAll: () => void;
  flyTo: (lat: number, lon: number) => void;
}

const MapBridge: React.FC<{
  coords: [number, number][];
  center: [number, number];
  apiRef: React.MutableRefObject<MapApi | null>;
}> = ({ coords, center, apiRef }) => {
  const map = useMap();
  const coordsRef = useRef(coords);
  coordsRef.current = coords;

  const fitAll = React.useCallback(() => {
    const points = coordsRef.current;
    if (points.length === 0) map.setView(center, 4);
    else if (points.length === 1) map.setView(points[0], 12);
    else map.fitBounds(L.latLngBounds(points), { padding: [54, 54], maxZoom: 13 });
  }, [map, center]);

  useEffect(() => {
    apiRef.current = {
      zoomIn: () => map.zoomIn(),
      zoomOut: () => map.zoomOut(),
      fitAll,
      flyTo: (lat, lon) => map.flyTo([lat, lon], Math.max(map.getZoom(), 11), { duration: 0.6 }),
    };
    return () => {
      apiRef.current = null;
    };
  }, [map, fitAll, apiRef]);

  useEffect(() => {
    fitAll();
    const timer = window.setTimeout(() => map.invalidateSize(), 120);
    return () => window.clearTimeout(timer);
  }, [coords, fitAll, map]);

  return null;
};

const MapContainerAny = MapContainer as any;
const CircleMarkerAny = CircleMarker as any;
const TooltipAny = Tooltip as any;

export interface TransactionMapCardProps {
  transactions: Transaction[];
  currency?: Currency;
  eurToDisplay?: (eur: number) => number;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

/** Redesigned Spending #7 · Spending map (Dynamic Island Obsidian / L2 Apple shell wrapping Leaflet). */
export const TransactionMapCard: React.FC<TransactionMapCardProps> = ({
  transactions,
  currency = getMainCurrency(),
  eurToDisplay = v => v,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const mapApi = useRef<MapApi | null>(null);

  const locations = useMemo(() => groupMapLocations(transactions, eurToDisplay), [transactions, eurToDisplay]);
  const focalCenter = useMemo<[number, number]>(
    () => (locations.length === 0 ? [20, 0] : [locations[0].lat, locations[0].lon]),
    [locations]
  );
  const coords = useMemo<[number, number][]>(() => locations.map(l => [l.lat, l.lon]), [locations]);

  const showRail = box.height === 0 || box.height >= 280;
  const showDetail = box.height === 0 || (box.height >= 250 && box.width >= 420);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const glassPill = isDark
    ? 'border border-white/12 bg-[#09090B]/82 text-white backdrop-blur-md shadow-lg'
    : 'border border-black/10 bg-white/88 text-[#111315] backdrop-blur-md shadow-md';

  if (locations.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Spending map: no locations yet"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-emerald-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div>
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Spending map
          </div>
          <p className="mt-1 text-lg font-extrabold tracking-tight">No places yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Transactions with location data appear on this map automatically.
          </p>
        </div>
        <span aria-hidden="true" className={cn('shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/60' : 'text-[#8A909B]')}>
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  const choose = (loc: MapLocationGroup | null) => {
    if (!loc || selectedId === loc.id) {
      setSelectedId(null);
      mapApi.current?.fitAll();
    } else {
      setSelectedId(loc.id);
      mapApi.current?.flyTo(loc.lat, loc.lon);
    }
  };

  const focusId = hoveredId || selectedId;
  const active = locations.find(l => l.id === focusId);
  const totalCount = locations.reduce((sum, l) => sum + l.count, 0);
  const placeLine = (loc: { city: string; country: string }) => [loc.city, loc.country].filter(Boolean).join(', ') || 'Unknown place';

  return (
    <section
      aria-label="Spending map."
      className={cn(
        'relative isolate flex h-full min-h-[200px] w-full flex-col overflow-hidden rounded-[30px]',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Floating Top-Left Eyebrow Capsule */}
      <div className={cn('pointer-events-none absolute left-3.5 top-3.5 z-[1000] flex items-center gap-2 rounded-full px-3.5 py-1.5', glassPill)}>
        <span className={cn('size-2 rounded-full', isDark ? 'bg-emerald-400' : 'bg-[#059669]')} aria-hidden="true" />
        <span className={cn('text-[11px] font-bold uppercase tracking-[0.06em]', isDark ? 'text-white/65' : 'text-[#575C66]')}>
          Map
        </span>
        <span className="text-xs font-extrabold tabular-nums">
          {locations.length} {locations.length === 1 ? 'place' : 'places'} · {totalCount}
        </span>
      </div>

      {/* Floating Top-Right Inspector Button */}
      <button
        type="button"
        onClick={onInspect}
        aria-label="Open spending map places inspector"
        className={cn(
          'absolute right-3.5 top-3.5 z-[1000] flex size-9 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-105 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2',
          glassPill,
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      >
        <Icon name="ChevronRight" size={16} />
      </button>

      {/* Interactive Leaflet Map */}
      <div className="relative min-h-[120px] w-full flex-1 overflow-hidden">
        <MapContainerAny center={focalCenter} zoom={3} style={{ height: '100%', width: '100%' }} className="!z-0" zoomControl={false}>
          <VectorBasemap dark={isDark} />
          <MapBridge coords={coords} center={focalCenter} apiRef={mapApi} />
          {locations.map(loc => {
            const isFocus = loc.id === focusId;
            return (
              <CircleMarkerAny
                key={loc.id}
                center={[loc.lat, loc.lon]}
                radius={Math.min(Math.max(6 + Math.log1p(loc.count) * 2.6, 7), 16) + (isFocus ? 2 : 0)}
                pathOptions={{
                  color: isDark ? '#09090B' : '#FFFFFF',
                  weight: isFocus ? 3 : 2,
                  fillColor: isFocus ? (isDark ? '#FBBF24' : '#D97706') : isDark ? '#34D399' : '#059669',
                  fillOpacity: focusId && !isFocus ? 0.38 : 0.92,
                }}
                eventHandlers={{
                  click: () => choose(loc),
                  mouseover: () => setHoveredId(loc.id),
                  mouseout: () => setHoveredId(null),
                }}
              >
                <TooltipAny direction="top" offset={[0, -8]} opacity={1} className="custom-map-tooltip">
                  <span className="block text-center text-xs">
                    <span className="block font-extrabold">
                      {loc.flagEmoji} {placeLine(loc)}
                    </span>
                    <span className="tabular-nums opacity-80">
                      {loc.count} {loc.count === 1 ? 'tx' : 'txs'} · <Amount value={loc.total} currency={currency} tone="flow" />
                    </span>
                  </span>
                </TooltipAny>
              </CircleMarkerAny>
            );
          })}
        </MapContainerAny>
      </div>

      {/* Floating Active Place Detail Capsule */}
      {active && showDetail && (
        <div className={cn('absolute left-3.5 top-14 z-[1000] w-[224px] rounded-[20px] p-3.5', glassPill)}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 gap-2">
              <span aria-hidden="true">{active.flagEmoji}</span>
              <div className="min-w-0">
                <h4 className="truncate text-xs font-extrabold">{active.label}</h4>
                <p className={cn('truncate text-[11px]', isDark ? 'text-white/60' : 'text-[#575C66]')}>
                  {active.address || placeLine(active)}
                </p>
              </div>
            </div>
            {selectedId === active.id && (
              <button
                type="button"
                aria-label="Clear selected place"
                onClick={() => choose(null)}
                className={cn(
                  'flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-xs',
                  isDark ? 'bg-white/10 hover:bg-white/20' : 'bg-black/[0.06] hover:bg-black/[0.12]'
                )}
              >
                ✕
              </button>
            )}
          </div>
          <dl className={cn('mt-2.5 space-y-1 border-t pt-2 text-[11px]', isDark ? 'border-white/10' : 'border-black/10')}>
            <div className="flex justify-between">
              <dt className={isDark ? 'text-white/60' : 'text-[#575C66]'}>Transactions</dt>
              <dd className="font-bold tabular-nums">{active.count}</dd>
            </div>
            <div className="flex justify-between">
              <dt className={isDark ? 'text-white/60' : 'text-[#575C66]'}>Total</dt>
              <dd className="font-bold tabular-nums">
                <Amount value={active.total} currency={currency} tone="flow" />
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Floating Bottom-Right Zoom / Fit Capsule */}
      <div className={cn('absolute right-3.5 z-[1000] flex items-center gap-0.5 rounded-full p-1', showRail ? 'bottom-14' : 'bottom-3.5', glassPill)}>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => mapApi.current?.zoomIn()}
          className={cn('flex size-8 cursor-pointer items-center justify-center rounded-full text-sm font-bold', isDark ? 'hover:bg-white/12' : 'hover:bg-black/[0.06]')}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => mapApi.current?.zoomOut()}
          className={cn('flex size-8 cursor-pointer items-center justify-center rounded-full text-sm font-bold', isDark ? 'hover:bg-white/12' : 'hover:bg-black/[0.06]')}
        >
          −
        </button>
        <button
          type="button"
          aria-label="Fit all places"
          onClick={() => choose(null)}
          className={cn('flex size-8 cursor-pointer items-center justify-center rounded-full', isDark ? 'hover:bg-white/12' : 'hover:bg-black/[0.06]')}
        >
          <Icon name="globe-02" size={14} />
        </button>
      </div>

      {/* Scrollable Place Pill Rail */}
      {showRail && (
        <div
          className={cn(
            'no-scrollbar relative z-10 flex items-center gap-1.5 overflow-x-auto border-t px-3.5 py-2.5',
            isDark ? 'border-white/[0.08] bg-[#09090B]' : 'border-black/[0.07] bg-white'
          )}
        >
          <button
            type="button"
            onClick={() => choose(null)}
            aria-pressed={selectedId === null}
            className={cn(
              'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-bold transition-colors',
              selectedId === null
                ? isDark
                  ? 'bg-white text-[#09090B]'
                  : 'bg-[#111315] text-white'
                : isDark
                  ? 'bg-white/[0.07] text-white/75 hover:bg-white/[0.12]'
                  : 'bg-black/[0.05] text-[#474D57] hover:bg-black/[0.09]'
            )}
          >
            <Icon name="globe-02" size={13} />
            All
          </button>
          {locations.map(loc => {
            const isOn = selectedId === loc.id;
            return (
              <button
                key={loc.id}
                type="button"
                onPointerEnter={() => setHoveredId(loc.id)}
                onPointerLeave={() => setHoveredId(null)}
                onClick={() => choose(loc)}
                aria-pressed={isOn}
                className={cn(
                  'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-bold transition-colors',
                  isOn
                    ? isDark
                      ? 'bg-white text-[#09090B]'
                      : 'bg-[#111315] text-white'
                    : isDark
                      ? 'bg-white/[0.07] text-white/75 hover:bg-white/[0.12]'
                      : 'bg-black/[0.05] text-[#474D57] hover:bg-black/[0.09]'
                )}
              >
                <span aria-hidden="true">{loc.flagEmoji}</span>
                <span className="max-w-[120px] truncate">{loc.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
