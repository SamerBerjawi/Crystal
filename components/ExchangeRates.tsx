import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AppPreferences } from '../types';
import { convertCurrency, getMainCurrency, updateConversionRates } from '../utils';
import { fetchEcbRates } from '../src/services/exchangeRates';
import { fetchAllExchangeRates } from '../src/services/twelveDataService';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { TextInput } from './ui/Fields';

interface ExchangeRatesProps {
  preferences: AppPreferences;
  setPreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  currenciesInUse: string[];
}

const RATE_DIGITS = 6;

/** The value in EUR of one unit, from a rate typed against the main currency. Returns null if main currency lacks an EUR base rate. */
const toEurRate = (perMain: number, main: string, rates?: Record<string, number>): number | null => {
  if (main === 'EUR') return perMain;
  const mainInEur = convertCurrency(1, main, 'EUR', rates);
  if (!Number.isFinite(mainInEur) || mainInEur <= 0) return null;
  return perMain * mainInEur;
};

const fetchLatestRates = async (preferences: AppPreferences, currenciesInUse: string[]): Promise<Record<string, number>> => {
  const results = await Promise.allSettled([
    fetchEcbRates(),
    preferences.twelveDataApiKey
      ? fetchAllExchangeRates('EUR', [...new Set(['USD', 'GBP', 'BTC', 'RON', 'EUR', ...currenciesInUse])], preferences.twelveDataApiKey)
      : Promise.resolve({}),
  ]);
  const merged = Object.assign({}, ...results.map(r => (r.status === 'fulfilled' ? r.value : {}))) as Record<string, number>;
  return merged;
};

const RateRow: React.FC<ExchangeRatesProps & { code: string; onResetOne: (code: string) => void; isRefreshing: boolean }> = ({
  code,
  preferences,
  setPreferences,
  onResetOne,
  isRefreshing,
}) => {
  const main = getMainCurrency();
  const rates = preferences.conversionRates;
  const current = convertCurrency(1, code, main, rates);
  const shown = current > 0 ? String(Number(current.toFixed(RATE_DIGITS))) : '';
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);

  const isManual = preferences.manualRates?.[code] !== undefined;

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === shown) return;
    if (!trimmed) {
      if (isManual) onResetOne(code);
      else setDraft(shown);
      return;
    }
    const typed = parseFloat(trimmed.replace(',', '.'));
    if (!Number.isFinite(typed) || typed <= 0) {
      toast.error(`Enter a positive rate for ${code}.`);
      setDraft(shown);
      return;
    }
    const eurRate = toEurRate(typed, main, preferences.conversionRates);
    if (eurRate === null) {
      toast.error(`Fetch an exchange rate for ${main} before setting manual ${code} overrides.`);
      setDraft(shown);
      return;
    }
    setPreferences(prev => {
      const manualRates = { ...prev.manualRates, [code]: eurRate };
      const conversionRates = { ...prev.conversionRates, [code]: eurRate };
      updateConversionRates(conversionRates);
      return { ...prev, manualRates, conversionRates };
    });
    toast.success(`Saved manual rate for ${code}`);
  };

  return (
    <li className="flex flex-wrap items-end gap-3 py-3 first:pt-0 last:pb-0">
      <TextInput
        label={`1 ${code} in ${main}`}
        inputMode="decimal"
        className="min-w-0 flex-1 basis-40"
        value={draft}
        onChange={setDraft}
        onBlur={commit}
      />
      {current <= 0 ? (
        <Badge tone="attention" className="mb-2.5">No rate</Badge>
      ) : isManual ? (
        <div className="mb-1 flex items-center gap-1.5">
          <Badge tone="neutral">Set by you</Badge>
          <IconButton
            icon="refresh"
            label={`Reset ${code} to fetched rate`}
            isDisabled={isRefreshing}
            onPress={() => onResetOne(code)}
          />
        </div>
      ) : null}
    </li>
  );
};

/** One row per currency you use. A rate typed here wins over fetched ones, and resetting restores the latest fetched rate. */
const ExchangeRates: React.FC<ExchangeRatesProps> = props => {
  const { preferences, setPreferences, currenciesInUse } = props;
  const main = getMainCurrency();
  const codes = currenciesInUse.filter(code => code !== main);
  const [isRefreshing, setRefreshing] = useState(false);
  const manualCount = codes.filter(code => preferences.manualRates?.[code] !== undefined).length;

  const refreshRates = async (clearCodes?: string[]) => {
    setRefreshing(true);
    try {
      const fetched = await fetchLatestRates(preferences, currenciesInUse);
      const hasFetched = Object.keys(fetched).length > 0;
      setPreferences(prev => {
        const manualRates = { ...prev.manualRates };
        clearCodes?.forEach(code => { delete manualRates[code]; });
        const conversionRates = { ...prev.conversionRates, ...fetched, ...manualRates };
        updateConversionRates(conversionRates);
        return {
          ...prev,
          manualRates,
          conversionRates,
          ...(hasFetched ? { ratesUpdatedAt: new Date().toISOString() } : {}),
        };
      });
      if (clearCodes?.length) {
        toast.success(hasFetched ? 'Restored latest fetched rate' : 'Manual override cleared');
      } else if (hasFetched) {
        toast.success('Exchange rates updated');
      } else {
        toast.error('Could not fetch exchange rates right now.');
      }
    } catch {
      if (clearCodes?.length) {
        setPreferences(prev => {
          const manualRates = { ...prev.manualRates };
          clearCodes.forEach(code => { delete manualRates[code]; });
          return { ...prev, manualRates };
        });
        toast.info('Manual override cleared; could not reach rate provider.');
      } else {
        toast.error('Could not fetch exchange rates right now.');
      }
    } finally {
      setRefreshing(false);
    }
  };

  if (codes.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-body text-muted">Everything you have is in {main}.</p>
        <Button variant="secondary" size="sm" icon="refresh" isBusy={isRefreshing} onPress={() => void refreshRates()}>
          Refresh rates
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {manualCount > 0 && (
          <Button variant="ghost" size="sm" isDisabled={isRefreshing} onPress={() => void refreshRates(codes.filter(c => preferences.manualRates?.[c] !== undefined))}>
            Reset manual overrides ({manualCount})
          </Button>
        )}
        <Button variant="secondary" size="sm" icon="refresh" isBusy={isRefreshing} onPress={() => void refreshRates()}>
          Refresh rates
        </Button>
      </div>
      <ul className="divide-y divide-line">
        {codes.map(code => (
          <RateRow
            key={code}
            code={code}
            {...props}
            isRefreshing={isRefreshing}
            onResetOne={target => void refreshRates([target])}
          />
        ))}
      </ul>
    </div>
  );
};

export default ExchangeRates;
