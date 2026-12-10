import React, { useMemo, useRef, useState } from 'react';
import type { ScheduledPayment } from '../types';
import { parseLenderSchedule, lenderRowsToOverrides } from '../utils/lenderSchedule';
import { Button } from './ui/Actions';
import { Textarea } from './ui/Fields';
import { Dialog } from './ui/Overlays';

interface LoanPaymentBulkEditModalProps {
  schedule: ScheduledPayment[];
  onClose: () => void;
  /** Edits for the rows that read cleanly; rows with a problem are left out. */
  onApply: (edits: Record<number, Partial<ScheduledPayment>>) => void;
}

const MAX_SCHEDULE_BYTES = 1_000_000;

const fmt = (value?: number) => (value === undefined ? '—' : value.toFixed(2));

/**
 * Paste payments or choose the lender's schedule file (AT-506). Each line becomes an edit of that payment, the same as
 * "Edit payment"; payments already paid keep what was recorded. Nothing changes until you apply.
 */
const LoanPaymentBulkEditModal: React.FC<LoanPaymentBulkEditModalProps> = ({ schedule, onClose, onApply }) => {
  const [text, setText] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => parseLenderSchedule(text, schedule), [text, schedule]);
  const valid = rows.filter(row => !row.error);
  const problems = rows.length - valid.length;

  const readFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    // AT-803: a lender schedule is small; refuse anything over 1 MB instead of reading it, and leave the text as it was.
    if (file.size > MAX_SCHEDULE_BYTES) {
      setFileError('That file is over 1 MB, too large to be a payment schedule. Choose the schedule itself or paste it.');
      return;
    }
    setFileError(null);
    setText(await file.text());
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title="Import or paste payments"
      description="Paste lines of number, total, principal, interest, or choose your lender's schedule as CSV or text. Columns with a header row are matched by name; decimal commas work."
      isDirty={!!text}
      footer={close => (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="ghost" onPress={close}>Cancel</Button>
          <Button isDisabled={valid.length === 0} onPress={() => onApply(lenderRowsToOverrides(valid))}>
            {valid.length ? `Apply ${valid.length}${problems ? `, skip ${problems}` : ''}` : 'Apply'}
          </Button>
        </div>
      )}
    >
      <input ref={fileInput} type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" aria-label="Lender schedule file" className="sr-only" tabIndex={-1} onChange={readFile} />
      <div className="space-y-3">
        <Button variant="secondary" size="sm" icon="upload-04" onPress={() => fileInput.current?.click()}>Choose file</Button>
        {fileError && <p role="alert" className="type-caption text-ink">{fileError}</p>}
        <Textarea label="Payments" rows={6} placeholder="12 2156,68 1302,77 853,91" value={text} onChange={value => { setText(value); setFileError(null); }} />
        {rows.length > 0 && (
          <ul className="divide-y divide-line" aria-label="Preview">
            {rows.map(row => (
              <li key={row.line} className="type-caption py-1.5 tabular-nums">
                {row.error
                  ? <span className="text-money-out">{row.error}</span>
                  : <>
                      <span className="text-ink">Payment {row.paymentNumber}: total {fmt(row.totalPayment)}, principal {fmt(row.principal)}, interest {fmt(row.interest)}</span>
                      {row.notes.length > 0 && <span className="block text-muted">{row.notes.join('; ')}</span>}
                    </>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
};

export default LoanPaymentBulkEditModal;
