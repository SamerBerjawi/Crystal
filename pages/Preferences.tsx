import React, { useEffect, useMemo, useState } from 'react';
import { AppFontCategory, AppPreferences, Page, Theme } from '../types';
import { COUNTRY_OPTIONS, DEFAULT_ACCOUNT_ORDER_OPTIONS, DURATION_OPTIONS, FORECAST_DURATION_OPTIONS, TIMEZONE_OPTIONS } from '../constants';
import { ensureFontLoaded, FONT_CATEGORIES, FONT_DEFINITIONS, normalizeFontKey } from '../hooks/useFont';
import SettingsGroup from '../components/SettingsGroup';
import SettingsSubpageHeader from '../components/SettingsSubpageHeader';
import ExchangeRates from '../components/ExchangeRates';
import { Switch, TextInput } from '../components/ui/Fields';
import { formatCurrency, formatDate, normalizeCurrency, setMainCurrency } from '../utils';
import { currencyOptions, currencyPreference } from '../utils/currencies';
import Icon from '../components/ui/Icon';
import { ConfirmDialog } from '../components/ui/Overlays';
import { Combobox, Select } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { cn } from '../lib/utils';
import { ACCENTS, applyAccent, readAccent, type AccentId } from '../utils/accent';
import { useIsDark } from '../hooks/useIsDark';
import { toast } from 'sonner';
import { Button } from '../components/ui/Actions';
import { detectPwaPlatform, getInstallPrompt, isStandalonePwa, subscribeInstallPrompt, triggerInstallPrompt } from '../utils/pwa';
import { checkForAppUpdate } from '../utils/pwaRegister';

interface PreferencesProps {
  preferences: AppPreferences;
  setPreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  setCurrentPage: (page: Page) => void;
  currenciesInUse: string[];
}

const THEMES = [
  { id: 'light', label: 'Light', icon: 'sun-01' },
  { id: 'dark', label: 'Dark', icon: 'moon-02' },
  { id: 'system', label: 'System', icon: 'contrast' },
];

const DATE_FORMATS = [
  { id: 'DD/MM/YYYY', label: 'DD/MM/YYYY', description: '31/12/2026' },
  { id: 'MM/DD/YYYY', label: 'MM/DD/YYYY', description: '12/31/2026' },
  { id: 'YYYY-MM-DD', label: 'YYYY-MM-DD', description: '2026-12-31' },
  { id: 'DD.MM.YYYY', label: 'DD.MM.YYYY', description: '31.12.2026' },
  { id: 'EEE, D MMM YYYY', label: 'Mon, 4 Jan 2027', description: 'Weekday, day month year' },
];

const NUMBER_FORMATS = [
  { id: 'auto', label: 'Default (1,234.56)', description: 'Comma thousands, dot decimal' },
  { id: 'en-US', label: '1,234.56 (US)', description: 'Comma thousands, dot decimal' },
  { id: 'en-GB', label: '1,234.56 (UK)', description: 'Comma thousands, dot decimal' },
  { id: 'de-DE', label: '1.234,56 (EU)', description: 'Dot thousands, comma decimal' },
  { id: 'fr-FR', label: '1 234,56 (FR)', description: 'Space thousands, comma decimal' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const FONT_LIST = Object.values(FONT_DEFINITIONS).filter(
  (font, index, all) => all.findIndex(item => normalizeFontKey(item.id) === normalizeFontKey(font.id)) === index,
);

/** Five colour presets. Each swatch shows the colour for the current theme and is named, since colour alone is not enough. */
const AccentPicker: React.FC<{ value?: AccentId; onSelect: (id: AccentId) => void }> = ({ value, onSelect }) => {
  const [accent, setAccent] = useState<AccentId>(() => value ?? readAccent());
  const isDark = useIsDark();
  useEffect(() => { if (value) setAccent(value); }, [value]);
  const choose = (id: AccentId) => { setAccent(id); applyAccent(id); onSelect(id); };
  return (
    <div role="radiogroup" aria-label="Accent colour" className="flex flex-wrap gap-2">
      {ACCENTS.map(option => {
        const selected = option.id === accent;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => choose(option.id)}
            className={cn(
              'flex min-h-11 items-center gap-2.5 rounded-full border px-3.5 py-2 text-left transition-colors',
              selected ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border border-line-strong" style={{ backgroundColor: option.swatch[isDark ? 'dark' : 'light'] }} />
            <span>
              <span className="type-body-strong block text-ink">{option.label}</span>
              <span className="type-caption block text-muted">{option.description}</span>
            </span>
            {selected && <Icon name="check" size={16} className="text-primary" />}
          </button>
        );
      })}
    </div>
  );
};

const AppInstallSection: React.FC = () => {
  const [isInstalled] = useState(() => isStandalonePwa());
  const [platform] = useState(() => detectPwaPlatform());
  const [hasInstallPrompt, setHasInstallPrompt] = useState(() => Boolean(getInstallPrompt()));
  const [isCheckingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => subscribeInstallPrompt(() => {
    setHasInstallPrompt(Boolean(getInstallPrompt()));
  }), []);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const result = await checkForAppUpdate();
      if (result === 'current') toast.success('Crystal is up to date');
      else if (result === 'unavailable') toast.info('Update checks are available in the installed production app.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstall = async () => {
    const outcome = await triggerInstallPrompt();
    if (outcome === 'accepted') toast.success('Installing Crystal…');
  };

  return (
    <SettingsGroup id="preferences-app" title="App" description="Install Crystal on your device or check for updates.">
      {isInstalled ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="type-body-strong text-ink">Running as an installed app</p>
            <p className="type-caption mt-0.5 text-muted">Crystal checks for updates automatically in the background.</p>
          </div>
          <Button variant="secondary" isBusy={isCheckingUpdate} onPress={() => void handleCheckUpdate()}>
            Check for updates
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="type-body-strong text-ink">Add Crystal to your device</p>
            <p className="type-caption mt-0.5 text-muted">
              {platform === 'ios' || platform === 'ipados'
                ? 'Open in Safari, tap the Share button, then choose Add to Home Screen.'
                : platform === 'macos-safari'
                  ? 'In Safari’s menu bar, choose File → Add to Dock.'
                  : hasInstallPrompt
                    ? 'Install Crystal for a standalone window and quick launch.'
                    : 'Use your browser’s Install or Add to Home Screen menu to install Crystal.'}
            </p>
          </div>
          {hasInstallPrompt ? (
            <Button variant="primary" onPress={() => void handleInstall()}>Install Crystal</Button>
          ) : (
            <Button variant="secondary" isBusy={isCheckingUpdate} onPress={() => void handleCheckUpdate()}>
              Check for updates
            </Button>
          )}
        </div>
      )}
    </SettingsGroup>
  );
};

const toOptions = (values: string[]) => values.map(value => ({ id: value, label: value }));

const CalculationSwitch: React.FC<{ title: string; description: string; isSelected: boolean; onChange: (value: boolean) => void }> = ({ title, description, isSelected, onChange }) => (
  <Switch isSelected={isSelected} onChange={onChange}>
    <span className="type-body-strong block text-ink">{title}</span>
    <span className="type-caption mt-0.5 block text-muted">{description}</span>
  </Switch>
);

export const Preferences: React.FC<PreferencesProps> = ({ preferences, setPreferences, theme, setTheme, setCurrentPage, currenciesInUse }) => {
  const [fontCategory, setFontCategory] = useState<'all' | AppFontCategory>('all');
  const [isFontPickerOpen, setFontPickerOpen] = useState(false);
  const [pendingCurrency, setPendingCurrency] = useState<string | null>(null);
  const activeCurrencyCode = normalizeCurrency(preferences.currency);
  const [specimen, setSpecimen] = useState(() => formatCurrency(125480, activeCurrencyCode));

  const set = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) =>
    setPreferences(prev => ({ ...prev, [key]: value }));

  const currencyList = useMemo(currencyOptions, []);
  const rateSource = preferences.ratesUpdatedAt
    ? `From the European Central Bank${preferences.twelveDataApiKey ? ' and Twelve Data' : ''}, updated ${new Date(preferences.ratesUpdatedAt).toLocaleDateString()}.`
    : 'Rates haven’t been fetched yet.';

  const currentFont = normalizeFontKey(preferences.appFont || 'manrope');
  const activeFontDef = useMemo(() => FONT_LIST.find(font => normalizeFontKey(font.id) === currentFont) ?? FONT_LIST[0], [currentFont]);
  const fonts = useMemo(() => (fontCategory === 'all' ? FONT_LIST : FONT_LIST.filter(font => font.category === fontCategory)), [fontCategory]);

  // Only load preview faces when the user opens the typeface picker, not on every visit to Preferences.
  useEffect(() => {
    if (!isFontPickerOpen) return;
    fonts.forEach(font => ensureFontLoaded(font.id));
  }, [fonts, isFontPickerOpen]);

  const applyCurrencyChange = (id: string) => {
    const normalized = normalizeCurrency(id);
    setMainCurrency(normalized);
    set('currency', currencyPreference(id));
    setSpecimen(formatCurrency(125480, normalized));
    setPendingCurrency(null);
    toast.success(`Main currency changed to ${normalized}`);
  };

  return (
    <div className="space-y-8 max-md:space-y-5">
      <SettingsSubpageHeader title="Preferences" setCurrentPage={setCurrentPage} />
      <ConfirmDialog
        isOpen={pendingCurrency !== null}
        onClose={() => setPendingCurrency(null)}
        onConfirm={() => { if (pendingCurrency) applyCurrencyChange(pendingCurrency); }}
        title={`Switch main currency to ${pendingCurrency ? normalizeCurrency(pendingCurrency) : ''}?`}
        message="Totals, charts, and budgets across Crystal will convert into the new main currency using your exchange rates."
        confirmLabel="Switch currency"
      />

      <SettingsGroup id="preferences-appearance" title="Appearance" description="How Crystal looks across your devices.">
        <p className="type-label mb-1.5 text-ink">Theme</p>
        <SegmentedControl items={THEMES} activeId={theme} onChange={id => setTheme(id as Theme)} />

        <div className="mt-5">
          <Switch
            isSelected={(preferences.backgroundStyle ?? 'glow') !== 'clean'}
            onChange={enabled => set('backgroundStyle', enabled ? 'glow' : 'clean')}
          >
            <span className="type-body-strong block text-ink">Background glow</span>
            <span className="type-caption mt-0.5 block text-muted">
              Soft ambient colour glow behind the app. Turn off for a clean dark or light backdrop tuned for widgets.
            </span>
          </Switch>
        </div>

        <p className="type-label mb-1.5 mt-6 text-ink">Accent colour</p>
        <AccentPicker value={preferences.accent} onSelect={id => set('accent', id)} />

        <div className="mt-6 border-t border-line pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="type-label text-ink">Typeface</p>
              <p className="mt-0.5 truncate text-base text-ink" style={{ fontFamily: activeFontDef?.fontFamily }}>
                {activeFontDef?.label ?? 'Manrope'} — {specimen}
              </p>
            </div>
            <Button variant="secondary" size="sm" onPress={() => setFontPickerOpen(open => !open)}>
              {isFontPickerOpen ? 'Hide fonts' : 'Change typeface'}
            </Button>
          </div>
          {isFontPickerOpen && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <TextInput label="Sample text" className="min-w-0 flex-1 basis-56" value={specimen} onChange={setSpecimen} />
                <SegmentedControl
                  scrollable
                  items={FONT_CATEGORIES.map(category => ({ id: category.id, label: category.id === 'all' ? 'All' : category.label.split(' ')[0] }))}
                  activeId={fontCategory}
                  onChange={id => setFontCategory(id as 'all' | AppFontCategory)}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2 md:max-h-96 md:overflow-y-auto">
                {fonts.map(font => {
                  const isSelected = currentFont === normalizeFontKey(font.id);
                  return (
                    <button
                      key={font.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => set('appFont', font.id)}
                      className={cn('min-w-0 cursor-pointer rounded-[var(--radius-md)] border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary',
                        isSelected ? 'border-primary bg-inset' : 'border-line hover:bg-inset')}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="type-caption truncate text-muted">{font.label}</span>
                        {isSelected && <Icon name="check" size={16} weight="bold" className="shrink-0 text-primary" />}
                      </span>
                      <span className="mt-1 block truncate text-lg text-ink" style={{ fontFamily: font.fontFamily }}>{specimen || font.sampleText}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup id="preferences-region" title="Region" description="Totals across Crystal convert to your main currency.">
        <div className="grid gap-4 md:grid-cols-2">
          <Combobox
            label="Main currency"
            options={currencyList}
            value={activeCurrencyCode}
            onChange={id => {
              if (!id) return;
              const normalized = normalizeCurrency(id);
              if (normalized === activeCurrencyCode) return;
              setPendingCurrency(id);
            }}
          />
          <Combobox label="Country" options={toOptions(COUNTRY_OPTIONS)} value={preferences.country} onChange={id => id && set('country', id)} />
          <Combobox label="Timezone" className="md:col-span-2" options={toOptions(TIMEZONE_OPTIONS)} value={preferences.timezone} onChange={id => id && set('timezone', id)} />
        </div>
      </SettingsGroup>

      <SettingsGroup id="preferences-rates" title="Exchange rates" description={rateSource}>
        <ExchangeRates preferences={preferences} setPreferences={setPreferences} currenciesInUse={currenciesInUse} />
      </SettingsGroup>

      <SettingsGroup id="preferences-calendar" title="Calendar & numbers">
        <div className="grid gap-4 md:grid-cols-2">
          <Select
            label="Date format"
            options={DATE_FORMATS}
            value={preferences.dateFormat || 'DD/MM/YYYY'}
            onChange={id => set('dateFormat', id as AppPreferences['dateFormat'])}
          />
          <Select
            label="Number format"
            options={NUMBER_FORMATS}
            value={preferences.numberFormat || 'auto'}
            onChange={id => set('numberFormat', id as AppPreferences['numberFormat'])}
          />
          <Select
            label="Financial year starts in"
            className="md:col-span-2 md:max-w-sm"
            options={MONTHS.map((month, index) => ({ id: String(index + 1), label: month }))}
            value={String(preferences.financialYearStartMonth || 1)}
            onChange={id => set('financialYearStartMonth', Number(id))}
          />
        </div>
        <p className="type-caption mt-3 text-muted">
          Today renders as <span className="font-medium text-ink tabular-nums">{formatDate(new Date(), preferences.dateFormat || 'DD/MM/YYYY')}</span> · Sample amount: <span className="font-medium text-ink tabular-nums">{formatCurrency(1234.56, activeCurrencyCode)}</span>.
        </p>
      </SettingsGroup>

      <SettingsGroup id="preferences-defaults" title="Defaults" description="What pages show when you first open them.">
        <div className="grid gap-4 md:grid-cols-2">
          <Select label="Overview period" options={DURATION_OPTIONS.map(option => ({ id: option.value, label: option.label }))} value={preferences.defaultPeriod} onChange={id => set('defaultPeriod', id as AppPreferences['defaultPeriod'])} />
          <Select label="Forecast length" options={FORECAST_DURATION_OPTIONS.map(option => ({ id: option.value, label: option.label }))} value={preferences.defaultForecastPeriod || '1Y'} onChange={id => set('defaultForecastPeriod', id as AppPreferences['defaultForecastPeriod'])} />
          <Select label="Account order" options={DEFAULT_ACCOUNT_ORDER_OPTIONS.map(option => ({ id: option.value, label: option.label }))} value={preferences.defaultAccountOrder} onChange={id => set('defaultAccountOrder', id as AppPreferences['defaultAccountOrder'])} />
          <Select
            label="Quick budget lookback"
            options={[
              { id: '1', label: 'Last month' },
              { id: '3', label: '3-month average' },
              { id: '6', label: '6-month average' },
              { id: '12', label: '12-month average' },
            ]}
            value={String(preferences.defaultQuickCreatePeriod || 3)}
            onChange={id => set('defaultQuickCreatePeriod', Number(id))}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup id="preferences-calculations" title="Calculations and privacy">
        <div className="space-y-1">
          <CalculationSwitch
            title="Leave transfers out of charts"
            description="Moving money between your own accounts won’t count as income or spending."
            isSelected={!!preferences.excludeTransfersFromAnalytics}
            onChange={value => set('excludeTransfersFromAnalytics', value)}
          />
          <CalculationSwitch
            title="Show balance adjustments"
            description="Include manual balance corrections in transaction lists and cash flow."
            isSelected={!!preferences.showBalanceAdjustments}
            onChange={value => set('showBalanceAdjustments', value)}
          />
          <CalculationSwitch
            title="Hide balances at startup"
            description="Blur amounts each time Crystal opens."
            isSelected={!!preferences.isPrivacyMode}
            onChange={value => set('isPrivacyMode', value)}
          />
        </div>
      </SettingsGroup>

      <AppInstallSection />
    </div>
  );
};

export default Preferences;
