import React from 'react';
import {
  Button as AriaButton,
  Calendar,
  CalendarCell,
  CalendarGrid,
  Checkbox as AriaCheckbox,
  DateInput as AriaDateInput,
  DatePicker,
  DateRangePicker,
  DateSegment,
  Dialog as AriaDialog,
  FieldError,
  Group,
  Heading,
  I18nProvider,
  Input,
  Label,
  Popover as AriaPopover,
  Radio as AriaRadio,
  RadioGroup as AriaRadioGroup,
  RangeCalendar,
  Slider as AriaSlider,
  SliderOutput,
  SliderThumb,
  SliderTrack,
  Switch as AriaSwitch,
  Text,
  TextArea,
  TextField,
} from 'react-aria-components';
import { parseDate, type DateValue } from '@internationalized/date';
import Icon from './Icon';
import { BottomSheet, popoverStyles, useSheetNav } from './Overlays';
import { MobileDateCalendar, formatMobileDate } from '../mobile/MobileDatePicker';
import KeyboardAccessoryBar, { dismissNumericInput } from '../mobile/KeyboardAccessoryBar';
import { useIsMobile } from '../../hooks/useIsMobile';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import { currencySign } from '../../utils';
import { sanitizeInteractiveInput } from '../../utils/monetaryInput';
import { getLocaleForDateFormat } from '../../contexts/DomainProviders';

export const controlStyles =
  'w-full rounded-[var(--radius-md)] border border-line-strong bg-inset text-ink outline-hidden transition-colors duration-[var(--duration-fast)] placeholder:text-muted data-[invalid]:border-money-out data-[disabled]:opacity-50 data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

const inputSize = 'h-11 px-3 text-[.9375rem] font-medium max-md:h-12 max-md:text-base';

export interface FieldProps {
  label: React.ReactNode;
  help?: React.ReactNode;
  error?: string;
  /** "Filled from Merchant", with Undo. Marks a value Crystal filled in for you. */
  autofill?: { source: string; onUndo?: () => void };
  className?: string;
}

/** Label above, help or error below, for any control inside a React Aria field. */
export const FieldShell: React.FC<Omit<FieldProps, 'className'> & { children: React.ReactNode }> = ({ label, help, error, autofill, children }) => (
  <>
    <Label className="type-label mb-1.5 block text-ink">{label}</Label>
    {children}
    {autofill && (
      <p className="type-caption mt-1.5 flex items-center gap-1.5 text-muted">
        <Icon name="auto_awesome" size={16} />
        Filled from {autofill.source}
        {autofill.onUndo && (
          <button type="button" onClick={autofill.onUndo} className="cursor-pointer font-bold text-primary underline underline-offset-2">Undo</button>
        )}
      </p>
    )}
    {help && !error && <Text slot="description" className="type-caption mt-1.5 block text-muted">{help}</Text>}
    <FieldError className="type-caption mt-1.5 flex items-center gap-1.5 text-money-out">
      <Icon name="error_outline" size={16} />
      {error}
    </FieldError>
  </>
);

type TextProps = FieldProps & Omit<React.ComponentProps<typeof TextField>, 'children' | 'className' | 'isInvalid'> & {
  placeholder?: string;
  inputClassName?: string;
  enterKeyHint?: React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
};

const defaultInputMode = (type?: string): React.InputHTMLAttributes<HTMLInputElement>['inputMode'] => {
  switch (type) {
    case 'email': return 'email';
    case 'tel': return 'tel';
    case 'search': return 'search';
    case 'url': return 'url';
    case 'number': return 'decimal';
    default: return 'text';
  }
};

/** Text, search and password fields. */
export const TextInput: React.FC<TextProps> = ({ label, help, error, autofill, className, placeholder, inputClassName, enterKeyHint, inputMode, ...props }) => {
  const resolvedInputMode = inputMode ?? defaultInputMode(props.type);
  const resolvedEnterKeyHint = enterKeyHint ?? (props.type === 'search' ? 'search' : undefined);
  return (
    <TextField {...props} inputMode={resolvedInputMode} isInvalid={!!error} className={className}>
      <FieldShell label={label} help={help} error={error} autofill={autofill}>
        <Input
          placeholder={placeholder}
          inputMode={resolvedInputMode}
          enterKeyHint={resolvedEnterKeyHint}
          className={cn(
            controlStyles,
            inputSize,
            props.type === 'search' && '[&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden',
            inputClassName
          )}
        />
      </FieldShell>
    </TextField>
  );
};

type AmountProps = Omit<TextProps, 'type' | 'inputMode'> & { currency?: string };

/** Right-aligned tabular amount with a currency prefix. */
export const AmountInput: React.FC<AmountProps> = ({ label, help, error, autofill, className, placeholder = '0.00', currency, onChange, onFocus, onBlur, ...props }) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [isFocused, setIsFocused] = React.useState(false);
  const symbol = currency ? currencySign(currency) : null;
  const handleChange = (val: string) => {
    const next = sanitizeInteractiveInput(val);
    if (next !== null) {
      onChange?.(next);
    }
  };
  return (
    <>
      <TextField
        {...props}
        onChange={onChange ? handleChange : undefined}
        onFocus={e => {
          setIsFocused(true);
          onFocus?.(e);
        }}
        onBlur={e => {
          setIsFocused(false);
          onBlur?.(e);
        }}
        inputMode="decimal"
        isInvalid={!!error}
        className={className}
      >
        <FieldShell label={label} help={help} error={error} autofill={autofill}>
          <div className="relative">
            {symbol && (
              <span className="type-body pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-primary" aria-hidden="true">{symbol}</span>
            )}
            <Input
              ref={inputRef}
              placeholder={placeholder}
              inputMode="decimal"
              enterKeyHint="done"
              onKeyDown={e => {
                if (e.key.length === 1 && !/[0-9.,\-]/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  e.preventDefault();
                }
              }}
              className={cn(controlStyles, inputSize, 'text-right font-semibold tabular-nums', symbol && (symbol.length > 2 ? 'pl-14' : 'pl-10'))}
            />
          </div>
        </FieldShell>
      </TextField>
      <KeyboardAccessoryBar
        isOpen={isFocused}
        label={typeof label === 'string' && label.trim() ? label : 'Amount'}
        canClear={Boolean(props.value)}
        onClear={() => onChange?.('')}
        onDone={() => dismissNumericInput(inputRef.current)}
      />
    </>
  );
};

type AreaProps = FieldProps & Omit<React.ComponentProps<typeof TextField>, 'children' | 'className' | 'isInvalid'> & { placeholder?: string; rows?: number };

export const Textarea: React.FC<AreaProps> = ({ label, help, error, autofill, className, placeholder, rows = 3, ...props }) => (
  <TextField {...props} isInvalid={!!error} className={className}>
    <FieldShell label={label} help={help} error={error} autofill={autofill}>
      <TextArea rows={rows} placeholder={placeholder} className={cn(controlStyles, 'resize-y px-3 py-2.5 text-[.9375rem] font-medium max-md:text-base')} />
    </FieldShell>
  </TextField>
);

const dayCell =
  'flex size-10 cursor-pointer items-center justify-center rounded-full text-sm font-semibold text-ink outline-hidden data-[outside-month]:invisible data-[hovered]:bg-inset data-[disabled]:opacity-40 data-[selected]:bg-pill data-[selected]:text-on-pill data-[focus-visible]:outline-2 data-[focus-visible]:outline-focus';

const CalendarHeader = () => (
  <header className="mb-2 flex items-center justify-between">
    <AriaButton slot="previous" aria-label="Previous month" className="flex size-10 cursor-pointer items-center justify-center rounded-full text-ink data-[hovered]:bg-inset">
      <Icon name="ChevronLeft" size={20} />
    </AriaButton>
    <Heading className="type-body-strong text-ink" />
    <AriaButton slot="next" aria-label="Next month" className="flex size-10 cursor-pointer items-center justify-center rounded-full text-ink data-[hovered]:bg-inset">
      <Icon name="ChevronRight" size={20} />
    </AriaButton>
  </header>
);

const toValue = (value?: string | null): DateValue | null => {
  if (!value) return null;
  try { return parseDate(value.slice(0, 10)); } catch { return null; }
};

const CalendarButton = () => (
  <AriaButton aria-label="Open calendar" className="ml-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted data-[hovered]:bg-surface">
    <Icon name="calendar_today" size={20} />
  </AriaButton>
);

export interface DateInputProps extends FieldProps {
  /** `YYYY-MM-DD`, as Crystal stores dates. */
  value?: string | null;
  onChange: (value: string) => void;
  isDisabled?: boolean;
  isRequired?: boolean;
  /** Optional date format override, e.g. 'DD/MM/YYYY' or 'YYYY-MM-DD'. */
  dateFormat?: string;
}

/** A calendar popover on desktop, and a native iOS month-grid sheet on phones. */
export const DateInput: React.FC<DateInputProps> = ({ label, help, error, autofill, className, value, onChange, isDisabled, isRequired, dateFormat }) => {
  const isPhone = useIsMobile();
  const sheetNav = useSheetNav();
  const [isOpen, setOpen] = React.useState(false);

  if (isPhone) {
    const title = typeof label === 'string' && label.trim() ? label : 'Date';
    const displayText = formatMobileDate(value, dateFormat);
    const openPicker = () => {
      if (isDisabled) return;
      haptics.selection();
      if (sheetNav?.isInsideSheet) {
        setOpen(true);
        sheetNav.push({
          title,
          onPop: () => setOpen(false),
          content: (
            <MobileDateCalendar
              value={value}
              onSelect={iso => {
                onChange(iso);
                setOpen(false);
                sheetNav.pop();
              }}
            />
          ),
        });
      } else {
        setOpen(true);
      }
    };

    return (
      <div className={className}>
        <FieldShell label={label} help={help} error={error} autofill={autofill}>
          <button
            type="button"
            disabled={isDisabled}
            aria-haspopup="dialog"
            aria-required={isRequired || undefined}
            aria-invalid={!!error || undefined}
            onClick={openPicker}
            className={cn(
              controlStyles,
              inputSize,
              'touch-feedback flex cursor-pointer items-center justify-between gap-2 text-left active:bg-surface'
            )}
          >
            <span className={cn('min-w-0 flex-1 truncate tabular-nums', !displayText && 'text-muted')}>
              {displayText || 'Select date'}
            </span>
            <Icon name="calendar_today" size={18} className="shrink-0 text-muted" />
          </button>
        </FieldShell>
        {!sheetNav?.isInsideSheet && (
          <BottomSheet isOpen={isOpen} onClose={() => setOpen(false)} title={title} height="content">
            <MobileDateCalendar
              value={value}
              onSelect={iso => {
                onChange(iso);
                setOpen(false);
              }}
            />
          </BottomSheet>
        )}
      </div>
    );
  }

  const picker = (
    <DatePicker
      value={toValue(value)}
      onChange={(next: DateValue | null) => onChange(next ? next.toString() : '')}
      isDisabled={isDisabled}
      isRequired={isRequired}
      isInvalid={!!error}
      className={className}
    >
      <FieldShell label={label} help={help} error={error} autofill={autofill}>
        <Group className={cn(controlStyles, inputSize, 'flex items-center')}>
          <AriaDateInput className="flex flex-1 items-center gap-px">
            {segment => (
              <DateSegment
                segment={segment}
                className="rounded-sm px-0.5 tabular-nums outline-hidden data-[placeholder]:text-muted data-[focused]:bg-pill data-[focused]:text-on-pill"
              />
            )}
          </AriaDateInput>
          <CalendarButton />
        </Group>
      </FieldShell>
      <AriaPopover placement="bottom start" offset={8} className={cn(popoverStyles, 'p-3')}>
        <AriaDialog className="outline-hidden">
          <Calendar>
            <CalendarHeader />
            <CalendarGrid>{date => <CalendarCell date={date} className={dayCell} />}</CalendarGrid>
          </Calendar>
        </AriaDialog>
      </AriaPopover>
    </DatePicker>
  );

  if (dateFormat) {
    return <I18nProvider locale={getLocaleForDateFormat(dateFormat)}>{picker}</I18nProvider>;
  }

  return picker;
};

export interface DateRange { start: string; end: string }

/** Two dates, with one calendar. Phones use two native pickers. */
export const DateRangeInput: React.FC<Omit<DateInputProps, 'value' | 'onChange'> & { value?: DateRange | null; onChange: (value: DateRange | null) => void }> = ({ label, help, error, className, value, onChange, isDisabled, dateFormat }) => {
  const isPhone = useIsMobile();

  if (isPhone) {
    return (
      <div className={cn('grid grid-cols-2 gap-3', className)}>
        <DateInput label="From" value={value?.start} isDisabled={isDisabled} onChange={start => onChange({ start, end: value?.end ?? start })} error={error} dateFormat={dateFormat} />
        <DateInput label="To" value={value?.end} isDisabled={isDisabled} onChange={end => onChange({ start: value?.start ?? end, end })} dateFormat={dateFormat} />
      </div>
    );
  }

  const start = toValue(value?.start);
  const end = toValue(value?.end);

  const picker = (
    <DateRangePicker
      value={start && end ? ({ start, end } as never) : null}
      onChange={next => onChange(next ? { start: next.start.toString(), end: next.end.toString() } : null)}
      isDisabled={isDisabled}
      isInvalid={!!error}
      className={className}
    >
      <FieldShell label={label} help={help} error={error}>
        <Group className={cn(controlStyles, inputSize, 'flex items-center gap-1')}>
          <AriaDateInput slot="start" className="flex items-center gap-px">
            {segment => <DateSegment segment={segment} className="rounded-sm px-0.5 tabular-nums outline-hidden data-[placeholder]:text-muted data-[focused]:bg-pill data-[focused]:text-on-pill" />}
          </AriaDateInput>
          <span aria-hidden="true" className="text-muted">to</span>
          <AriaDateInput slot="end" className="flex flex-1 items-center gap-px">
            {segment => <DateSegment segment={segment} className="rounded-sm px-0.5 tabular-nums outline-hidden data-[placeholder]:text-muted data-[focused]:bg-pill data-[focused]:text-on-pill" />}
          </AriaDateInput>
          <CalendarButton />
        </Group>
      </FieldShell>
      <AriaPopover placement="bottom start" offset={8} className={cn(popoverStyles, 'p-3')}>
        <AriaDialog className="outline-hidden">
          <RangeCalendar>
            <CalendarHeader />
            <CalendarGrid>{date => <CalendarCell date={date} className={cn(dayCell, 'data-[selection-start]:rounded-full')} />}</CalendarGrid>
          </RangeCalendar>
        </AriaDialog>
      </AriaPopover>
    </DateRangePicker>
  );

  if (dateFormat) {
    return <I18nProvider locale={getLocaleForDateFormat(dateFormat)}>{picker}</I18nProvider>;
  }

  return picker;
};

const choiceRow = 'group flex min-h-6 cursor-pointer items-center gap-2.5 pointer-coarse:min-h-11 max-md:min-h-11 max-md:w-full data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50';
const choiceFocus = 'group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-focus';

type CheckboxProps = Omit<React.ComponentProps<typeof AriaCheckbox>, 'children' | 'className'> & { children: React.ReactNode; className?: string };

/** For choices that are saved with a form. */
export const Checkbox: React.FC<CheckboxProps> = ({ children, className, ...props }) => (
  <AriaCheckbox {...props} className={cn(choiceRow, className)}>
    {({ isSelected, isIndeterminate }) => {
      const isChecked = isSelected || isIndeterminate;
      return (
        <>
          <span
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-[6px] border transition-colors duration-[var(--duration-fast)]',
              choiceFocus,
              isChecked
                ? 'border-pill bg-pill text-on-pill'
                : 'border-black/15 bg-black/[0.03] dark:border-white/20 dark:bg-white/[0.04] group-hover:border-black/30 dark:group-hover:border-white/35'
            )}
          >
            {isSelected && <Icon name="check" size={13} className="stroke-[2.5]" />}
            {isIndeterminate && !isSelected && <span className="h-0.5 w-2.5 rounded-full bg-on-pill" />}
          </span>
          <span className="type-body min-w-0 text-ink pointer-events-none">{children}</span>
        </>
      );
    }}
  </AriaCheckbox>
);

export const RadioGroup: React.FC<Omit<React.ComponentProps<typeof AriaRadioGroup>, 'children' | 'className'> & { label: React.ReactNode; children: React.ReactNode; className?: string }> = ({ label, children, className, ...props }) => (
  <AriaRadioGroup {...props} className={className}>
    <Label className="type-label mb-1.5 block text-ink">{label}</Label>
    <div className="flex flex-col gap-1">{children}</div>
  </AriaRadioGroup>
);

export const Radio: React.FC<Omit<React.ComponentProps<typeof AriaRadio>, 'children' | 'className'> & { children: React.ReactNode }> = ({ children, ...props }) => (
  <AriaRadio {...props} className={choiceRow}>
    {({ isSelected }) => (
      <>
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface', isSelected && 'border-pill', choiceFocus)}>
          {isSelected && <span className="size-2.5 rounded-full bg-pill" />}
        </span>
        <span className="type-body min-w-0 text-ink pointer-events-none">{children}</span>
      </>
    )}
  </AriaRadio>
);

/** For settings that apply at once. */
export const Switch: React.FC<Omit<React.ComponentProps<typeof AriaSwitch>, 'children' | 'className'> & { children: React.ReactNode; className?: string }> = ({ children, className, onChange, ...props }) => (
  <AriaSwitch
    {...props}
    onChange={checked => {
      haptics.selection();
      onChange?.(checked);
    }}
    className={cn(choiceRow, 'justify-between', className)}
  >
    {({ isSelected }) => (
      <>
        <span className="type-body min-w-0 text-ink pointer-events-none">{children}</span>
        <span
          className={cn(
            'flex h-6 w-10 shrink-0 items-center rounded-full border border-line-strong bg-inset p-0.5 transition-colors duration-[var(--duration-fast)] max-md:h-[31px] max-md:w-[51px] max-md:p-[2px]',
            isSelected && 'border-pill bg-pill max-md:border-primary max-md:bg-primary',
            choiceFocus
          )}
        >
          <span
            className={cn(
              'size-[18px] rounded-full bg-line-strong transition-transform duration-[var(--duration-fast)] max-md:size-[27px] max-md:bg-solid max-md:shadow-xs',
              isSelected && 'translate-x-4 bg-on-pill max-md:translate-x-5 max-md:bg-solid'
            )}
          />
        </span>
      </>
    )}
  </AriaSwitch>
);

export const Slider: React.FC<Omit<React.ComponentProps<typeof AriaSlider<number>>, 'children' | 'className'> & { label: React.ReactNode; className?: string }> = ({ label, className, ...props }) => (
  <AriaSlider {...props} className={className}>
    <div className="mb-1.5 flex items-center justify-between">
      <Label className="type-label text-ink">{label}</Label>
      <SliderOutput className="type-label text-ink tabular-nums" />
    </div>
    <SliderTrack className="relative h-11 w-full">
      {({ state }) => (
        <>
          <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line" />
          <span className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-pill" style={{ width: `${state.getThumbPercent(0) * 100}%` }} />
          <SliderThumb className="top-1/2 size-6 cursor-grab rounded-full border-2 border-pill bg-solid shadow-sm data-[dragging]:cursor-grabbing data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus" />
        </>
      )}
    </SliderTrack>
  </AriaSlider>
);
