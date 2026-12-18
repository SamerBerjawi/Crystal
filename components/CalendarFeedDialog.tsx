import { useEffect, useState } from 'react';
import { Button } from './ui/Actions';
import { TextInput } from './ui/Fields';
import { Dialog } from './ui/Overlays';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

const endpoint = '/api/planning-calendar';

export default function CalendarFeedDialog({ dates, accountNames, onClose }: {
  dates: string[];
  accountNames: string[];
  onClose: () => void;
}) {
  const [publishedAt, setPublishedAt] = useState<string | null | undefined>();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void fetchWithTimeout(endpoint, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const { publishedAt } = await response.json();
      if (!controller.signal.aborted) setPublishedAt(publishedAt);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Sign in to manage a private calendar feed.');
    });
    return () => controller.abort();
  }, []);

  const change = async (method: 'POST' | 'PUT' | 'DELETE') => {
    setBusy(true);
    setError('');
    try {
      const response = await fetchWithTimeout(endpoint, {
        method,
        ...(method === 'DELETE' ? {} : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dates }),
        }),
      });
      if (!response.ok) {
        if (response.status === 404) setPublishedAt(null);
        throw new Error();
      }
      if (method === 'DELETE') {
        setPublishedAt(null);
        setUrl('');
      } else {
        const { publishedAt, token } = await response.json();
        if (token) {
          const link = new URL('/api/planning-calendar.ics', window.location.origin);
          link.searchParams.set('token', token);
          setUrl(link.href);
        }
        setPublishedAt(publishedAt);
      }
    } catch {
      setError('The feed could not be updated. Reopen this dialog to check its status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen title="Private calendar feed" onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-3">
        <p className="type-body text-muted">Each published day shows one “Planned movement” for the selected accounts. Publish again when your plan changes.</p>
        <p className="type-caption text-muted">Anyone with the link can read the dates. Revoking the link stops future downloads. Calendar apps may keep copies they already downloaded.</p>
        <p className="type-body text-ink">{accountNames.length ? accountNames.join(', ') : 'Choose accounts in Calendar before publishing.'}</p>
        {publishedAt && <p className="type-caption text-muted">Last published {new Date(publishedAt).toLocaleString()}</p>}
        {url && <TextInput label="Private subscription URL" value={url} isReadOnly help="Copy this URL now. Crystal shows it when you create the feed." />}
        {error && <p role="alert" className="type-caption text-attention-text">{error}</p>}
        {publishedAt !== undefined && (
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={busy || !accountNames.length} onPress={() => void change(publishedAt ? 'PUT' : 'POST')}>
              {publishedAt ? 'Publish selected dates' : 'Create private feed'}
            </Button>
            {publishedAt && <Button variant="secondary" isDisabled={busy} onPress={() => void change('DELETE')}>Revoke link</Button>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
