import type { IconSvgElement } from '@hugeicons/react';

declare global {
  const __HUGEICONS_CATALOG_VERSION__: string | undefined;
}

type RawIconNode = [string, Record<string, string | number>];
type RawShard = Record<string, RawIconNode[]>;

interface LoadedShard {
  byName: Map<string, IconSvgElement>;
  byLower: Map<string, IconSvgElement>;
}

const getCatalogBaseUrl = (): string => {
  const version = typeof __HUGEICONS_CATALOG_VERSION__ !== 'undefined' ? __HUGEICONS_CATALOG_VERSION__ : '4.3.5';
  return `/assets/hugeicons/${version}`;
};

export const shardForIconName = (name: string): string => {
  const trimmed = name.trim();
  if (!trimmed) return '_';
  const ch = trimmed.charAt(0).toLowerCase();
  return ch >= 'a' && ch <= 'z' ? ch : '_';
};

/** Normalize an icon identifier into a lowercase alphanumeric comparison key (strips trailing "Icon"). */
export const normalizeIconKey = (name: string): string =>
  name
    .trim()
    .replace(/Icon$/i, '')
    .replace(/[_\-\s]+/g, '')
    .toLowerCase();

/** Turn a PascalCase Hugeicons name (e.g. "FerryBoat", "AirplaneTakeOff01") into a readable label. */
export const formatHugeiconLabel = (name: string): string =>
  name
    .replace(/Icon$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d+)/g, '$1 $2')
    .trim();

/** Simple English plural-to-singular stem so searches like "ferries" match "FerryBoat". */
export const stemIconToken = (token: string): string => {
  const t = token.toLowerCase();
  if (t.length <= 3) return t;
  if (t.length > 4 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length > 4 && (t.endsWith('sses') || t.endsWith('ches') || t.endsWith('shes') || t.endsWith('xes') || t.endsWith('zes'))) {
    return t.slice(0, -2);
  }
  if (t.length > 3 && t.endsWith('es') && (t.endsWith('buses') || t.endsWith('gases'))) {
    return t.slice(0, -2);
  }
  if (t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) {
    return t.slice(0, -1);
  }
  return t;
};

export const tokenizeIconQuery = (query: string): string[] => {
  const parts = query
    .trim()
    .toLowerCase()
    .split(/[\s_\-/]+/)
    .filter(Boolean);
  return parts;
};

const scoreMatch = (
  name: string,
  nameLower: string,
  labelLower: string,
  words: string[],
  tokens: string[],
  stemmedTokens: string[]
): number | null => {
  const compactQuery = tokens.join('');
  const compactStemmed = stemmedTokens.join('');

  if (nameLower === compactQuery || nameLower === compactStemmed) return 0;

  let bestScore = 100;
  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i];
    const stem = stemmedTokens[i];
    const rawHit = nameLower.includes(raw) || labelLower.includes(raw);
    const stemHit = stem !== raw && (nameLower.includes(stem) || labelLower.includes(stem));
    if (!rawHit && !stemHit) return null;

    const candidate = rawHit ? raw : stem;
    if (nameLower.startsWith(candidate)) {
      bestScore = Math.min(bestScore, rawHit ? 10 : 15);
    } else if (words.some(w => w === candidate)) {
      bestScore = Math.min(bestScore, rawHit ? 20 : 25);
    } else if (words.some(w => w.startsWith(candidate))) {
      bestScore = Math.min(bestScore, rawHit ? 30 : 35);
    } else {
      bestScore = Math.min(bestScore, rawHit ? 50 : 55);
    }
  }

  // Bonus when the full multi-word query matches in order at the start of the name.
  if (tokens.length > 1 && (nameLower.startsWith(compactQuery) || nameLower.startsWith(compactStemmed))) {
    bestScore = Math.min(bestScore, 5);
  }

  // Slight preference for shorter, simpler icon names (e.g. "Boat" before "SailboatOffshore").
  return bestScore + Math.min(name.length, 40) * 0.01;
};

export interface HugeiconSearchResult {
  items: string[];
  total: number;
}

export const searchHugeiconNames = (
  names: readonly string[],
  query: string,
  options?: { limit?: number; exclude?: ReadonlySet<string> }
): HugeiconSearchResult => {
  const tokens = tokenizeIconQuery(query);
  const exclude = options?.exclude;
  const limit = options?.limit;

  if (tokens.length === 0) {
    const filtered = exclude ? names.filter(n => !exclude.has(n.toLowerCase())) : names;
    return {
      items: limit !== undefined ? filtered.slice(0, limit) : [...filtered],
      total: filtered.length,
    };
  }

  const stemmedTokens = tokens.map(stemIconToken);
  const scored: Array<{ name: string; score: number }> = [];

  for (const name of names) {
    const nameLower = name.toLowerCase();
    if (exclude && exclude.has(nameLower)) continue;
    const labelLower = formatHugeiconLabel(name).toLowerCase();
    const words = labelLower.split(' ');
    const score = scoreMatch(name, nameLower, labelLower, words, tokens, stemmedTokens);
    if (score !== null) {
      scored.push({ name, score });
    }
  }

  scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  const items = limit !== undefined ? scored.slice(0, limit).map(s => s.name) : scored.map(s => s.name);
  return { items, total: scored.length };
};

// --- Runtime catalog index & sharded SVG loader ---

const hydrateIcon = (nodes: RawIconNode[]): IconSvgElement =>
  nodes.map(([tag, attrs], index) => [tag, { ...attrs, key: String(index) }]) as unknown as IconSvgElement;

let cachedIndex: string[] | null = null;
let indexPromise: Promise<string[]> | null = null;

const loadedShards = new Map<string, LoadedShard>();
const failedShards = new Set<string>();
const shardPromises = new Map<string, Promise<LoadedShard | null>>();
const shardListeners = new Map<string, Set<() => void>>();

const notifyShardListeners = (shard: string) => {
  const listeners = shardListeners.get(shard);
  if (!listeners) return;
  for (const listener of Array.from(listeners)) {
    listener();
  }
};

export const getCachedHugeiconIndex = (): string[] | null => cachedIndex;

export const loadHugeiconIndex = (): Promise<string[]> => {
  if (cachedIndex) return Promise.resolve(cachedIndex);
  if (indexPromise) return indexPromise;

  indexPromise = fetch(`${getCatalogBaseUrl()}/index.json`)
    .then(async res => {
      if (!res.ok) throw new Error(`Failed to load Hugeicons index (${res.status})`);
      const data = (await res.json()) as string[];
      cachedIndex = data;
      return data;
    })
    .catch(err => {
      indexPromise = null;
      throw err;
    });

  return indexPromise;
};

export const loadHugeiconShard = (shard: string): Promise<LoadedShard | null> => {
  const key = shard.toLowerCase();
  const existing = loadedShards.get(key);
  if (existing) return Promise.resolve(existing);
  const inflight = shardPromises.get(key);
  if (inflight) return inflight;

  const promise = fetch(`${getCatalogBaseUrl()}/shards/${key}.json`)
    .then(async res => {
      if (!res.ok) throw new Error(`Failed to load Hugeicons shard "${key}" (${res.status})`);
      const raw = (await res.json()) as RawShard;
      const byName = new Map<string, IconSvgElement>();
      const byLower = new Map<string, IconSvgElement>();

      for (const [name, nodes] of Object.entries(raw)) {
        const icon = hydrateIcon(nodes);
        byName.set(name, icon);
        byLower.set(normalizeIconKey(name), icon);
      }

      const loaded: LoadedShard = { byName, byLower };
      loadedShards.set(key, loaded);
      failedShards.delete(key);
      shardPromises.delete(key);
      notifyShardListeners(key);
      return loaded;
    })
    .catch(() => {
      failedShards.add(key);
      shardPromises.delete(key);
      notifyShardListeners(key);
      return null;
    });

  shardPromises.set(key, promise);
  return promise;
};

export const preloadHugeiconShardsForNames = (names: readonly string[]): void => {
  const needed = new Set<string>();
  for (const name of names) {
    const shard = shardForIconName(name);
    if (!loadedShards.has(shard) && !shardPromises.has(shard)) {
      needed.add(shard);
    }
  }
  for (const shard of needed) {
    void loadHugeiconShard(shard);
  }
};

export type DynamicIconStatus = 'ready' | 'loading' | 'missing';

export const lookupDynamicHugeicon = (name: string): { icon?: IconSvgElement; status: DynamicIconStatus } => {
  const cleaned = name.trim();
  if (!cleaned || !/^[a-zA-Z0-9][a-zA-Z0-9_\-\s]*$/.test(cleaned)) {
    return { status: 'missing' };
  }

  const shard = shardForIconName(cleaned);
  const loaded = loadedShards.get(shard);
  if (!loaded) {
    if (failedShards.has(shard)) return { status: 'missing' };
    return { status: 'loading' };
  }

  const stripped = cleaned.replace(/Icon$/i, '');
  const icon = loaded.byName.get(stripped) || loaded.byLower.get(normalizeIconKey(stripped));
  return icon ? { icon, status: 'ready' } : { status: 'missing' };
};

export const subscribeToHugeiconShard = (shard: string, listener: () => void): (() => void) => {
  const key = shard.toLowerCase();
  let set = shardListeners.get(key);
  if (!set) {
    set = new Set();
    shardListeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) shardListeners.delete(key);
  };
};
