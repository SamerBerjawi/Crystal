import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Transaction } from '../../types';
import { deleteTaxDocument, downloadTaxDocument, listTaxDocuments, TaxApiError, uploadTaxDocument, type TaxDocument } from '../../utils/taxApi';
import { Button } from '../ui/Actions';
import { Row } from '../ui/Display';
import { ConfirmDialog } from '../ui/Overlays';
import { FactSection } from './TransactionDetailParts';

const ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp,text/plain';

/**
 * Receipts and documents for one transaction (AT-308). Reuses the encrypted document store of the Tax pack: files stay on
 * your own server, nothing reads them, and nothing creates or changes a transaction from them.
 */
const TransactionDocuments: React.FC<{ tx: Transaction }> = ({ tx }) => {
  const [docs, setDocs] = useState<TaxDocument[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<TaxDocument | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    try {
      const { documents } = await listTaxDocuments();
      setDocs(documents.filter(doc => doc.transactionId === tx.id));
      setError('');
    } catch (err) {
      setDocs([]);
      setError(err instanceof TaxApiError ? err.message : 'Could not load the documents.');
    }
  }, [tx.id]);
  useEffect(() => { void reload(); }, [reload]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); setError(''); } catch (err) { setError(err instanceof TaxApiError ? err.message : 'Something went wrong. Try again.'); }
    setBusy(false);
  };

  const onFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    const year = Number(tx.date.slice(0, 4));
    void run(async () => {
      for (const file of files) await uploadTaxDocument(file, { year, label: file.name.replace(/\.[^.]+$/, '') || file.name, transactionId: tx.id });
      await reload();
    });
  };

  return (
    <FactSection
      label="Receipts and documents"
      icon="receipt"
      action={<Button variant="secondary" size="sm" icon="add-01" isDisabled={busy} onPress={() => input.current?.click()}>Attach</Button>}
    >
      {docs === null ? <p className="type-caption text-muted">Loading…</p>
        : docs.length === 0 ? <p className="type-caption text-muted">None yet. PDF, image or text files, kept on your own server.</p>
        : (
          <div className="divide-y divide-line">
            {docs.map(doc => (
              <Row
                key={doc.id}
                title={doc.label}
                context={doc.filename}
                trailing={(
                  <span className="flex gap-1">
                    <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => void run(() => downloadTaxDocument(doc))}>Download</Button>
                    <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => setToDelete(doc)}>Delete</Button>
                  </span>
                )}
              />
            ))}
          </div>
        )}
      {error && <p role="alert" className="type-caption mt-2 text-money-out">{error}</p>}
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={onFiles} aria-label="Attach a receipt or document" />
      <ConfirmDialog
        isOpen={!!toDelete}
        onClose={() => setToDelete(null)}
        title="Delete this document?"
        message={toDelete ? `${toDelete.filename} is removed from your server and cannot be recovered, except from a backup.` : ''}
        confirmLabel="Delete"
        isDestructive
        onConfirm={() => { const doc = toDelete; setToDelete(null); if (doc) void run(async () => { await deleteTaxDocument(doc.id); await reload(); }); }}
      />
    </FactSection>
  );
};

export default TransactionDocuments;
