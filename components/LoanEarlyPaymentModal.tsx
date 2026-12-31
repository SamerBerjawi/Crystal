import React, { useMemo, useState } from 'react';
import { Account, ScheduledPayment } from '../types';
import { currencySign, formatCurrency, generateAmortizationSchedule, parseLocalDate, safeAdd, toLocalISOString } from '../utils';
import { type EarlyLoanPaymentItem, parseAmountInput } from '../utils/scheduleModel';
import { DetailList } from './AccountFrame';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { AmountInput, Checkbox, DateInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { SidePanel } from './ui/Overlays';

const PRESETS = [250, 500, 1000, 2500];

const amountDueFor = (payment: ScheduledPayment) =>
  payment.status === 'Partial' && payment.remainingAmount !== undefined
    ? payment.remainingAmount
    : payment.totalPayment;

const formatShortDate = (iso: string) =>
  parseLocalDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

interface LoanEarlyPaymentModalProps {
  onClose: () => void;
  account: Account;
  schedule: ScheduledPayment[];
  defaultPaymentNumber?: number;
  onRecordEarlyPayments: (items: EarlyLoanPaymentItem[], paymentDate: string) => void;
  onApplyScheduleOverride: (paymentNumber: number, extraPrincipal: number) => void;
}

const LoanEarlyPaymentModal: React.FC<LoanEarlyPaymentModalProps> = ({
  onClose,
  account,
  schedule,
  defaultPaymentNumber,
  onRecordEarlyPayments,
  onApplyScheduleOverride,
}) => {
  const isLending = account.type === 'Lending';
  const unpaid = useMemo(() => schedule.filter(payment => payment.status !== 'Paid'), [schedule]);

  const [paymentDate, setPaymentDate] = useState(() => toLocalISOString(new Date()));
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>(() => {
    const initial = unpaid.find(payment => payment.paymentNumber === defaultPaymentNumber)?.paymentNumber
      ?? unpaid[0]?.paymentNumber;
    return initial !== undefined ? [initial] : [];
  });
  const [extraAmount, setExtraAmount] = useState('');

  const selectedSet = useMemo(() => new Set(selectedNumbers), [selectedNumbers]);
  const selectedPayments = useMemo(
    () => unpaid.filter(payment => selectedSet.has(payment.paymentNumber)),
    [unpaid, selectedSet]
  );

  const scheduledTotal = useMemo(
    () => selectedPayments.reduce((sum, payment) => safeAdd(sum, amountDueFor(payment)), 0),
    [selectedPayments]
  );

  const singleSelected = selectedPayments.length === 1 ? selectedPayments[0] : undefined;
  const typed = parseAmountInput(extraAmount);
  const rawExtra = Number.isNaN(typed) || typed < 0 ? 0 : typed;
  const maxExtra = singleSelected
    ? singleSelected.outstandingBalance
    : unpaid.reduce((sum, payment) => safeAdd(sum, payment.status === 'Partial' ? (payment.remainingPrincipal ?? payment.principal) : payment.principal), 0);
  const extra = Math.min(rawExtra, Math.max(0, maxExtra));
  const totalToRecord = safeAdd(scheduledTotal, extra);

  const impact = useMemo(() => {
    if (!singleSelected || extra <= 0) return { interestSaved: 0, monthsSaved: 0, payoffDate: null };

    const simulated = generateAmortizationSchedule(account, [], {
      [singleSelected.paymentNumber]: {
        extraPrincipal: extra,
      },
    });
    const interestSaved = Math.max(0, schedule.reduce((sum, p) => safeAdd(sum, p.interest), 0) - simulated.reduce((sum, p) => safeAdd(sum, p.interest), 0));
    const lastPayment = simulated.find(p => p.outstandingBalance <= 0.01) ?? simulated[simulated.length - 1];
    const payoffDate = lastPayment ? parseLocalDate(lastPayment.date) : null;
    const originalEnd = schedule.length > 0 ? parseLocalDate(schedule[schedule.length - 1].date) : null;
    const monthsSaved = originalEnd && payoffDate
      ? Math.max(0, (originalEnd.getFullYear() - payoffDate.getFullYear()) * 12 + originalEnd.getMonth() - payoffDate.getMonth())
      : 0;

    return { interestSaved, monthsSaved, payoffDate };
  }, [account, schedule, singleSelected, extra]);

  const togglePayment = (paymentNumber: number) => {
    setSelectedNumbers(prev =>
      prev.includes(paymentNumber)
        ? prev.filter(n => n !== paymentNumber)
        : [...prev, paymentNumber].sort((a, b) => a - b)
    );
  };

  const addQuick = (paymentNumber?: number) => {
    if (paymentNumber === undefined) return;
    setSelectedNumbers(prev => (prev.includes(paymentNumber) ? prev : [...prev, paymentNumber].sort((a, b) => a - b)));
  };

  const record = () => {
    if (selectedPayments.length === 0) return;
    const items: EarlyLoanPaymentItem[] = selectedPayments.map((payment, index) => {
      const applyExtra = index === 0 ? extra : 0;
      const monthLabel = parseLocalDate(payment.date).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
      const baseDesc = isLending
        ? `Early Repayment #${payment.paymentNumber} (${monthLabel}) for ${account.name}`
        : `Early Payment #${payment.paymentNumber} (${monthLabel}) for ${account.name}`;
      const description = applyExtra > 0
        ? `${baseDesc} (+${formatCurrency(applyExtra, account.currency)} extra)`
        : baseDesc;
      return {
        payment,
        description,
        ...(applyExtra > 0 ? { extraPrincipal: applyExtra } : {}),
      };
    });
    onRecordEarlyPayments(items, paymentDate);
    onClose();
  };

  const applyToPlan = () => {
    if (!singleSelected || extra <= 0) return;
    onApplyScheduleOverride(singleSelected.paymentNumber, extra);
    onClose();
  };

  const verb = isLending ? 'Receive' : 'Record';
  const count = selectedPayments.length;
  const primaryLabel = count === 0
    ? `${verb} payment`
    : count === 1
      ? `${verb} 1 payment`
      : `${verb} ${count} payments`;

  const nextUnpaid = unpaid.find(p => !selectedSet.has(p.paymentNumber));
  const lastUnpaid = unpaid.length > 0 ? unpaid[unpaid.length - 1] : undefined;

  return (
    <SidePanel
      isOpen
      onClose={onClose}
      title="Early payment"
      description="Pick any months to settle early at their scheduled amount. Each month is recorded as its own transfer."
      footer={close => (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:items-center md:justify-end">
          <Button variant="ghost" className="md:mr-auto" onPress={close}>Cancel</Button>
          {singleSelected && extra > 0 && (
            <Button variant="secondary" onPress={applyToPlan}>Add extra to plan</Button>
          )}
          <Button isDisabled={count === 0 || totalToRecord <= 0} onPress={record}>{primaryLabel}</Button>
        </div>
      )}
    >
      <div className="space-y-4">
        <DateInput label="Payment date" value={paymentDate} onChange={setPaymentDate} isRequired />

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="type-label text-muted">Months to settle ({count} selected)</span>
            <div className="flex items-center gap-1.5">
              {nextUnpaid && (
                <Button variant="secondary" size="sm" onPress={() => addQuick(nextUnpaid.paymentNumber)}>
                  + Next
                </Button>
              )}
              {lastUnpaid && !selectedSet.has(lastUnpaid.paymentNumber) && (
                <Button variant="secondary" size="sm" onPress={() => addQuick(lastUnpaid.paymentNumber)}>
                  + Last
                </Button>
              )}
              {count > 0 && (
                <Button variant="ghost" size="sm" onPress={() => setSelectedNumbers([])}>
                  Clear
                </Button>
              )}
            </div>
          </div>

          <div className="max-h-64 divide-y divide-line overflow-y-auto rounded-[var(--radius-lg)] border border-line">
            {unpaid.map(payment => {
              const isSelected = selectedSet.has(payment.paymentNumber);
              const due = amountDueFor(payment);
              return (
                <div
                  key={payment.paymentNumber}
                  className={`flex items-center justify-between gap-3 px-3 py-2 transition-colors ${isSelected ? 'bg-inset' : 'hover:bg-inset/60'}`}
                >
                  <Checkbox
                    isSelected={isSelected}
                    onChange={() => togglePayment(payment.paymentNumber)}
                    className="min-w-0 flex-1"
                  >
                    <div className="min-w-0">
                      <p className="type-body-strong text-ink">
                        #{payment.paymentNumber} · {formatShortDate(payment.date)}
                      </p>
                      <p className="type-caption text-muted">
                        <Amount value={payment.principal} currency={account.currency} /> principal
                        {payment.interest > 0 && <> · <Amount value={payment.interest} currency={account.currency} /> interest</>}
                      </p>
                    </div>
                  </Checkbox>
                  <div className="shrink-0 text-right">
                    <p className="type-figure-row text-ink">
                      <Amount value={due} currency={account.currency} />
                    </p>
                    {payment.status !== 'Upcoming' && (
                      <Badge tone={payment.status === 'Overdue' ? 'negative' : 'attention'}>
                        {payment.status}
                      </Badge>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <AmountInput
            label="Extra principal (optional)"
            help={count > 1 ? 'Added to the first selected month.' : 'Leave empty to pay the scheduled amount only.'}
            currency={currencySign(account.currency)}
            value={extraAmount}
            onChange={setExtraAmount}
          />
          <div className="flex flex-wrap gap-2">
            {PRESETS.map(preset => (
              <Button key={preset} variant="secondary" size="sm" onPress={() => setExtraAmount(String(preset))}>
                <Amount value={preset} currency={account.currency} />
              </Button>
            ))}
            {extra > 0 && (
              <Button variant="ghost" size="sm" onPress={() => setExtraAmount('')}>Clear extra</Button>
            )}
          </div>
        </div>

        <DetailList items={[
          { label: 'Selected months', value: count > 0 ? selectedPayments.map(p => `#${p.paymentNumber}`).join(', ') : '—' },
          { label: 'Scheduled amount', value: <Amount value={scheduledTotal} currency={account.currency} /> },
          ...(extra > 0 ? [{ label: 'Extra principal', value: <Amount value={extra} currency={account.currency} /> }] : []),
          { label: 'Total to record', value: <Amount value={totalToRecord} currency={account.currency} /> },
          ...(singleSelected && extra > 0 ? [
            { label: 'Interest saved', value: <Amount value={impact.interestSaved} currency={account.currency} /> },
            { label: 'Time saved', value: `${impact.monthsSaved} ${impact.monthsSaved === 1 ? 'month' : 'months'}` },
            { label: 'New end date', value: impact.payoffDate?.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) ?? '—' },
          ] : []),
        ]} />
      </div>
    </SidePanel>
  );
};

export default LoanEarlyPaymentModal;
