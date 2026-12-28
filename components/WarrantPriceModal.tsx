import React, { useEffect, useRef, useState } from 'react';
import type { Currency, SmartPriceBinding } from '../types';
import { CURRENCY_OPTIONS } from '../constants';
import { convertCurrency, formatCurrency, toLocalISOString } from '../utils';
import { usePreferencesContext, usePreferencesSelector } from '../contexts/DomainProviders';
import {
    deleteSmartCookie,
    extractBoundPrice,
    extractJsonPriceCandidates,
    extractPriceCandidates,
    fetchSmartPage,
    normalizeDecimalString,
    saveSmartCookie,
    type SmartPageResult,
    type SmartPriceCandidate,
    type SmartPriceSourceKind,
} from '../utils/smartPrice';
import { fetchBestQuote } from '../src/services/twelveDataService';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { AmountInput, DateInput, Radio, RadioGroup, Switch, Textarea, TextInput } from './ui/Fields';
import { SidePanel } from './ui/Overlays';
import { SmoothTab, type SwipeTabItem } from './ui/smooth-tab';

const MODES: SwipeTabItem[] = [{ id: 'single', title: 'One price' }, { id: 'bulk', title: 'Many prices' }];
const SUPPORTED_CURRENCIES = CURRENCY_OPTIONS.map(option => option.split(' ')[0]);

const SOURCE_LABEL: Record<SmartPriceSourceKind, string> = {
    json: 'JSON',
    jsonld: 'JSON-LD',
    meta: 'meta',
    attr: 'attr',
    dom: 'HTML',
};

interface WarrantPriceModalProps {
    onClose: () => void;
    onSave: (isin: string, price: number | null | { date: string; price: number }[], date?: string) => void;
    isin: string;
    name: string;
    initialEntry?: { date: string; price: number } | null;
    manualPrice?: number;
}

/** Logs a holding's price by hand, in bulk, from Twelve Data or from a saved web/JSON page. Prices are kept in the holding's currency (D-026). */
const WarrantPriceModal: React.FC<WarrantPriceModalProps> = ({ onClose, onSave, isin, name, initialEntry, manualPrice }) => {
    const [mode, setMode] = useState<'single' | 'bulk'>('single');
    const [newPrice, setNewPrice] = useState(
        initialEntry
            ? String(initialEntry.price)
            : (manualPrice !== undefined && manualPrice !== null ? String(manualPrice) : '')
    );
    const [date, setDate] = useState(initialEntry ? initialEntry.date : toLocalISOString(new Date()));
    const [bulkData, setBulkData] = useState('');
    const [bulkPreview, setBulkPreview] = useState<{ date: string; price: number }[]>([]);
    const [isFetching, setIsFetching] = useState(false);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [isSmartFetcherOpen, setIsSmartFetcherOpen] = useState(false);
    const [smartFetcherUrl, setSmartFetcherUrl] = useState('');
    const [smartFetcherCookies, setSmartFetcherCookies] = useState('');
    const [manualSelector, setManualSelector] = useState('');
    const [multiplierInput, setMultiplierInput] = useState('1');
    const [smartFetcherCandidates, setSmartFetcherCandidates] = useState<SmartPriceCandidate[]>([]);
    const [smartFetcherSelection, setSmartFetcherSelection] = useState<string | null>(null);
    const [smartFetcherStatus, setSmartFetcherStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const [smartFetcherError, setSmartFetcherError] = useState<string | null>(null);
    const [smartFetcherWarning, setSmartFetcherWarning] = useState<string | null>(null);
    const [smartFetcherBinding, setSmartFetcherBinding] = useState<SmartPriceBinding | null>(null);
    const [lastScannedIsJson, setLastScannedIsJson] = useState(false);

    const { preferences, setPreferences } = usePreferencesContext();
    const twelveDataApiKey = usePreferencesSelector(p => p.twelveDataApiKey || '');
    const [twelveDataTicker, setTwelveDataTicker] = useState(preferences.investmentPriceConfigs?.[isin]?.ticker || isin);
    const [exchange, setExchange] = useState(preferences.investmentPriceConfigs?.[isin]?.exchange || '');
    const currency = preferences.investmentPriceConfigs?.[isin]?.currency ?? 'EUR';
    const [priceLocked, setPriceLocked] = useState(Boolean(preferences.investmentPriceConfigs?.[isin]?.locked));
    const startPrice = useRef(newPrice);

    const sanitizeForStorage = (binding: SmartPriceBinding): SmartPriceBinding => {
        const { cookies: _dropped, ...clean } = binding;
        return clean;
    };

    const persistSmartBinding = (binding: SmartPriceBinding) => {
        const clean = sanitizeForStorage(binding);
        setPreferences(prev => {
            const currentBindings = prev.smartPriceBindings || {};
            const currentConfigs = prev.investmentPriceConfigs || {};
            return {
                ...prev,
                smartPriceBindings: {
                    ...currentBindings,
                    [isin]: clean,
                },
                investmentPriceConfigs: {
                    ...currentConfigs,
                    [isin]: {
                        ...(currentConfigs[isin] || {}),
                        source: 'web',
                        binding: clean,
                    },
                },
            };
        });
        // Never mirror cookies into localStorage; only cache non-secret selector metadata.
        try {
            const stored = localStorage.getItem('smartPriceBindings');
            const parsed = stored ? (JSON.parse(stored) as Record<string, SmartPriceBinding>) : {};
            parsed[isin] = clean;
            localStorage.setItem('smartPriceBindings', JSON.stringify(parsed));
        } catch (err) {
            console.error('Failed to cache smart price binding', err);
        }
        setSmartFetcherBinding(clean);
    };

    // Hydrate saved binding (and migrate any legacy plaintext cookies into the encrypted server vault).
    useEffect(() => {
        try {
            const syncedBinding = preferences.smartPriceBindings?.[isin] || preferences.investmentPriceConfigs?.[isin]?.binding;
            if (syncedBinding) {
                setSmartFetcherBinding(syncedBinding);
                setSmartFetcherUrl(syncedBinding.url || '');
                setManualSelector(syncedBinding.jsonPath || syncedBinding.selector || '');
                setMultiplierInput(String(syncedBinding.multiplier ?? 1));
                if (syncedBinding.cookies) {
                    const legacyCookie = syncedBinding.cookies;
                    void saveSmartCookie(isin, legacyCookie)
                        .then(() => persistSmartBinding({ ...sanitizeForStorage(syncedBinding), hasCookies: true }))
                        .catch(err => console.error('Failed to migrate legacy cookie to encrypted vault', err));
                }
                return;
            }

            const stored = localStorage.getItem('smartPriceBindings');
            if (stored) {
                const parsed = JSON.parse(stored) as Record<string, SmartPriceBinding>;
                const localBinding = parsed[isin];
                if (localBinding) {
                    const clean = sanitizeForStorage(localBinding);
                    setSmartFetcherBinding(clean);
                    setSmartFetcherUrl(clean.url || '');
                    setManualSelector(clean.jsonPath || clean.selector || '');
                    setMultiplierInput(String(clean.multiplier ?? 1));
                    if (localBinding.cookies) {
                        void saveSmartCookie(isin, localBinding.cookies)
                            .then(() => persistSmartBinding({ ...clean, hasCookies: true }))
                            .catch(() => persistSmartBinding(clean));
                    } else {
                        persistSmartBinding(clean);
                    }
                }
            }
        } catch (err) {
            console.error('Failed to parse smart price bindings', err);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isin]);

    // Parse Bulk Data
    useEffect(() => {
        if (mode !== 'bulk') return;
        const lines = bulkData.split('\n');
        const parsed: { date: string; price: number }[] = [];
        lines.forEach(line => {
            const trimmed = line.trim();
            if (!trimmed) return;
            const parts = trimmed.split(/\t|\s{2,}|\s+/);
            if (parts.length >= 2) {
                const d = parts[0].trim();
                const p = parseFloat(normalizeDecimalString(parts[1].trim()));
                if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(p) && p > 0) {
                    parsed.push({ date: d, price: p });
                }
            }
        });
        setBulkPreview(parsed);
    }, [bulkData, mode]);

    const removeSmartBinding = () => {
        try {
            if (smartFetcherBinding?.hasCookies) {
                void deleteSmartCookie(isin).catch(() => undefined);
            }
            setPreferences(prev => {
                const nextBindings = { ...(prev.smartPriceBindings || {}) };
                delete nextBindings[isin];
                const nextConfigs = { ...(prev.investmentPriceConfigs || {}) };
                if (nextConfigs[isin]) {
                    const { binding: _b, ...rest } = nextConfigs[isin];
                    nextConfigs[isin] = {
                        ...rest,
                        ...(rest.source === 'web' ? { source: undefined } : {}),
                    };
                }
                return {
                    ...prev,
                    smartPriceBindings: nextBindings,
                    investmentPriceConfigs: nextConfigs,
                };
            });

            const stored = localStorage.getItem('smartPriceBindings');
            if (stored) {
                const parsed = JSON.parse(stored) as Record<string, SmartPriceBinding>;
                delete parsed[isin];
                localStorage.setItem('smartPriceBindings', JSON.stringify(parsed));
            }

            setSmartFetcherBinding(null);
            setSmartFetcherUrl('');
            setSmartFetcherCookies('');
            setManualSelector('');
            setMultiplierInput('1');
            setSmartFetcherCandidates([]);
            setSmartFetcherSelection(null);
            setSmartFetcherWarning(null);
        } catch (err) {
            console.error('Failed to remove smart price binding', err);
        }
    };

    const persistTwelveDataTicker = (ticker: string, tickerExchange: string) => {
        const cleaned = ticker.trim().toUpperCase();
        setTwelveDataTicker(cleaned);
        if (cleaned) {
            setPreferences(prev => {
                const currentConfigs = prev.investmentPriceConfigs || {};
                return {
                    ...prev,
                    investmentPriceConfigs: {
                        ...currentConfigs,
                        [isin]: {
                            ...(currentConfigs[isin] || {}),
                            source: 'twelvedata',
                            ticker: cleaned,
                            exchange: tickerExchange.trim() || undefined,
                        },
                    },
                };
            });
        }
    };

    const checkWildJump = (candidatePrice: number, sourceCurrency?: Currency) => {
        const reference = smartFetcherBinding?.lastFetchedPrice ?? manualPrice;
        if (!reference || reference <= 0 || candidatePrice <= 0) {
            setSmartFetcherWarning(null);
            return;
        }
        const diffRatio = Math.abs(candidatePrice - reference) / reference;
        if (diffRatio > 0.5) {
            const pct = Math.round(diffRatio * 100);
            const currNote = sourceCurrency && sourceCurrency !== currency ? ` (converted from ${sourceCurrency})` : '';
            setSmartFetcherWarning(`Heads up: ${formatCurrency(candidatePrice, currency)}${currNote} is ${pct}% away from ${formatCurrency(reference, currency)}. Verify currency and multiplier before saving.`);
        } else {
            setSmartFetcherWarning(null);
        }
    };

    const hydrateSmartFetcher = (page: SmartPageResult) => {
        setLastScannedIsJson(page.isJson);
        let topCandidates: SmartPriceCandidate[] = [];
        if (page.isJson) {
            try {
                topCandidates = extractJsonPriceCandidates(JSON.parse(page.body));
            } catch {
                topCandidates = [];
            }
        } else {
            const doc = new DOMParser().parseFromString(page.body, 'text/html');
            topCandidates = extractPriceCandidates(doc);
        }

        setSmartFetcherCandidates(topCandidates);
        setSmartFetcherSelection(topCandidates[0]?.id || null);
        setSmartFetcherStatus(topCandidates.length ? 'ready' : 'error');
        if (!topCandidates.length) {
            setSmartFetcherError(page.isJson
                ? 'No positive numeric price fields were found in that JSON response. Try entering a JSON path below.'
                : 'No obvious price values were found on that page. Note that JavaScript-only apps may need a JSON endpoint or API key.');
        }
    };

    const handleSmartFetcher = async (opts?: { useSavedSelector?: boolean; testManualSelector?: boolean }) => {
        const targetUrl = (opts?.useSavedSelector && smartFetcherBinding?.url) || smartFetcherUrl.trim() || smartFetcherBinding?.url || '';
        const inlineCookies = smartFetcherCookies.trim();
        if (!targetUrl) {
            setSmartFetcherError('Provide a page or JSON URL to scan for prices.');
            return;
        }
        setSmartFetcherStatus('loading');
        setSmartFetcherError(null);
        setSmartFetcherWarning(null);
        if (!opts?.testManualSelector) setSmartFetcherCandidates([]);

        try {
            const page = await fetchSmartPage({
                url: targetUrl,
                symbol: isin,
                ...(inlineCookies ? { cookies: inlineCookies } : {}),
            });

            if (opts?.testManualSelector && manualSelector.trim()) {
                const parsedMult = parseFloat(normalizeDecimalString(multiplierInput));
                const mult = Number.isFinite(parsedMult) && parsedMult > 0 ? parsedMult : 1;
                const extracted = extractBoundPrice(isin, page, {
                    selector: manualSelector.trim(),
                    sourceKind: page.isJson ? 'json' : manualSelector.trim().startsWith('jsonld:') ? 'jsonld' : 'selector',
                    jsonPath: page.isJson ? manualSelector.trim() : undefined,
                    multiplier: mult,
                });
                const converted = extracted.detectedCurrency && extracted.detectedCurrency !== currency
                    ? convertCurrency(extracted.price, extracted.detectedCurrency, currency, preferences.conversionRates)
                    : extracted.price;
                setNewPrice(String(converted));
                setDate(toLocalISOString(new Date()));
                checkWildJump(converted, extracted.detectedCurrency);
                setSmartFetcherStatus('ready');
                return;
            }

            if (opts?.useSavedSelector && smartFetcherBinding) {
                try {
                    const extracted = extractBoundPrice(isin, page, smartFetcherBinding);
                    const converted = extracted.detectedCurrency && extracted.detectedCurrency !== currency
                        ? convertCurrency(extracted.price, extracted.detectedCurrency, currency, preferences.conversionRates)
                        : extracted.price;
                    setNewPrice(String(converted));
                    setDate(toLocalISOString(new Date()));
                    checkWildJump(converted, extracted.detectedCurrency);
                    setSmartFetcherStatus('ready');
                    setSmartFetcherUrl(targetUrl);
                    persistSmartBinding({
                        ...smartFetcherBinding,
                        ...(extracted.matchedSource === 'fallback' && extracted.usedSelector ? { selector: extracted.usedSelector } : {}),
                        lastFetchedPrice: converted,
                        lastFetchedAt: new Date().toISOString(),
                        lastError: undefined,
                    });
                    return;
                } catch (err) {
                    const msg = err instanceof Error ? err.message : 'Saved selector no longer matches.';
                    persistSmartBinding({ ...smartFetcherBinding, lastError: msg });
                    setSmartFetcherError(`${msg} Pick a price below to update it.`);
                    setIsSmartFetcherOpen(true);
                }
            }

            setSmartFetcherUrl(targetUrl);
            hydrateSmartFetcher(page);
        } catch (error) {
            console.error('Smart fetcher failed', error);
            setSmartFetcherStatus('error');
            const message = error instanceof Error && error.message
                ? error.message
                : 'Unable to fetch that page. Try another URL or check your connection.';
            setSmartFetcherError(message);
            if (smartFetcherBinding && opts?.useSavedSelector) {
                persistSmartBinding({ ...smartFetcherBinding, lastError: message });
            }
        }
    };

    const applySmartSelection = async () => {
        const bindingUrl = smartFetcherUrl.trim() || smartFetcherBinding?.url || '';
        const selected = smartFetcherSelection ? smartFetcherCandidates.find(c => c.id === smartFetcherSelection) : undefined;
        const customSel = manualSelector.trim();
        if (!selected && !customSel) return;

        const parsedMult = parseFloat(normalizeDecimalString(multiplierInput));
        const hasCustomMult = Number.isFinite(parsedMult) && parsedMult > 0 && parsedMult !== 1;
        const effMult = hasCustomMult ? parsedMult : (selected?.suggestedMultiplier ?? 1);
        const effCurrency = selected?.detectedCurrency;

        let displayPrice = selected ? selected.value * effMult : parseFloat(normalizeDecimalString(newPrice));
        if (Number.isFinite(displayPrice) && effCurrency && effCurrency !== currency) {
            displayPrice = convertCurrency(displayPrice, effCurrency, currency, preferences.conversionRates);
        }
        if (selected && Number.isFinite(displayPrice)) {
            setNewPrice(String(displayPrice));
            setDate(toLocalISOString(new Date()));
            checkWildJump(displayPrice, effCurrency);
        }

        let hasCookies = Boolean(smartFetcherBinding?.hasCookies);
        const inlineCookies = smartFetcherCookies.trim();
        if (inlineCookies) {
            try {
                await saveSmartCookie(isin, inlineCookies);
                hasCookies = true;
                setSmartFetcherCookies('');
            } catch (err) {
                setSmartFetcherError(err instanceof Error ? err.message : 'Could not save encrypted cookie.');
                return;
            }
        }

        setSmartFetcherError(null);
        if (bindingUrl) {
            const sourceKind: SmartPriceBinding['sourceKind'] = selected
                ? (selected.source === 'json' ? 'json' : selected.source === 'jsonld' ? 'jsonld' : 'selector')
                : (lastScannedIsJson ? 'json' : customSel.startsWith('jsonld:') ? 'jsonld' : 'selector');
            persistSmartBinding({
                url: bindingUrl,
                selector: selected ? selected.selector : customSel,
                sourceKind,
                ...(selected?.jsonPath ? { jsonPath: selected.jsonPath } : (sourceKind === 'json' ? { jsonPath: customSel } : {})),
                ...(selected?.altSelectors ? { altSelectors: selected.altSelectors } : {}),
                ...(effCurrency ? { detectedCurrency: effCurrency } : {}),
                ...(effMult !== 1 ? { multiplier: effMult } : {}),
                ...(hasCookies ? { hasCookies: true } : {}),
                lastFetchedPrice: Number.isFinite(displayPrice) ? displayPrice : undefined,
                lastFetchedAt: new Date().toISOString(),
                lastError: undefined,
            });
        }
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        handleSave();
    };

    const handleSave = () => {
        if (mode === 'single') {
            const normalized = normalizeDecimalString(newPrice);
            const parsedPrice = parseFloat(normalized);
            if (newPrice.trim() === '' || isNaN(parsedPrice)) {
                setPreferences(prev => {
                    const configs = prev.investmentPriceConfigs || {};
                    if (!configs[isin]) return prev;
                    return {
                        ...prev,
                        investmentPriceConfigs: {
                            ...configs,
                            [isin]: { ...configs[isin], locked: false, lockedAt: undefined, lockedPrice: undefined },
                        },
                    };
                });
                onSave(isin, null, date);
            } else {
                setPreferences(prev => {
                    const configs = prev.investmentPriceConfigs || {};
                    return {
                        ...prev,
                        investmentPriceConfigs: {
                            ...configs,
                            [isin]: {
                                ...(configs[isin] || {}),
                                source: priceLocked ? 'manual' : configs[isin]?.source,
                                locked: priceLocked,
                                lockedAt: priceLocked ? toLocalISOString(new Date()) : undefined,
                                lockedPrice: priceLocked ? parsedPrice : undefined,
                            },
                        },
                    };
                });
                onSave(isin, parsedPrice, date);
            }
        } else if (bulkPreview.length > 0) {
            onSave(isin, bulkPreview);
        }
        onClose();
    };

    const handleFetchLatestPrice = async () => {
        if (!twelveDataApiKey) {
            setFetchError('Add your Twelve Data API key in Preferences to fetch prices.');
            return;
        }
        setIsFetching(true);
        setFetchError(null);
        try {
            const targetSymbol = (twelveDataTicker.trim() || isin).toUpperCase();
            const quote = await fetchBestQuote(targetSymbol, twelveDataApiKey, exchange.trim() || undefined, SUPPORTED_CURRENCIES);
            setNewPrice(String(convertCurrency(quote.price, quote.currency, currency, preferences.conversionRates)));
            setDate(toLocalISOString(new Date()));
            persistTwelveDataTicker(targetSymbol, exchange);
        } catch (error) {
            console.error('Failed to fetch Twelve Data price', error);
            setFetchError(error instanceof Error ? error.message : "Couldn't reach Twelve Data. Try again.");
        } finally {
            setIsFetching(false);
        }
    };

    const handleClear = () => {
        if (mode === 'single') {
            onSave(isin, null, date);
            onClose();
        } else {
            setBulkData('');
        }
    };

    const isDirty = mode === 'bulk' ? bulkData.trim() !== '' : newPrice !== startPrice.current;

    return (
        <SidePanel
            isOpen
            onClose={onClose}
            title={initialEntry ? 'Edit price' : 'Log a price'}
            description={`${name}, ${isin}`}
            isDirty={isDirty}
            footer={close => (
                <div className="flex items-center justify-between gap-2">
                    <Button variant="ghost" onPress={handleClear}>{mode === 'bulk' ? 'Clear' : initialEntry ? 'Delete' : 'Reset'}</Button>
                    <div className="flex gap-2">
                        <Button variant="ghost" onPress={close}>Cancel</Button>
                        <Button isDisabled={mode === 'bulk' && bulkPreview.length === 0} onPress={handleSave}>Save</Button>
                    </div>
                </div>
            )}
        >
            <form className="space-y-4" onSubmit={handleSubmit}>
                {!initialEntry && <SmoothTab fullWidth className="w-full" items={MODES} value={mode} onChange={id => setMode(id as 'single' | 'bulk')} label="Price entry mode" />}
                {mode === 'single' ? (
                    <>
                        <div className="grid grid-cols-2 gap-3">
                            <DateInput label="Date" value={date} onChange={setDate} isDisabled={!!initialEntry} />
                            <AmountInput label="Price" currency={currency} value={newPrice} onChange={value => setNewPrice(normalizeDecimalString(value))} autoFocus />
                        </div>
                        <Switch isSelected={priceLocked} onChange={setPriceLocked}>
                            Lock manual price against batch refresh
                        </Switch>

                        <section aria-label="Twelve Data" className="space-y-3 rounded-[var(--radius-lg)] bg-inset p-4">
                            <h3 className="type-label text-ink">From Twelve Data</h3>
                            <div className="grid grid-cols-2 gap-3">
                                <TextInput label="Ticker" value={twelveDataTicker} onChange={setTwelveDataTicker} />
                                <TextInput label="Exchange" value={exchange} onChange={setExchange} help="Optional." />
                            </div>
                            <Button variant="secondary" icon="refresh" isBusy={isFetching} onPress={handleFetchLatestPrice}>Fetch price</Button>
                            {fetchError && <p role="alert" className="type-caption text-money-out">{fetchError}</p>}
                        </section>

                        <section aria-label="From a web page" className="space-y-3 rounded-[var(--radius-lg)] bg-inset p-4">
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="type-label text-ink">From a web or JSON page</h3>
                                <div className="flex items-center gap-1.5">
                                    {smartFetcherBinding?.hasCookies && <Badge tone="neutral">Encrypted cookie</Badge>}
                                    {smartFetcherBinding && <Badge tone={smartFetcherBinding.lastError ? 'attention' : 'positive'}>{smartFetcherBinding.lastError ? 'Check binding' : 'Saved'}</Badge>}
                                </div>
                            </div>

                            {smartFetcherBinding && !isSmartFetcherOpen && (
                                <div className="space-y-2">
                                    <div className="flex items-center gap-2">
                                        <p className="type-caption min-w-0 flex-1 truncate text-muted" title={smartFetcherBinding.url}>{smartFetcherBinding.url}</p>
                                        <Button variant="secondary" size="sm" isBusy={smartFetcherStatus === 'loading'} onPress={() => handleSmartFetcher({ useSavedSelector: true })}>Fetch</Button>
                                        <Button variant="ghost" size="sm" isBusy={smartFetcherStatus === 'loading'} onPress={() => { setIsSmartFetcherOpen(true); void handleSmartFetcher(); }}>Rescan</Button>
                                        <IconButton icon="delete-02" label="Remove the saved page" tooltipPlacement="left" onPress={removeSmartBinding} />
                                    </div>
                                    <p className="type-caption text-muted">
                                        {smartFetcherBinding.sourceKind === 'json' ? 'JSON' : smartFetcherBinding.sourceKind === 'jsonld' ? 'JSON-LD' : 'CSS'}
                                        {smartFetcherBinding.detectedCurrency ? ` · ${smartFetcherBinding.detectedCurrency}` : ''}
                                        {smartFetcherBinding.multiplier && smartFetcherBinding.multiplier !== 1 ? ` ×${smartFetcherBinding.multiplier}` : ''}
                                        {smartFetcherBinding.lastFetchedAt ? ` · last ok ${new Date(smartFetcherBinding.lastFetchedAt).toLocaleDateString()}` : ''}
                                        {smartFetcherBinding.lastFetchedPrice !== undefined ? ` (${formatCurrency(smartFetcherBinding.lastFetchedPrice, currency)})` : ''}
                                    </p>
                                    {smartFetcherBinding.lastError && (
                                        <p className="type-caption text-attention-text">Last error: {smartFetcherBinding.lastError}</p>
                                    )}
                                </div>
                            )}

                            {!isSmartFetcherOpen && (
                                <Button variant="secondary" onPress={() => setIsSmartFetcherOpen(true)}>
                                    {smartFetcherBinding ? 'Edit page settings' : 'Set up a page'}
                                </Button>
                            )}

                            {isSmartFetcherOpen && (
                                <>
                                    <TextInput label="Page or JSON URL" type="url" value={smartFetcherUrl} onChange={setSmartFetcherUrl} />
                                    <TextInput
                                        label="Cookies"
                                        type="password"
                                        value={smartFetcherCookies}
                                        onChange={setSmartFetcherCookies}
                                        help={smartFetcherBinding?.hasCookies ? 'Leave blank to keep the encrypted cookie on the server.' : 'Optional. Stored encrypted on the server, never in localStorage.'}
                                    />
                                    <div className="flex flex-wrap gap-2">
                                        <Button variant="secondary" isBusy={smartFetcherStatus === 'loading'} onPress={() => handleSmartFetcher()}>Scan the page</Button>
                                        {manualSelector.trim() && (
                                            <Button variant="ghost" isBusy={smartFetcherStatus === 'loading'} onPress={() => handleSmartFetcher({ testManualSelector: true })}>Test selector / path</Button>
                                        )}
                                    </div>

                                    {smartFetcherCandidates.length > 0 && (
                                        <>
                                            <div className="max-h-64 overflow-y-auto pr-1">
                                                <RadioGroup label="Which one is the price?" value={smartFetcherSelection ?? ''} onChange={id => {
                                                    setSmartFetcherSelection(id);
                                                    const c = smartFetcherCandidates.find(item => item.id === id);
                                                    if (c) {
                                                        setManualSelector(c.jsonPath || c.selector);
                                                        if (c.suggestedMultiplier) setMultiplierInput(String(c.suggestedMultiplier));
                                                    }
                                                }}>
                                                    {smartFetcherCandidates.map(candidate => (
                                                        <Radio key={candidate.id} value={candidate.id}>
                                                            <span className="flex flex-wrap items-center gap-1.5">
                                                                <span className="font-semibold text-ink">{candidate.value}</span>
                                                                {candidate.detectedCurrency && <Badge tone="neutral">{candidate.suggestedMultiplier === 0.01 ? 'GBX → GBP' : candidate.detectedCurrency}</Badge>}
                                                                {candidate.source && <Badge tone="neutral">{SOURCE_LABEL[candidate.source]}</Badge>}
                                                                <span className="type-caption text-muted">{candidate.context}</span>
                                                            </span>
                                                        </Radio>
                                                    ))}
                                                </RadioGroup>
                                            </div>
                                        </>
                                    )}

                                    <div className="grid grid-cols-3 gap-2 border-t border-line pt-3">
                                        <TextInput className="col-span-2" label="Selector / JSON path" value={manualSelector} onChange={setManualSelector} placeholder="e.g. #price or data.last" />
                                        <TextInput label="Multiplier" value={multiplierInput} onChange={setMultiplierInput} help="0.01 for pence" />
                                    </div>

                                    <Button isDisabled={!smartFetcherSelection && !manualSelector.trim()} onPress={() => { void applySmartSelection(); }}>
                                        Use &amp; save binding
                                    </Button>
                                </>
                            )}

                            {smartFetcherWarning && <p role="alert" className="type-caption text-attention-text">{smartFetcherWarning}</p>}
                            {smartFetcherError && <p role="alert" className="type-caption text-money-out">{smartFetcherError}</p>}
                        </section>
                    </>
                ) : (
                    <>
                        <Textarea label="Prices" rows={8} value={bulkData} onChange={setBulkData} help="One per line: date, then price. For example 2026-05-10 128.50." autoFocus />
                        {bulkPreview.length > 0 && <p className="type-caption text-muted">{bulkPreview.length} prices ready to save.</p>}
                    </>
                )}
            </form>
        </SidePanel>
    );
};

export default WarrantPriceModal;
