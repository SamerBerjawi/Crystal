import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import type { FinancialData } from '../types';
import { useDebounce } from './useDebounce';
import { computeArrayDelta, type EntityDelta } from '../utils/threeWayMerge';
import { canUseDevCache, DEV_STORAGE_KEY, LEGACY_DEV_STORAGE_KEY, saveDevCache } from '../utils/browserCache';
import {
  buildPostMergeReconciliation,
  classifySaveFailure,
  estimateSerializedBytes,
  hasMaterialFinancialData,
  resolveConflictWithAuthoritativeFetch,
  shouldApplyRemoteRevision,
} from '../utils/persistenceSync';

/**
 * Reads any locally cached dev/demo snapshot strictly when `(import.meta.env.DEV || isDemoMode) && !isAuthenticated`.
 */
export function readLocalDevSnapshot(options?: {
  isDevEnvironment?: boolean;
  isDemoMode?: boolean;
  isAuthenticated?: boolean;
}): Partial<FinancialData> | null {
  if (typeof window === 'undefined') return null;
  const isDev = options?.isDevEnvironment ?? Boolean((import.meta as any)?.env?.DEV);
  if (!(isDev || options?.isDemoMode) || options?.isAuthenticated) return null;
  try {
    const raw =
      window.localStorage.getItem(DEV_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_DEV_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<FinancialData>) : null;
  } catch {
    return null;
  }
}

import {
  DELTA_ELIGIBLE_KEYS,
  MATERIAL_DATA_ARRAY_KEYS,
  MATERIAL_DATA_OBJECT_KEYS,
  PERSISTED_SLICE_KEYS,
} from '../utils/sliceRegistry';

export {
  DELTA_ELIGIBLE_KEYS,
  MATERIAL_DATA_ARRAY_KEYS,
  MATERIAL_DATA_OBJECT_KEYS,
  PERSISTED_SLICE_KEYS,
};

/** Largest body a browser will send in a `keepalive` request (64 KiB), minus headroom. */
const KEEPALIVE_MAX_BYTES = 60_000;

export const hasMaterialData = hasMaterialFinancialData;

type SaveOutcome = {
  ok: boolean;
  status?: number;
  currentUpdatedAt?: string;
  lastUpdatedAt?: string;
  isConflict?: boolean;
  conflictFetchFailed?: boolean;
  retryable?: boolean;
};

const createRequestId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

interface UseFinancialPersistenceParams {
  isAuthenticated: boolean;
  isLocked: boolean;
  isDemoMode: boolean;
  isDataLoaded: boolean;
  isDevEnvironment: boolean;
  dataToSave: FinancialData;
  authorizedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  loadAllFinancialData: (data: FinancialData | null, options?: { skipNextSave?: boolean }) => void;
  latestDataRef: React.MutableRefObject<FinancialData>;
  lastUpdatedAtRef: React.MutableRefObject<string | null>;
  restoreInProgressRef: React.MutableRefObject<boolean>;
  allowEmptySaveRef: React.MutableRefObject<boolean>;
  savedSlicesRef: React.MutableRefObject<Partial<Record<keyof FinancialData, unknown>>>;
  baselinePendingRef: React.MutableRefObject<boolean>;
  loadGeneration: number;
}

export function useFinancialPersistence({
  isAuthenticated,
  isLocked,
  isDemoMode,
  isDataLoaded,
  isDevEnvironment,
  dataToSave,
  authorizedFetch,
  loadAllFinancialData,
  latestDataRef,
  lastUpdatedAtRef,
  restoreInProgressRef,
  allowEmptySaveRef,
  savedSlicesRef,
  baselinePendingRef,
  loadGeneration,
}: UseFinancialPersistenceParams) {
  const saveInFlightRef = useRef(false);
  const saveAgainRef = useRef(false);
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [syncStatus, setSyncStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const lastSaveFailureRef = useRef<SaveOutcome | null>(null);
  const pendingRequestIdRef = useRef<{ dirtyVersion: number; requestId: string } | null>(null);
  const dirtyVersionRef = useRef(0);
  const retryDelayRef = useRef(5000);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dirtySignal, setDirtySignal] = useState(0);
  const debouncedDirtySignal = useDebounce(dirtySignal, 900);
  const pendingBaselineOverridesRef = useRef<Partial<Record<keyof FinancialData, unknown>> | null>(null);

  const getDirtyKeys = useCallback(
    (data: FinancialData) => PERSISTED_SLICE_KEYS.filter(key => data[key] !== savedSlicesRef.current[key]),
    [savedSlicesRef],
  );

  useEffect(() => {
    if (!isAuthenticated || isLocked || isDemoMode || !isDataLoaded) return;
    let pending: AbortController | undefined;
    const hasLocalChanges = () => baselinePendingRef.current || restoreInProgressRef.current
      || saveInFlightRef.current || getDirtyKeys(latestDataRef.current).length > 0;
    const refresh = async () => {
      if (pending || document.visibilityState !== 'visible' || hasLocalChanges()) return;
      const requestedAt = lastUpdatedAtRef.current;
      const dirtyVersion = dirtyVersionRef.current;
      const request = new AbortController();
      pending = request;
      try {
        const response = await authorizedFetch('/api/data', { signal: request.signal, cache: 'no-store' });
        if (!response.ok) return;
        const remote = await response.json() as FinancialData | null;
        if (remote && !request.signal.aborted && shouldApplyRemoteRevision({
          requestedAt,
          currentRevision: lastUpdatedAtRef.current,
          remoteRevision: remote.lastUpdatedAt,
          hasLocalChanges: dirtyVersionRef.current !== dirtyVersion || hasLocalChanges(),
        })) {
          loadAllFinancialData(remote, { skipNextSave: true });
        }
      } catch {
        // Keep the current snapshot when the refresh is interrupted or offline.
      } finally {
        pending = undefined;
      }
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      pending?.abort();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [authorizedFetch, baselinePendingRef, getDirtyKeys, isAuthenticated, isDataLoaded, isDemoMode, isLocked,
    lastUpdatedAtRef, latestDataRef, loadAllFinancialData, restoreInProgressRef]);

  const markSliceDirty = useCallback((_slice?: keyof FinancialData) => {
    if (restoreInProgressRef.current) return;
    dirtyVersionRef.current += 1;
    pendingRequestIdRef.current = null;
    setDirtySignal(signal => signal + 1);
  }, [restoreInProgressRef]);

  const runSerialized = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = saveQueueRef.current.then(task, task);
    saveQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const postData = useCallback(
    async (payload: Record<string, unknown>, options?: { keepalive?: boolean; suppressErrors?: boolean }): Promise<SaveOutcome> => {
      if (!isAuthenticated || isDemoMode) return { ok: false };
      try {
        const response = await authorizedFetch('/api/data', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: options?.keepalive,
        });
        if (response.status === 423 && !options?.keepalive) window.location.reload();
        const body = await response.json().catch(() => ({} as any));
        if (response.ok) {
          return {
            ok: true,
            status: response.status,
            lastUpdatedAt: typeof body?.lastUpdatedAt === 'string' ? body.lastUpdatedAt : undefined,
          };
        }
        return {
          ok: false,
          status: response.status,
          currentUpdatedAt: typeof body?.currentUpdatedAt === 'string' ? body.currentUpdatedAt : undefined,
          isConflict: response.status === 409 && /data conflict/i.test(String(body?.message || '')),
          retryable: classifySaveFailure(response.status).retryable,
        };
      } catch {
        return { ok: false, retryable: true };
      }
    }, [authorizedFetch, isAuthenticated, isDemoMode]
  );

  const reportSaveSuccess = useCallback(() => { toast.dismiss('save-status'); }, []);
  const reportSaveFailure = useCallback((outcome: SaveOutcome, suppress?: boolean) => {
    if (suppress) return;
    if (outcome.status === 401 || outcome.status === 403) {
      toast.error('Your session has expired', {
        id: 'save-status', duration: Infinity,
        description: 'Your latest changes are not saved. Sign in again and repeat them.',
      });
    } else if (outcome.conflictFetchFailed) {
      toast.error('Sync paused — changes kept on this device', {
        id: 'save-status', duration: Infinity,
        description: outcome.retryable
          ? "Another device updated your data, and we couldn't reach the server to merge safely. Retrying…"
          : 'Another device updated your data. Reload or sign in again before syncing.',
      });
    } else if (outcome.status === 409) {
      toast.error("Your changes couldn't be saved", {
        id: 'save-status', duration: Infinity,
        description: 'Newer data exists on the server. Reload the page to continue with the latest version.',
      });
    } else if (!outcome.retryable && outcome.status && outcome.status >= 400 && outcome.status < 500) {
      toast.error("Your changes couldn't be saved", {
        id: 'save-status', duration: Infinity,
        description: 'The server rejected this update. Please review recent edits and try again.',
      });
    } else {
      toast.error('Changes not saved', {
        id: 'save-status', duration: Infinity,
        description: (typeof navigator !== 'undefined' && navigator.onLine === false)
          ? "You're offline. Your changes will be saved when you reconnect."
          : "The server couldn't be reached. Retrying…",
      });
    }
  }, []);

  const buildSavePayload = useCallback(
    (
      mode: 'partial' | 'full',
      slices: Partial<FinancialData>,
      previousUpdatedAt: string | null,
      options?: { useDeltas?: boolean; allowEmpty?: boolean; requestId?: string },
    ) => {
      const now = new Date().toISOString();
      const useDeltas = options?.useDeltas ?? true;
      const requestId = options?.requestId;
      if (mode === 'partial') {
        const fullSlices: Partial<FinancialData> = { ...slices };
        const deltas: Record<string, EntityDelta> = {};
        if (useDeltas) {
          for (const key of DELTA_ELIGIBLE_KEYS) {
            if (!(key in fullSlices)) continue;
            const delta = computeArrayDelta(
              savedSlicesRef.current[key] as { id: string }[] | undefined,
              fullSlices[key] as { id: string }[] | undefined,
            );
            if (delta) {
              deltas[key] = delta;
              delete fullSlices[key];
            }
          }
        }
        const payload: Record<string, unknown> = {
          partial: true,
          data: fullSlices,
          ...(Object.keys(deltas).length > 0 ? { deltas } : {}),
          lastUpdatedAt: now,
          previousUpdatedAt,
          ...(requestId ? { requestId } : {}),
        };
        return { now, payload };
      }
      const payload = {
        ...slices,
        lastUpdatedAt: now,
        previousUpdatedAt,
        ...(options?.allowEmpty ? { allowEmpty: true } : {}),
        ...(requestId ? { requestId } : {}),
      };
      return { now, payload: payload as Record<string, unknown> };
    },
    [savedSlicesRef],
  );

  const applyCommittedSlices = useCallback(
    (
      sentSlices: Partial<FinancialData>,
      result: {
        committedUpdatedAt: string;
        conflictMerged: boolean;
        serverCopy?: Record<string, unknown>;
        mergedSlices?: Partial<FinancialData>;
      },
    ) => {
      const committedKeys = Object.keys(sentSlices) as (keyof FinancialData)[];
      if (!result.conflictMerged || !result.serverCopy || !result.mergedSlices) {
        for (const key of committedKeys) {
          savedSlicesRef.current[key] = (sentSlices as Record<string, unknown>)[key];
        }
        return;
      }

      const reconciliation = buildPostMergeReconciliation({
        baseSlices: savedSlicesRef.current,
        sentSnapshot: sentSlices,
        latestData: latestDataRef.current,
        serverCopy: result.serverCopy,
        mergedSlices: result.mergedSlices,
        committedUpdatedAt: result.committedUpdatedAt,
      });

      pendingBaselineOverridesRef.current = reconciliation.dirtyBaselineOverrides;
      loadAllFinancialData(reconciliation.reconciledSnapshot, { skipNextSave: true });
      toast.info('Synced with changes from another device');
    },
    [latestDataRef, loadAllFinancialData, savedSlicesRef],
  );

  const executeSaveInternal = useCallback(
    async (
      mode: 'partial' | 'full',
      data: Partial<FinancialData>,
      options?: { keepalive?: boolean; suppressErrors?: boolean; allowEmpty?: boolean },
    ): Promise<boolean> => {
      const currentDirtyVersion = dirtyVersionRef.current;
      let requestId: string;
      if (pendingRequestIdRef.current && pendingRequestIdRef.current.dirtyVersion === currentDirtyVersion) {
        requestId = pendingRequestIdRef.current.requestId;
      } else {
        requestId = createRequestId();
        pendingRequestIdRef.current = { dirtyVersion: currentDirtyVersion, requestId };
      }

      let { now, payload } = buildSavePayload(mode, data, lastUpdatedAtRef.current, {
        useDeltas: true,
        allowEmpty: options?.allowEmpty,
        requestId,
      });
      let outcome = await postData(payload, options);

      if (!outcome.ok && outcome.isConflict && outcome.currentUpdatedAt) {
        // Full-wipe recovery (`allowEmpty`) is intentional and shouldn't pull old server state back in,
        // unless GET succeeds only to verify updatedAt. Never overwrite blindly on failed GET.
        const resolution = await resolveConflictWithAuthoritativeFetch({
          conflictUpdatedAt: outcome.currentUpdatedAt,
          baseSlices: savedSlicesRef.current,
          localSlices: data,
          fetchServerSnapshot: async () => {
            const response = await authorizedFetch('/api/data');
            if (!response.ok) return { ok: false, status: response.status };
            const parsed = await response.json().catch(() => null);
            return { ok: true, status: response.status, data: parsed };
          },
        });

        if (resolution.status === 'fetch_failed') {
          const failureOutcome: SaveOutcome = {
            ok: false,
            status: resolution.httpStatus ?? 409,
            currentUpdatedAt: outcome.currentUpdatedAt,
            isConflict: true,
            conflictFetchFailed: true,
            retryable: resolution.retryable,
          };
          lastSaveFailureRef.current = failureOutcome;
          reportSaveFailure(failureOutcome, options?.suppressErrors);
          return false;
        }

        const mergedToSend = (mode === 'full' && options?.allowEmpty) ? data : resolution.merged;
        const mergeRequestId = createRequestId();
        ({ now, payload } = buildSavePayload(mode, mergedToSend, resolution.authoritativeUpdatedAt, {
          useDeltas: false,
          allowEmpty: options?.allowEmpty,
          requestId: mergeRequestId,
        }));
        outcome = await postData(payload, options);
        if (outcome.ok) {
          const committedUpdatedAt = outcome.lastUpdatedAt ?? now;
          lastUpdatedAtRef.current = committedUpdatedAt;
          lastSaveFailureRef.current = null;
          pendingRequestIdRef.current = null;
          reportSaveSuccess();
          applyCommittedSlices(data, {
            committedUpdatedAt,
            conflictMerged: !(mode === 'full' && options?.allowEmpty),
            serverCopy: resolution.serverCopy,
            mergedSlices: mergedToSend,
          });
          return true;
        }
      }

      if (outcome.ok) {
        const committedUpdatedAt = outcome.lastUpdatedAt ?? now;
        lastUpdatedAtRef.current = committedUpdatedAt;
        lastSaveFailureRef.current = null;
        pendingRequestIdRef.current = null;
        reportSaveSuccess();
        applyCommittedSlices(data, { committedUpdatedAt, conflictMerged: false });
      } else {
        if (!outcome.retryable) {
          pendingRequestIdRef.current = null;
        }
        lastSaveFailureRef.current = outcome;
        reportSaveFailure(outcome, options?.suppressErrors);
      }
      return outcome.ok;
    },
    [
      applyCommittedSlices,
      authorizedFetch,
      buildSavePayload,
      lastUpdatedAtRef,
      postData,
      reportSaveFailure,
      reportSaveSuccess,
      savedSlicesRef,
    ],
  );

  const sendWithConflictRetry = useCallback(
    async (
      mode: 'partial' | 'full',
      data: Partial<FinancialData>,
      options?: { keepalive?: boolean; suppressErrors?: boolean; allowEmpty?: boolean },
    ): Promise<boolean> => {
      if (options?.keepalive) {
        return executeSaveInternal(mode, data, options);
      }
      return runSerialized(async () => {
        saveInFlightRef.current = true;
        setSyncStatus('saving');
        try {
          const ok = await executeSaveInternal(mode, data, options);
          if (ok) {
            retryDelayRef.current = 5000;
            if (getDirtyKeys(latestDataRef.current).length === 0) {
              setSyncStatus('saved');
            }
          } else {
            setSyncStatus('unsaved');
          }
          return ok;
        } finally {
          saveInFlightRef.current = false;
        }
      });
    },
    [executeSaveInternal, getDirtyKeys, latestDataRef, runSerialized],
  );

  const saveData = useCallback(
    async (data: FinancialData, options?: { keepalive?: boolean; suppressErrors?: boolean; allowEmpty?: boolean }): Promise<boolean> => {
      if (!options?.allowEmpty && !hasMaterialData(data)) {
        console.warn('Skipping auto-save of empty data payload to prevent potential data loss.');
        return false;
      }
      return sendWithConflictRetry('full', data, options);
    }, [sendWithConflictRetry]
  );

  const savePartialData = useCallback(
    async (data: Partial<FinancialData>, options?: { keepalive?: boolean; suppressErrors?: boolean }): Promise<boolean> => {
      return sendWithConflictRetry('partial', data, options);
    }, [sendWithConflictRetry]
  );

  const savePartialDataWithRetry = useCallback(
    async (data: Partial<FinancialData>, options?: { attempts?: number }): Promise<boolean> => {
      const maxAttempts = Math.max(1, options?.attempts ?? 3);
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const succeeded = await savePartialData(data);
        if (succeeded) return true;
        if (lastSaveFailureRef.current && lastSaveFailureRef.current.retryable === false) {
          return false;
        }
        if (attempt < maxAttempts) await new Promise(resolve => setTimeout(resolve, attempt * 1000));
      }
      return false;
    }, [savePartialData]
  );

  useEffect(() => {
    latestDataRef.current = dataToSave;
    const isDevOrDemo = Boolean((import.meta as any)?.env?.DEV) || isDevEnvironment || isDemoMode;
    if (!(isDevOrDemo && isDataLoaded && isDemoMode && !isAuthenticated && canUseDevCache({ isDevEnvironment, isDemoMode, isAuthenticated }) && hasMaterialData(dataToSave))) return;
    const timer = setTimeout(() => { void saveDevCache(dataToSave, { isDevEnvironment, isDemoMode, isAuthenticated }); }, 1500);
    return () => clearTimeout(timer);
  }, [dataToSave, isDevEnvironment, isDataLoaded, isDemoMode, isAuthenticated, latestDataRef]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setDirtySignal(signal => signal + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  useEffect(() => {
    if (!isDataLoaded) return;
    if (baselinePendingRef.current) {
      const overrides = pendingBaselineOverridesRef.current;
      pendingBaselineOverridesRef.current = null;
      const baseline: Partial<Record<keyof FinancialData, unknown>> = {};
      for (const key of PERSISTED_SLICE_KEYS) {
        baseline[key] = overrides && key in overrides ? overrides[key] : dataToSave[key];
      }
      savedSlicesRef.current = baseline;
      baselinePendingRef.current = false;
      if (getDirtyKeys(dataToSave).length > 0) {
        setSyncStatus('unsaved');
        setDirtySignal(signal => signal + 1);
      } else {
        setSyncStatus('saved');
      }
      return;
    }
    if (getDirtyKeys(dataToSave).length > 0) {
      setSyncStatus('unsaved');
      setDirtySignal(signal => signal + 1);
    }
  }, [dataToSave, loadGeneration, isDataLoaded, getDirtyKeys, baselinePendingRef, savedSlicesRef]);

  useEffect(() => {
    if (!isDataLoaded || !isAuthenticated || isDemoMode || restoreInProgressRef.current) return;
    if (baselinePendingRef.current) return;

    const persistDirtySlices = async () => {
      if (saveInFlightRef.current) { saveAgainRef.current = true; return; }

      const currentData = latestDataRef.current;
      const dirtyKeys = getDirtyKeys(currentData);
      if (dirtyKeys.length === 0) {
        setSyncStatus('saved');
        return;
      }

      const allowEmpty = allowEmptySaveRef.current;
      const isFullSave = allowEmpty || dirtyKeys.length >= PERSISTED_SLICE_KEYS.length;
      if (isFullSave && !allowEmpty && !hasMaterialData(currentData)) {
        for (const key of dirtyKeys) savedSlicesRef.current[key] = currentData[key];
        setSyncStatus('saved');
        return;
      }

      let succeeded = false;
      if (isFullSave) {
        succeeded = await saveData(currentData, { allowEmpty });
      } else {
        const partialPayload: Partial<FinancialData> = {};
        for (const key of dirtyKeys) (partialPayload as any)[key] = currentData[key];
        succeeded = await savePartialData(partialPayload);
      }

      if (succeeded) {
        if (allowEmpty) allowEmptySaveRef.current = false;
        retryDelayRef.current = 5000;
      } else {
        setSyncStatus('unsaved');
        const canRetry = lastSaveFailureRef.current?.retryable ?? classifySaveFailure(lastSaveFailureRef.current?.status).retryable;
        if (canRetry) {
          const delay = retryDelayRef.current;
          retryDelayRef.current = Math.min(delay * 2, 30_000);
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => setDirtySignal(signal => signal + 1), delay);
        }
      }
      if (succeeded && (saveAgainRef.current || getDirtyKeys(latestDataRef.current).length > 0)) {
        saveAgainRef.current = false;
        setDirtySignal(signal => signal + 1);
      }
    };
    void persistDirtySlices();
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [debouncedDirtySignal, isAuthenticated, isDataLoaded, isDemoMode, saveData, savePartialData, getDirtyKeys, allowEmptySaveRef, baselinePendingRef, latestDataRef, restoreInProgressRef, savedSlicesRef]);

  useEffect(() => {
    if (!isAuthenticated || isDemoMode || typeof window === 'undefined') return;
    let lastKeepaliveVersion = -1;

    const flushDirtyKeepalive = (): 'clean' | 'flushed' | 'needs-prompt' => {
      if (!isDataLoaded || baselinePendingRef.current || restoreInProgressRef.current) return 'clean';
      const currentData = latestDataRef.current;
      const dirtyKeys = getDirtyKeys(currentData);
      if (dirtyKeys.length === 0) return 'clean';
      const isFullSave = allowEmptySaveRef.current || dirtyKeys.length >= PERSISTED_SLICE_KEYS.length;
      if (isFullSave && !allowEmptySaveRef.current && !hasMaterialData(currentData)) return 'clean';

      if (
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        saveInFlightRef.current ||
        lastSaveFailureRef.current !== null
      ) {
        return 'needs-prompt';
      }

      const fullDirtyPayload: Partial<FinancialData> = {};
      for (const key of dirtyKeys) (fullDirtyPayload as any)[key] = currentData[key];
      const { payload } = buildSavePayload('partial', fullDirtyPayload, lastUpdatedAtRef.current, { useDeltas: true });
      const estimatedBytes = estimateSerializedBytes(payload);
      if (estimatedBytes > KEEPALIVE_MAX_BYTES) return 'needs-prompt';

      if (lastKeepaliveVersion === dirtyVersionRef.current) return 'flushed';
      lastKeepaliveVersion = dirtyVersionRef.current;
      void postData(payload, { keepalive: true, suppressErrors: true });
      return 'flushed';
    };

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      // Prompt rather than silently dropping edits when offline, mid-save, after a prior error, or above keepalive size limit.
      if (flushDirtyKeepalive() === 'needs-prompt') {
        event.preventDefault();
        event.returnValue = '';
      }
    };

    // iOS/iPadOS WebKit rarely fires `beforeunload` when switching apps or suspending a standalone PWA.
    const handlePageHide = () => {
      flushDirtyKeepalive();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushDirtyKeepalive();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isAuthenticated, isDataLoaded, isDemoMode, buildSavePayload, postData, getDirtyKeys, allowEmptySaveRef, baselinePendingRef, lastUpdatedAtRef, latestDataRef, restoreInProgressRef]);

  return {
    syncStatus,
    setDirtySignal,
    markSliceDirty,
    getDirtyKeys,
    saveData,
    savePartialData,
    savePartialDataWithRetry,
  };
}
