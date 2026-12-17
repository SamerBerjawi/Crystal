import type { FinancialData } from '../types';
import {
  MATERIAL_DATA_ARRAY_KEYS,
  MATERIAL_DATA_OBJECT_KEYS,
  PERSISTED_SLICE_KEYS,
} from './sliceRegistry';
import { mergeFinancialData, threeWayMerge } from './threeWayMerge';

export type SaveFailureKind = 'auth_expired' | 'conflict' | 'client_rejected' | 'locked' | 'transient';

export interface SaveFailureClassification {
  kind: SaveFailureKind;
  retryable: boolean;
}

/**
 * Classifies HTTP save/conflict-GET failures so deterministic errors (400/401/403/409/413/415/422)
 * do not loop indefinitely while transient network/5xx/429 errors backoff-retry cleanly.
 */
export const classifySaveFailure = (status?: number): SaveFailureClassification => {
  if (status === 401 || status === 403) return { kind: 'auth_expired', retryable: false };
  if (status === 423) return { kind: 'locked', retryable: false };
  if (status === 409) return { kind: 'conflict', retryable: false };
  if (status === 400 || status === 413 || status === 415 || status === 422) {
    return { kind: 'client_rejected', retryable: false };
  }
  return { kind: 'transient', retryable: true };
};

/** Exact UTF-8 encoded byte length (unlike string `.length`, accounts for multi-byte characters). */
export const utf8ByteLength = (text: string): number => {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return Buffer.byteLength(text, 'utf8');
};

/** Computes exact UTF-8 byte length of an entire serialized keepalive payload. */
export const estimateSerializedBytes = (payload: unknown): number => utf8ByteLength(JSON.stringify(payload));

/**
 * Checks whether a financial payload carries real user financial data rather than empty default state.
 * Default-populated `preferences` and `userStats` objects alone do NOT mark a snapshot as material.
 */
export const hasMaterialFinancialData = (data: Partial<FinancialData> | null | undefined): boolean => {
  if (!data) return false;

  const hasArrays = MATERIAL_DATA_ARRAY_KEYS.some(key => {
    const value = data[key];
    return Array.isArray(value) && value.length > 0;
  });
  if (hasArrays) return true;

  const hasMaterialObjects = MATERIAL_DATA_OBJECT_KEYS.some(key => {
    const value = data[key];
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0);
  });
  if (hasMaterialObjects) return true;

  return Boolean(
    data.preferences &&
    data.preferences.dashboardLayouts &&
    typeof data.preferences.dashboardLayouts === 'object' &&
    Object.keys(data.preferences.dashboardLayouts).length > 0
  );
};

export interface AuthoritativeFetchResponse {
  ok: boolean;
  status?: number;
  data?: unknown;
}

export type ConflictMergeResolution =
  | {
      status: 'merged';
      merged: Partial<FinancialData>;
      serverCopy: Record<string, unknown>;
      authoritativeUpdatedAt: string;
    }
  | {
      status: 'fetch_failed';
      httpStatus?: number;
      retryable: boolean;
      kind: SaveFailureKind;
    };

/**
 * Resolves a 409 conflict strictly from an authoritative `GET /api/data` snapshot.
 * If fetching the authoritative snapshot fails, times out, or returns non-object JSON,
 * returns `fetch_failed` and NEVER falls back to overwriting remote data with unmerged local slices.
 */
export async function resolveConflictWithAuthoritativeFetch(params: {
  conflictUpdatedAt: string;
  baseSlices: Partial<Record<keyof FinancialData, unknown>>;
  localSlices: Partial<FinancialData>;
  fetchServerSnapshot: () => Promise<AuthoritativeFetchResponse>;
}): Promise<ConflictMergeResolution> {
  const { conflictUpdatedAt, baseSlices, localSlices, fetchServerSnapshot } = params;
  let fetched: AuthoritativeFetchResponse;
  try {
    fetched = await fetchServerSnapshot();
  } catch {
    return { status: 'fetch_failed', retryable: true, kind: 'transient' };
  }

  if (!fetched.ok) {
    const classified = classifySaveFailure(fetched.status);
    // Note: during conflict resolution, a transient 5xx/timeout/429 GET should retry later.
    return {
      status: 'fetch_failed',
      httpStatus: fetched.status,
      retryable: classified.retryable || fetched.status === 409,
      kind: classified.kind,
    };
  }

  if (!fetched.data || typeof fetched.data !== 'object' || Array.isArray(fetched.data)) {
    return { status: 'fetch_failed', httpStatus: fetched.status, retryable: true, kind: 'transient' };
  }

  const serverCopy = fetched.data as Record<string, unknown>;
  const authoritativeUpdatedAt =
    typeof serverCopy.lastUpdatedAt === 'string' && serverCopy.lastUpdatedAt.trim().length > 0
      ? serverCopy.lastUpdatedAt
      : conflictUpdatedAt;

  const keysToMerge = PERSISTED_SLICE_KEYS.filter(key => key in localSlices);
  const merged = mergeFinancialData(
    baseSlices as Record<string, unknown>,
    localSlices as Record<string, unknown>,
    serverCopy,
    keysToMerge,
  ) as Partial<FinancialData>;

  return {
    status: 'merged',
    merged,
    serverCopy,
    authoritativeUpdatedAt,
  };
}

export interface PostMergeReconciliationResult {
  reconciledSnapshot: FinancialData;
  /** Baseline overrides matching what is now committed on the server for slices edited mid-flight. */
  dirtyBaselineOverrides: Partial<Record<keyof FinancialData, unknown>>;
  preservedInFlightKeys: (keyof FinancialData)[];
}

/**
 * Reconciles React state immediately from a successful 409 conflict retry without issuing an extra
 * destructive `GET`: preserves edits made to any slice while the conflict save was in flight and keeps
 * `savedSlicesRef` aligned with the server-committed state so pending edits queue deterministically.
 */
export function buildPostMergeReconciliation(params: {
  baseSlices: Partial<Record<keyof FinancialData, unknown>>;
  sentSnapshot: Partial<FinancialData>;
  latestData: FinancialData;
  serverCopy: Record<string, unknown>;
  mergedSlices: Partial<FinancialData>;
  committedUpdatedAt: string;
}): PostMergeReconciliationResult {
  const { baseSlices, sentSnapshot, latestData, serverCopy, mergedSlices, committedUpdatedAt } = params;
  const reconciled: Record<string, unknown> = {
    ...serverCopy,
    lastUpdatedAt: committedUpdatedAt,
  };
  const dirtyBaselineOverrides: Partial<Record<keyof FinancialData, unknown>> = {};
  const preservedInFlightKeys: (keyof FinancialData)[] = [];

  for (const key of PERSISTED_SLICE_KEYS) {
    const committedValue =
      key in mergedSlices
        ? (mergedSlices as Record<string, unknown>)[key]
        : key in serverCopy
          ? serverCopy[key]
          : (latestData as unknown as Record<string, unknown>)[key];

    const hadSentKey = key in sentSnapshot;
    const preFlightValue = hadSentKey
      ? (sentSnapshot as Record<string, unknown>)[key]
      : baseSlices[key];
    const currentValue = (latestData as unknown as Record<string, unknown>)[key];

    // If the user mutated this slice while the save/conflict resolution was in flight, merge that edit
    // onto the newly committed server state and retain the server's value as the saved baseline so it saves next.
    const editedInFlight = preFlightValue !== undefined && currentValue !== preFlightValue;

    if (editedInFlight) {
      preservedInFlightKeys.push(key);
      dirtyBaselineOverrides[key] = committedValue;
      reconciled[key] =
        committedValue !== undefined
          ? threeWayMerge(preFlightValue, currentValue, committedValue)
          : currentValue;
    } else if (committedValue !== undefined) {
      reconciled[key] = committedValue;
    }
  }

  return {
    reconciledSnapshot: reconciled as unknown as FinancialData,
    dirtyBaselineOverrides,
    preservedInFlightKeys,
  };
}

export function shouldApplyRemoteRevision(input: {
  requestedAt: string | null;
  currentRevision: string | null;
  remoteRevision?: string;
  hasLocalChanges: boolean;
}): boolean {
  return !input.hasLocalChanges && input.requestedAt === input.currentRevision
    && typeof input.remoteRevision === 'string' && input.remoteRevision.length > 0
    && input.remoteRevision !== input.currentRevision;
}
