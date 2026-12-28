import type { Currency, SmartPriceBinding } from '../types';
import { fetchWithTimeout } from './fetchWithTimeout';

export type SmartPriceSourceKind = 'json' | 'jsonld' | 'meta' | 'attr' | 'dom';

export interface SmartPriceCandidate {
  id: string;
  value: number;
  selector: string;
  context: string;
  score: number;
  source?: SmartPriceSourceKind;
  detectedCurrency?: Currency;
  suggestedMultiplier?: number;
  jsonPath?: string;
  altSelectors?: string[];
}

export interface SmartPageResult {
  body: string;
  contentType: string;
  isJson: boolean;
}

export interface SmartPriceFetchResult {
  price: number;
  rawPrice: number;
  detectedCurrency?: Currency;
  matchedSource: 'json' | 'jsonld' | 'selector' | 'fallback';
  usedSelector?: string;
}

export const normalizeDecimalString = (rawValue: string): string => {
  // Collapse standard/non-breaking/narrow spaces and Swiss apostrophes used as thousands separators.
  const cleaned = rawValue
    .replace(/[\s\u00a0\u202f'’]/g, '')
    .replace(/[^0-9.,-]/g, '');
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const decimalSeparator = lastDot > lastComma ? '.' : ',';
    const thousandsSeparator = decimalSeparator === '.' ? ',' : '.';
    return cleaned.split(thousandsSeparator).join('').replace(decimalSeparator, '.');
  }
  if (lastComma !== -1) {
    const commaCount = cleaned.split(',').length - 1;
    if (commaCount > 1) return cleaned.split(',').join('');
    // A single comma followed by exactly 3 trailing digits (e.g. "1,234") is thousands grouping in EN quotes.
    if (/^-?\d{1,3},\d{3}$/.test(cleaned)) return cleaned.replace(',', '');
    return cleaned.replace(',', '.');
  }
  if (lastDot !== -1) {
    const dotCount = cleaned.split('.').length - 1;
    return dotCount > 1 ? cleaned.split('.').join('') : cleaned;
  }
  return cleaned;
};

/** Strips common date/time tokens (including ISO `T` timestamps) so leading dates never shadow the price. */
const stripDatesAndTimes = (text: string): string =>
  text
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi, ' ')
    .replace(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{1,2}\.(?:19|20)\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');

export const parsePriceFromText = (text: string): number | null => {
  const withoutDates = stripDatesAndTimes(text);
  // Match digits allowing space / NBSP / apostrophe thousands groups (e.g. "1 234,56" or "1'234.56").
  const numericPart = withoutDates.match(/-?\d{1,3}(?:[\s\u00a0\u202f'’]\d{3})+(?:[.,]\d+)?|-?\d[\d.,]*/);
  if (!numericPart) return null;
  const parsed = parseFloat(normalizeDecimalString(numericPart[0]));
  return Number.isFinite(parsed) ? parsed : null;
};

const KNOWN_CURRENCIES = new Set<string>(['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'SEK', 'NOK', 'DKK', 'INR']);

/** Detects currency code and optional GBX pence multiplier from nearby text, ignoring FX pair labels like EUR/USD. */
export const detectCurrencyFromText = (text: string): { currency?: Currency; multiplier?: number; isPence?: boolean } => {
  const scrubbed = text.replace(/\b[A-Za-z]{3}\/[A-Za-z]{3}\b/g, ' ');
  if (/\bGB[Xp]\b/.test(scrubbed) || /\b\d[\d.,\s]*p\b(?!\w)/.test(scrubbed)) {
    return { currency: 'GBP' as Currency, multiplier: 0.01, isPence: true };
  }
  const codeMatch = scrubbed.match(/\b(EUR|USD|GBP|CHF|CAD|AUD|JPY|SEK|NOK|DKK|INR)\b/i);
  if (codeMatch) {
    const code = codeMatch[1].toUpperCase();
    if (KNOWN_CURRENCIES.has(code)) return { currency: code as Currency };
  }
  if (/€/.test(scrubbed)) return { currency: 'EUR' as Currency };
  if (/£/.test(scrubbed)) return { currency: 'GBP' as Currency };
  if (/¥/.test(scrubbed)) return { currency: 'JPY' as Currency };
  if (/₹/.test(scrubbed)) return { currency: 'INR' as Currency };
  if (/\bFr\./i.test(scrubbed)) return { currency: 'CHF' as Currency };
  if (/\$/.test(scrubbed)) return { currency: 'USD' as Currency };
  return {};
};

/** Reads the most likely price text from an element, supporting both attribute-based and text-based nodes. */
export const extractPriceText = (el: Element): string => {
  const attr =
    el.getAttribute('content')
    || el.getAttribute('data-price')
    || el.getAttribute('data-last')
    || el.getAttribute('data-value')
    || (el.tagName === 'DATA' || el.tagName === 'INPUT' ? el.getAttribute('value') : null);
  return (attr || el.textContent || '').trim();
};

const escapeCssIdent = (value: string): string => {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([^\w-])/g, '\\$1');
};

const isHashedClass = (cls: string): boolean =>
  cls.includes(':')
  || cls.includes('/')
  || cls.includes('[')
  || cls.length >= 24
  || /^(?:css|sc)-[a-z0-9]{5,}$/i.test(cls)
  || /_[a-z0-9]{5,}$/i.test(cls);

/** Builds a CSS selector path for an element so a chosen price node can be re-queried later. */
export const buildCssSelector = (el: Element | null): string => {
  if (!el || el.nodeType !== 1) return '';
  const parts: string[] = [];
  let curr: Element | null = el;

  while (curr && curr.nodeType === 1) {
    const tag = curr.tagName.toLowerCase();
    if (tag === 'body' || tag === 'html') break;

    const id = curr.getAttribute('id');
    const dataTestId = curr.getAttribute('data-testid');

    if (id) {
      parts.unshift(`#${escapeCssIdent(id)}`);
      break;
    }
    if (dataTestId) {
      parts.unshift(`[data-testid="${dataTestId.replace(/"/g, '\\"')}"]`);
      break;
    }

    const classes = Array.from(curr.classList || []).filter(c => !isHashedClass(c)).slice(0, 2);

    let segment = tag;
    if (classes.length) {
      segment += `.${classes.map(escapeCssIdent).join('.')}`;
    }

    const parent = curr.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter(sibling => sibling.tagName === curr!.tagName);
      if (siblings.length > 1) {
        const idx = siblings.indexOf(curr) + 1;
        segment += `:nth-of-type(${idx})`;
      }
    }

    parts.unshift(segment);
    curr = curr.parentElement;
  }

  return parts.length ? parts.join(' > ') : '';
};

/** Generates resilient semantic fallback selectors for an element. */
export const buildAltSelectors = (el: Element | null, primary: string): string[] => {
  if (!el || el.nodeType !== 1) return [];
  const alts = new Set<string>();
  const tag = el.tagName.toLowerCase();
  const semanticAttrs = ['itemprop', 'data-price', 'data-last', 'data-qa', 'data-cy', 'data-field', 'property', 'name'];
  for (const attr of semanticAttrs) {
    const val = el.getAttribute(attr);
    if (!val || val.length > 60) continue;
    const escaped = val.replace(/"/g, '\\"');
    const candidate = attr === 'data-price' || attr === 'data-last'
      ? `${tag}[${attr}]`
      : `${tag}[${attr}="${escaped}"]`;
    if (candidate !== primary) alts.add(candidate);
  }
  return [...alts];
};

const NON_CONTENT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'PATH',
  'G',
  'DEFS',
  'SYMBOL',
  'USE',
]);

const isInsideSkippedTag = (el: Element): boolean => {
  let curr: Element | null = el;
  while (curr) {
    if (NON_CONTENT_TAGS.has(curr.tagName.toUpperCase())) return true;
    curr = curr.parentElement;
  }
  return false;
};

const hasDirectNumericText = (el: Element): boolean =>
  Array.from(el.childNodes || []).some(
    node => node.nodeType === 3 && /\d/.test(node.textContent || ''),
  );

/** Safely walks a dot/bracket JSON path (e.g. `chart.result.0.meta.regularMarketPrice`). */
export const readJsonPath = (data: unknown, path: string): unknown => {
  if (!path.trim()) return undefined;
  const parts = path.split('.').map(p => p.trim()).filter(Boolean);
  let curr: unknown = data;
  for (const part of parts) {
    if (curr === null || typeof curr !== 'object') return undefined;
    if (Array.isArray(curr)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= curr.length) return undefined;
      curr = curr[idx];
    } else {
      curr = (curr as Record<string, unknown>)[part];
    }
  }
  return curr;
};

const PRICE_KEY_RE = /(price|last|nav|close|quote|spot|ask|bid|regularmarketprice|rate|value)/i;
const IGNORE_KEY_RE = /(change|diff|pct|percent|volume|cap|time|date|timestamp|id|count|high|low|52|open|year|month|day)/i;

/** Extracts ranked numeric candidates from a JSON payload (API endpoint or JSON-LD block). */
export const extractJsonPriceCandidates = (data: unknown, maxDepth = 6, prefix = ''): SmartPriceCandidate[] => {
  const results: SmartPriceCandidate[] = [];
  const walk = (node: unknown, path: string, depth: number, parentObj?: Record<string, unknown>) => {
    if (depth > maxDepth || node === null || node === undefined || results.length >= 60) return;
    if (typeof node === 'object') {
      if (Array.isArray(node)) {
        node.slice(0, 12).forEach((item, i) => walk(item, path ? `${path}.${i}` : String(i), depth + 1));
      } else {
        const rec = node as Record<string, unknown>;
        for (const [key, val] of Object.entries(rec)) {
          walk(val, path ? `${path}.${key}` : key, depth + 1, rec);
        }
      }
      return;
    }

    const leafKey = path.split('.').pop() || '';
    if (IGNORE_KEY_RE.test(leafKey)) return;

    const num = typeof node === 'number'
      ? (Number.isFinite(node) ? node : null)
      : typeof node === 'string' && node.length <= 32
        ? parsePriceFromText(node)
        : null;
    if (num === null || num <= 0) return;

    let score = PRICE_KEY_RE.test(leafKey) ? 6 : 1;
    let detectedCurrency: Currency | undefined;
    let suggestedMultiplier: number | undefined;
    const siblingCurr = parentObj && (parentObj.priceCurrency ?? parentObj.currency ?? parentObj.currencyCode);
    if (typeof siblingCurr === 'string') {
      const det = detectCurrencyFromText(siblingCurr);
      detectedCurrency = det.currency;
      suggestedMultiplier = det.multiplier;
      if (detectedCurrency) score += 3;
    }
    if (PRICE_KEY_RE.test(leafKey) && /(price|last|nav|regularmarketprice)/i.test(leafKey)) score += 2;

    const fullPath = prefix ? `${prefix}:${path}` : path;
    results.push({
      id: `json-${results.length}-${fullPath}`,
      value: num,
      selector: fullPath,
      jsonPath: path,
      context: `${path} = ${String(node)}`,
      score,
      source: prefix === 'jsonld' ? 'jsonld' : 'json',
      detectedCurrency,
      suggestedMultiplier,
    });
  };
  walk(data, '', 0);
  return results.sort((a, b) => b.score - a.score || a.jsonPath!.length - b.jsonPath!.length).slice(0, 15);
};

/** Parses `<script type="application/ld+json">` blocks safely for structured Schema.org price metadata. */
const extractJsonLdCandidates = (doc: Document): SmartPriceCandidate[] => {
  const out: SmartPriceCandidate[] = [];
  if (typeof doc.querySelectorAll !== 'function') return out;
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((script, idx) => {
    const raw = (script.textContent || '').trim();
    if (!raw || raw.length > 500_000) return;
    try {
      const parsed = JSON.parse(raw);
      const found = extractJsonPriceCandidates(parsed, 6, 'jsonld')
        .filter(c => c.score >= 6)
        .slice(0, 5)
        .map(c => ({ ...c, id: `jsonld-${idx}-${c.jsonPath}`, selector: `jsonld:${idx}:${c.jsonPath}` }));
      out.push(...found);
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  });
  return out;
};

/** Scans a parsed HTML document for ranked, deduplicated candidate holding prices. */
export const extractPriceCandidates = (doc: Document): SmartPriceCandidate[] => {
  const candidates: SmartPriceCandidate[] = [...extractJsonLdCandidates(doc)];

  const scoreText = (text: string, el: Element) => {
    let score = 0;
    const hintsOf = (node: Element) =>
      `${node.getAttribute('id') || ''} ${node.getAttribute('class') || ''} ${node.getAttribute('aria-label') || ''}`;
    const parent = el.parentElement;
    // The currency or label often sits in a sibling node: <span>40.59</span><span>EUR</span>, or a "Kurs Geld" table cell.
    const parentText = (parent?.textContent || '').replace(/\s+/g, ' ').trim();
    const nearby = parentText.length <= 60 ? parentText : text;
    const attrHints = `${hintsOf(el)} ${parent ? hintsOf(parent) : ''}`;
    // Pair names such as "EUR/USD" or "BTC/USD" label a ticker, they don't mark a price's currency.
    const hasCurrency = /[€$£¥₹]|\b(eur|usd|gbp|gbx|chf|cad|aud|sek|nok|dkk|jpy)\b/i.test(nearby.replace(/\b\w+\/\w+\b/g, ' '));
    const hasPriceWord = /(last|aktuell|nav|kurs|quote|bid|ask|preis|price|close|spot|wert|value)/i.test(`${nearby} ${attrHints}`);
    // Numbers near these words are changes, ranges or terms, not the current price.
    const isOtherFigure = /\b(diff|change|chg|ausgabe\w*|issue|strike|basis\w*|nominal|hoch|tief|high|low|52w?)\b/i.test(
      `${nearby} ${attrHints}`,
    );

    if (hasCurrency) score += 3;
    if (hasPriceWord) score += 2;
    if (/[.,]\d{1,6}\b/.test(stripDatesAndTimes(text))) score += 2;
    if (text.length <= 24) score += 1;
    if (['strong', 'b', 'h1', 'h2', 'h3', 'h4'].includes(el.tagName.toLowerCase())) score += 1;
    if (/%/.test(text) && !hasCurrency && !hasPriceWord) score -= 2;
    if (isOtherFigure) score -= 2;
    if (text.split(' ').length > 6) score -= 3; // a sentence, not a quote
    return score;
  };

  const registerCandidate = (el: Element, rawText: string, source: SmartPriceSourceKind, scoreBoost = 0) => {
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (/^[+-]?\s*\d[\d.,]*\s*%$/.test(text)) return;
    if (/^(19|20)\d{2}$/.test(text)) return;

    const price = parsePriceFromText(text);
    if (price === null || price <= 0) return;

    const selector = buildCssSelector(el);
    if (!selector) return;

    const parentText = (el.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
    const currInfo = detectCurrencyFromText(parentText.length <= 60 ? parentText : text);
    const altSelectors = buildAltSelectors(el, selector);
    const context = text.length > 80 ? `${text.slice(0, 77)}…` : text;
    candidates.push({
      id: `${candidates.length}-${selector}`,
      value: price,
      selector,
      altSelectors: altSelectors.length ? altSelectors : undefined,
      context,
      score: scoreText(text, el) + scoreBoost,
      source,
      detectedCurrency: currInfo.currency,
      suggestedMultiplier: currInfo.multiplier,
    });
  };

  const attributeSelectors = ['[data-price]', '[data-last]', '[data-value]', '[itemprop="price"]'];
  attributeSelectors.forEach(sel => {
    doc.querySelectorAll(sel).forEach(el => {
      if (isInsideSkippedTag(el)) return;
      const text = extractPriceText(el);
      if (text) registerCandidate(el, text, 'attr', 3);
    });
  });

  doc.querySelectorAll('meta[itemprop="price"], meta[property="product:price:amount"], meta[property="og:price:amount"], meta[name="price"]').forEach(el => {
    const content = el.getAttribute('content') || '';
    if (content) registerCandidate(el, content, 'meta', 3);
  });

  const bodyElements = Array.from(doc.querySelectorAll('body *'));
  let inspected = 0;
  for (const el of bodyElements) {
    if (inspected >= 10_000) break;
    if (isInsideSkippedTag(el)) continue;
    inspected++;

    const text = (el.textContent || '').trim();
    if (!text || text.length > 120 || !/\d/.test(text)) continue;

    // Skip outer container wrappers when a child element already holds the same text or price.
    if (el.children.length > 0 && !hasDirectNumericText(el)) {
      const childHasNumber = Array.from(el.children).some(child => {
        const childText = (child.textContent || '').trim();
        return childText.length > 0 && parsePriceFromText(childText) !== null;
      });
      if (childHasNumber) continue;
    }

    registerCandidate(el, text, 'dom');
  }

  const deduped = new Map<string, SmartPriceCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.value}|${candidate.context.toLowerCase()}`;
    const existing = deduped.get(key);
    if (!existing || candidate.score > existing.score) {
      deduped.set(key, candidate);
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => b.score - a.score || a.context.length - b.context.length)
    .slice(0, 15);
};

/** Fetches a remote HTML/JSON page via Crystal's SSRF-guarded backend proxy, preserving server error messages. */
export const fetchSmartPage = async (params: { url: string; cookies?: string; symbol?: string }): Promise<SmartPageResult> => {
  const response = await fetchWithTimeout('/api/smart-fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: params.url,
      ...(params.cookies ? { cookies: params.cookies } : {}),
      ...(params.symbol ? { symbol: params.symbol } : {}),
    }),
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.error || body?.message || '';
    } catch {
      // Non-JSON response; fall back to HTTP status.
    }
    throw new Error(detail || `Request failed with status ${response.status}`);
  }
  const body = await response.text();
  const contentType = (response.headers.get('X-Smart-Fetch-Content-Type') || '').toLowerCase();
  const trimmed = body.trimStart();
  const isJson = contentType.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[');
  return { body, contentType, isJson };
};

export const saveSmartCookie = async (symbol: string, cookies: string): Promise<void> => {
  const response = await fetchWithTimeout(`/api/smart-fetch/cookies/${encodeURIComponent(symbol.trim().toUpperCase())}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies }),
  });
  if (!response.ok) throw new Error('Could not save encrypted cookie.');
};

export const deleteSmartCookie = async (symbol: string): Promise<void> => {
  await fetchWithTimeout(`/api/smart-fetch/cookies/${encodeURIComponent(symbol.trim().toUpperCase())}`, {
    method: 'DELETE',
  });
};

const safeQuerySelector = (doc: Document, selector: string): Element | null => {
  try {
    return doc.querySelector(selector);
  } catch {
    return null;
  }
};

/** Evaluates a saved binding against an already-fetched page result with fallback selectors and JSON-LD/JSON support. */
export const extractBoundPrice = (
  symbol: string,
  page: SmartPageResult,
  binding: Pick<SmartPriceBinding, 'selector' | 'sourceKind' | 'jsonPath' | 'altSelectors' | 'detectedCurrency' | 'multiplier'>,
): SmartPriceFetchResult => {
  const mult = typeof binding.multiplier === 'number' && Number.isFinite(binding.multiplier) && binding.multiplier > 0
    ? binding.multiplier
    : 1;

  if (binding.sourceKind === 'json' || (page.isJson && binding.jsonPath)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(page.body);
    } catch {
      throw new Error(`Response for ${symbol} was not valid JSON.`);
    }
    const raw = readJsonPath(parsed, binding.jsonPath || binding.selector);
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? parsePriceFromText(raw) : null;
    if (num === null || num <= 0 || !Number.isFinite(num)) {
      throw new Error(`JSON path "${binding.jsonPath || binding.selector}" for ${symbol} did not return a positive price.`);
    }
    return {
      price: num * mult,
      rawPrice: num,
      detectedCurrency: binding.detectedCurrency,
      matchedSource: 'json',
      usedSelector: binding.jsonPath || binding.selector,
    };
  }

  const doc = new DOMParser().parseFromString(page.body, 'text/html');

  if (binding.sourceKind === 'jsonld' || binding.selector.startsWith('jsonld:')) {
    const match = binding.selector.match(/^jsonld:(\d+):(.+)$/);
    if (match) {
      const idx = Number(match[1]);
      const jsonPath = binding.jsonPath || match[2];
      const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
      const rawScript = scripts[idx]?.textContent || '';
      if (rawScript) {
        try {
          const val = readJsonPath(JSON.parse(rawScript), jsonPath);
          const num = typeof val === 'number' ? val : typeof val === 'string' ? parsePriceFromText(val) : null;
          if (num !== null && num > 0 && Number.isFinite(num)) {
            return {
              price: num * mult,
              rawPrice: num,
              detectedCurrency: binding.detectedCurrency,
              matchedSource: 'jsonld',
              usedSelector: binding.selector,
            };
          }
        } catch {
          // Fall through to CSS/fallback selectors.
        }
      }
    }
  }

  const trySelectors = [binding.selector, ...(binding.altSelectors ?? [])].filter(Boolean);
  for (let i = 0; i < trySelectors.length; i += 1) {
    const sel = trySelectors[i];
    const element = safeQuerySelector(doc, sel);
    if (!element) continue;
    const rawText = extractPriceText(element);
    const parsedPrice = parsePriceFromText(rawText);
    if (parsedPrice !== null && parsedPrice > 0 && Number.isFinite(parsedPrice)) {
      const parentText = (element.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
      const currInfo = detectCurrencyFromText(parentText.length <= 60 ? parentText : rawText);
      const effMult = typeof binding.multiplier === 'number' ? mult : (currInfo.multiplier ?? 1);
      return {
        price: parsedPrice * effMult,
        rawPrice: parsedPrice,
        detectedCurrency: binding.detectedCurrency || currInfo.currency,
        matchedSource: i === 0 ? 'selector' : 'fallback',
        usedSelector: sel,
      };
    }
  }

  throw new Error(`Saved selector for ${symbol} no longer matches`);
};

/** Reads full price + metadata from a saved binding, converting currency if needed. */
export const fetchSmartPriceDetails = async (
  symbol: string,
  binding: Pick<SmartPriceBinding, 'url' | 'selector' | 'sourceKind' | 'jsonPath' | 'altSelectors' | 'detectedCurrency' | 'multiplier' | 'cookies'>,
): Promise<SmartPriceFetchResult> => {
  const page = await fetchSmartPage({ url: binding.url, cookies: binding.cookies, symbol });
  return extractBoundPrice(symbol, page, binding);
};

/** Reads a price from a saved page and selector, for holdings no price feed covers. */
export const fetchSmartPrice = async (
  symbol: string,
  binding: Pick<SmartPriceBinding, 'url' | 'selector' | 'sourceKind' | 'jsonPath' | 'altSelectors' | 'detectedCurrency' | 'multiplier' | 'cookies'>,
): Promise<number> => {
  const result = await fetchSmartPriceDetails(symbol, binding);
  return result.price;
};
