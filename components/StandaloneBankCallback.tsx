import React, { useEffect, useRef, useState } from 'react';
import AuthCard from './AuthCard';
import { Button } from './ui/Actions';
import { Banner, Spinner } from './ui/States';

interface StandaloneBankCallbackProps {
  onContinueToSignIn: () => void;
}

/**
 * Shown when Enable Banking redirects back into Safari/SFSafariViewController instead of the
 * standalone PWA window (which has a separate cookie jar). Exchanges the single-use `state`
 * server-side without revealing session details or requiring a cookie here.
 */
const StandaloneBankCallback: React.FC<StandaloneBankCallbackProps> = ({ onContinueToSignIn }) => {
  const [status, setStatus] = useState<'working' | 'done' | 'error'>('working');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const code = params.get('code') || hashParams.get('code');
    const state = params.get('state') || hashParams.get('state');
    const oauthError = params.get('error') || hashParams.get('error');
    const oauthErrorDescription = params.get('error_description') || hashParams.get('error_description');

    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // Ignore history restriction errors.
    }

    if (oauthError && !code) {
      setStatus('error');
      setErrorMessage(oauthErrorDescription || `Bank authorization was cancelled (${oauthError}).`);
      return;
    }

    if (!code || !state) {
      setStatus('error');
      setErrorMessage('Missing authorization details from your bank. Switch back to Crystal and try again.');
      return;
    }

    fetch('/api/enable-banking/callback-handoff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, state }),
    })
      .then(async res => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({} as { message?: string }));
          throw new Error(body.message || 'Could not finish the bank handoff.');
        }
        setStatus('done');
      })
      .catch(err => {
        setStatus('error');
        setErrorMessage(err instanceof Error ? err.message : 'Could not finish the bank handoff.');
      });
  }, []);

  return (
    <AuthCard
      title={status === 'done' ? 'Bank approved' : status === 'error' ? 'Couldn’t finish connection' : 'Finishing bank approval'}
      description={
        status === 'done'
          ? 'Switch back to the Crystal app to finish syncing.'
          : status === 'error'
            ? 'You can return to Crystal and start the connection again.'
            : 'Confirming with your bank…'
      }
      footer="You can safely close this tab after returning to Crystal."
    >
      {status === 'working' && (
        <div className="flex items-center justify-center py-6 text-primary" role="status" aria-live="polite">
          <Spinner className="size-8" />
        </div>
      )}
      {status === 'done' && (
        <Banner tone="info">
          Crystal will pick up the connection automatically as soon as you switch back to the app.
        </Banner>
      )}
      {status === 'error' && errorMessage && (
        <Banner tone="error">{errorMessage}</Banner>
      )}
      <Button variant="secondary" block onPress={onContinueToSignIn}>
        Sign in here instead
      </Button>
    </AuthCard>
  );
};

export default StandaloneBankCallback;
