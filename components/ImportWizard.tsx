import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { parseStatementFile } from '../utils/statementFormats';
import { classifyImportRows, importImpact, importMappingKey, rememberMapping, savedMappingFor, type SavedImportMapping } from '../utils/importReview';
import { usePreferencesContext, useTransactionSelector } from '../contexts/DomainProviders';
import { getMainCurrency } from '../utils';
import { Account, Category } from '../types';
import { useIsMobile } from '../hooks/useIsMobile';
import { cn } from '../lib/utils';
import {
  detectAmountFormat,
  detectDateFormat,
  parseCSV,
} from '../utils/importParsing';
import {
  autoMapImportColumns,
  buildImportPublishPayload,
  buildInitialImportEntityMaps,
  processConfiguredImportData,
} from '../utils/importWizardModel';
import {
  StepClean,
  StepColumns,
  StepConfirm,
  StepMap,
  StepPreview,
  StepUpload,
} from './import/ImportWizardSteps';
import { Button } from './ui/Actions';
import { FullPanel } from './ui/Overlays';

interface ImportWizardProps {
  importType: 'transactions' | 'accounts';
  onClose: () => void;
  onPublish: (
    items: any[],
    dataType: 'transactions' | 'accounts',
    fileName: string,
    originalData: Record<string, any>[],
    errors: Record<number, Record<string, string>>,
    newAccounts?: Account[],
  ) => void;
  existingAccounts: Account[];
  allCategories: Category[];
}

const STEPS = [
  { number: 1, name: 'Upload' },
  { number: 2, name: 'Configure' },
  { number: 3, name: 'Preview' },
  { number: 4, name: 'Clean' },
  { number: 5, name: 'Map' },
  { number: 6, name: 'Confirm' },
];

const ImportWizard: React.FC<ImportWizardProps> = ({
  importType,
  onClose,
  onPublish,
  existingAccounts,
  allCategories,
}) => {
  const [currentStep, setCurrentStep] = useState(1);
  const [fileName, setFileName] = useState('');
  const [rawCSV, setRawCSV] = useState('');
  const [parsedData, setParsedData] = useState<Record<string, any>[]>([]);
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [delimiter, setDelimiter] = useState(',');
  const [dateFormat, setDateFormat] = useState('YYYY-MM-DD');
  const [amountConfig, setAmountConfig] = useState('single_signed');
  const [accountSource, setAccountSource] = useState<'column' | 'single'>('column');
  const [selectedSingleAccountId, setSelectedSingleAccountId] = useState<string>(
    existingAccounts.length > 0 ? existingAccounts[0].id : '',
  );
  const [cleanedData, setCleanedData] = useState<any[]>([]);
  const [dataErrors, setDataErrors] = useState<Record<number, Record<string, string>>>({});
  const [excludedRows, setExcludedRows] = useState<Set<number>>(new Set());
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});
  const [accountMap, setAccountMap] = useState<Record<string, string>>({});
  const [accountTypeMap, setAccountTypeMap] = useState<Record<string, string>>({});
  const [currencyMap, setCurrencyMap] = useState<Record<string, string>>({});
  const [isPublishing, setIsPublishing] = useState(false);
  const [isOpen, setOpen] = useState(true);
  const hasParsed = useRef(false);
  const allTransactions = useTransactionSelector(all => all);
  const isPhone = useIsMobile();
  const { preferences, setPreferences } = usePreferencesContext();
  // A ref, so a preferences change doesn't parse the file again and undo the user's choices.
  const savedMappingsRef = useRef(preferences.importMappings);
  savedMappingsRef.current = preferences.importMappings;
  const accountsRef = useRef(existingAccounts);
  accountsRef.current = existingAccounts;
  const mappingKeyRef = useRef<string | undefined>(undefined);
  const [remembered, setRemembered] = useState<SavedImportMapping>();

  const handleProcessUpload = useCallback(() => {
    // Bank statement files (OFX/QFX, CAMT.053, MT940) read into the same rows as a CSV (AT-206).
    const statement = importType === 'transactions' ? parseStatementFile(fileName, rawCSV) : undefined;
    const { headers, data } = statement ?? parseCSV(rawCSV, delimiter);
    // A statement covers one account and has no account column.
    if (statement) setAccountSource('single');
    // Statement files have fixed columns, so only CSV layouts are remembered.
    const key = statement ? undefined : importMappingKey(importType, headers);
    const saved = key ? savedMappingFor(savedMappingsRef.current, key, headers) : undefined;
    mappingKeyRef.current = key;
    setRemembered(saved);
    setCsvHeaders(headers);
    setParsedData(data);
    setColumnMap(saved?.columnMap ?? autoMapImportColumns(headers, importType));
    if (saved) {
      setAccountSource(saved.accountSource);
      if (saved.accountId && accountsRef.current.some(a => a.id === saved.accountId)) setSelectedSingleAccountId(saved.accountId);
    }
  }, [rawCSV, importType, delimiter, fileName]);

  // Only a new file or delimiter parses again, so manual column choices survive moving between steps.
  useEffect(() => {
    if (rawCSV && hasParsed.current) handleProcessUpload();
  }, [handleProcessUpload, rawCSV]);

  useEffect(() => {
    if (parsedData.length > 0 && importType === 'transactions') {
      // The remembered formats hold while the columns are the remembered ones.
      const same = remembered && JSON.stringify(remembered.columnMap) === JSON.stringify(columnMap);
      setDateFormat(same ? remembered.dateFormat : detectDateFormat(parsedData, columnMap.date));
      setAmountConfig(same ? remembered.amountConfig : detectAmountFormat(columnMap));
    }
  }, [parsedData, columnMap, importType, remembered]);

  const processConfiguredData = () => {
    const { cleaned, errors } = processConfiguredImportData({
      parsedData,
      columnMap,
      importType,
      dateFormat,
      amountConfig,
      accountSource,
      selectedSingleAccountId,
      existingAccounts,
    });
    setDataErrors(errors);
    setCleanedData(cleaned);
    setCategoryMap({});
    setAccountMap({});
    setAccountTypeMap({});
    setCurrencyMap({});
  };

  const handleProcessCleaning = () => {
    const initialMaps = buildInitialImportEntityMaps({
      cleanedData,
      excludedRows,
      importType,
      accountSource,
      allCategories,
      existingAccounts,
    });
    setCurrencyMap(initialMaps.currencyMap);
    setCategoryMap(initialMaps.categoryMap);
    setAccountMap(initialMaps.accountMap);
    setAccountTypeMap(initialMaps.accountTypeMap);
  };

  const goToStep = (step: number) => {
    if (step > currentStep) {
      if (currentStep === 1) {
        if (!rawCSV) return;
        hasParsed.current = true;
        handleProcessUpload();
      }
      if (currentStep === 2) processConfiguredData();
      if (currentStep === 4) {
        const unskippedRowsWithErrors = cleanedData.filter(row => !excludedRows.has(row.originalIndex) && dataErrors[row.originalIndex] && Object.keys(dataErrors[row.originalIndex]).length > 0);
        if (unskippedRowsWithErrors.length > 0) {
          toast.error(`Please fix or skip the ${unskippedRowsWithErrors.length} row${unskippedRowsWithErrors.length === 1 ? '' : 's'} with errors before proceeding.`);
          return;
        }
        handleProcessCleaning();
      }
    }
    setCurrentStep(step);
  };

  // AT-207: what the import would add, checked against what is already in Crystal.
  const review = useMemo(() => {
    if (currentStep !== STEPS.length) return undefined;
    const payload = buildImportPublishPayload({ importType, accountSource, cleanedData, excludedRows, accountMap, categoryMap, accountTypeMap, currencyMap });
    const status = importType === 'transactions' ? classifyImportRows(payload.dataToPublish, allTransactions) : payload.dataToPublish.map(() => 'new' as const);
    return { ...payload, status };
  }, [currentStep, importType, accountSource, cleanedData, excludedRows, accountMap, categoryMap, accountTypeMap, currencyMap, allTransactions]);
  const [includeExisting, setIncludeExisting] = useState(false);
  const chosen = review ? review.dataToPublish.flatMap((row, i) => {
    if (review.status[i] === 'existing' && !includeExisting) return [];
    return [review.status[i] === 'possible' ? { ...row, needsReview: true } : row];
  }) : [];

  const handlePublish = () => {
    if (!review) return;
    const publishedRawRows = parsedData.filter((_, idx) => !excludedRows.has(idx));
    setIsPublishing(true);
    const key = mappingKeyRef.current;
    if (key) {
      const mapping: SavedImportMapping = {
        columnMap, dateFormat, amountConfig, accountSource,
        accountId: accountSource === 'single' ? selectedSingleAccountId : undefined,
        savedAt: new Date().toISOString(),
      };
      setPreferences(prev => ({ ...prev, importMappings: rememberMapping(prev.importMappings, key, mapping) }));
    }
    onPublish(chosen, importType, fileName, publishedRawRows, dataErrors, review.newAccountsToCreate);
    setTimeout(() => onClose(), 2000);
  };

  const close = () => {
    setOpen(false);
    onClose();
  };

  const renderContent = () => {
    if (isPublishing) {
      return <p className="type-body py-12 text-center text-muted">Importing. You can close this panel.</p>;
    }
    switch (currentStep) {
      case 1:
        return <StepUpload setRawCSV={setRawCSV} setFileName={setFileName} fileName={fileName} />;
      case 2:
        return (
          <StepColumns
            headers={csvHeaders}
            columnMap={columnMap}
            setColumnMap={setColumnMap}
            importType={importType}
            dateFormat={dateFormat}
            setDateFormat={setDateFormat}
            amountConfig={amountConfig}
            setAmountConfig={setAmountConfig}
            delimiter={delimiter}
            setDelimiter={setDelimiter}
            accountSource={accountSource}
            setAccountSource={setAccountSource}
            selectedSingleAccountId={selectedSingleAccountId}
            setSelectedSingleAccountId={setSelectedSingleAccountId}
            existingAccounts={existingAccounts}
            remembered={!!remembered}
          />
        );
      case 3:
        return (
          <StepPreview
            parsedData={parsedData}
            cleanedData={cleanedData}
            dataErrors={dataErrors}
            columnMap={columnMap}
            importType={importType}
          />
        );
      case 4:
        return (
          <StepClean
            data={cleanedData}
            setData={setCleanedData}
            excludedRows={excludedRows}
            setExcludedRows={setExcludedRows}
            isSimple={isPhone}
            importType={importType}
            dateFormat={dateFormat}
            dataErrors={dataErrors}
            setDataErrors={setDataErrors}
          />
        );
      case 5:
        return (
          <StepMap
            importType={importType}
            categoryMap={categoryMap}
            setCategoryMap={setCategoryMap}
            allCategories={allCategories}
            accountMap={accountMap}
            setAccountMap={setAccountMap}
            existingAccounts={existingAccounts}
            accountTypeMap={accountTypeMap}
            setAccountTypeMap={setAccountTypeMap}
            currencyMap={currencyMap}
            setCurrencyMap={setCurrencyMap}
          />
        );
      case 6:
        return (
          <StepConfirm
            count={chosen.length}
            importType={importType}
            errorCount={Object.keys(dataErrors).length}
            existing={review?.status.filter(s => s === 'existing').length ?? 0}
            possible={review?.status.filter(s => s === 'possible').length ?? 0}
            includeExisting={includeExisting}
            setIncludeExisting={setIncludeExisting}
            impact={importType === 'transactions' ? [...importImpact(chosen).entries()].map(([id, amount]) => ({
              name: existingAccounts.find(a => a.id === id)?.name ?? review?.newAccountsToCreate.find(a => a.id === id)?.name ?? 'New account',
              currency: existingAccounts.find(a => a.id === id)?.currency ?? review?.newAccountsToCreate.find(a => a.id === id)?.currency ?? getMainCurrency(),
              amount,
            })) : []}
          />
        );
      default:
        return null;
    }
  };

  return (
    <FullPanel
      isOpen={isOpen}
      onClose={close}
      isDirty={!!rawCSV && !isPublishing}
      title={importType === 'transactions' ? 'Import transactions' : 'Import accounts'}
      description={`Step ${currentStep} of ${STEPS.length}: ${STEPS[currentStep - 1].name}`}
      footer={!isPublishing && (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          {currentStep > 1 && <Button variant="ghost" onPress={() => goToStep(currentStep - 1)}>Back</Button>}
          {currentStep < STEPS.length
            ? <Button isDisabled={currentStep === 1 && !rawCSV} onPress={() => goToStep(currentStep + 1)}>Next</Button>
            : <Button onPress={handlePublish}>Import</Button>}
        </div>
      )}
    >
      <div className="mx-auto max-w-5xl">
        <ol aria-label="Import steps" className="mb-6 hidden gap-1 md:flex">
          {STEPS.map(step => {
            const isDone = currentStep > step.number;
            const isCurrent = currentStep === step.number;
            return (
              <li key={step.number} aria-current={isCurrent ? 'step' : undefined} className="flex-1">
                <span className={cn('block h-1 rounded-full', isDone || isCurrent ? 'bg-pine' : 'bg-inset')} />
                <span className={cn('type-caption mt-1.5 block', isCurrent ? 'text-ink' : 'text-muted')}>{step.name}</span>
              </li>
            );
          })}
        </ol>
        {renderContent()}
      </div>
    </FullPanel>
  );
};

export default ImportWizard;
