import { usePageVisible } from '../../lib/useRefreshPolicy';
import { createEagleQueryKeys } from './eagle-query-keys';
import { getEagleWorkspaceCache } from './eagle-workspace-cache';
import { ApiError } from '../../lib/api-error';
import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AssetOperationKind, AssetOperationSummary } from '@sekereagle/library-core';
import { createAssetOperationsApi } from '../../lib/asset-operations-api';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { getAssetOperationRefresher } from './asset-operation-refresh';
import { createOperationPollSchedule } from './asset-operation-polling';

export function useEnqueueAssetOperation() {
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const client = useQueryClient();
  const api = useMemo(() => createAssetOperationsApi(libraryMode), [libraryMode]);
  const pendingIds = useRef(new Map<string, string>());
  return async (kind: AssetOperationKind, assetIds: string[] = []) => {
    const key = JSON.stringify([ownerId, libraryMode, kind, [...assetIds].sort()]);
    const operationId = pendingIds.current.get(key) ?? crypto.randomUUID();
    pendingIds.current.set(key, operationId);
    const cache = getEagleWorkspaceCache(client, ownerId, libraryMode);
    const changes = cache.operations;
    cache.beginOperation(operationId, kind, assetIds);
    try {
      const operation = await api.enqueue({ operationId, kind, assetIds });
      pendingIds.current.delete(key);
      changes.observe(operation);
      void client.invalidateQueries({
        queryKey: createEagleQueryKeys(ownerId, libraryMode).operations,
      });
      return operation;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
        changes.reject(operationId, error.message);
        await client.invalidateQueries({
          queryKey: createEagleQueryKeys(ownerId, libraryMode).libraryCounts,
        });
        changes.confirmCounts();
      } else changes.uncertain(operationId, error instanceof Error ? error.message : String(error));
      throw error;
    }
  };
}
export function useAssetOperationList(includePrivate: boolean, enabled = true, observe = false) {
  const client = useQueryClient();
  const visibleWindow = usePageVisible();
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const schedule = useMemo(
    () => createOperationPollSchedule(),
    [ownerId, includePrivate, libraryMode],
  );
  const api = useMemo(() => createAssetOperationsApi(libraryMode), [libraryMode]);
  return useQuery({
    queryKey: createEagleQueryKeys(ownerId, libraryMode).operationList(includePrivate),
    queryFn: ({ signal }) => api.list(includePrivate, signal),
    enabled: enabled && visibleWindow,
    refetchOnWindowFocus: false,
    staleTime: 1000,
    retry: false,
    refetchInterval: (query) =>
      !observe ||
      !visibleWindow ||
      (query.state.error instanceof ApiError &&
        (query.state.error.status === 401 || query.state.error.status === 403))
        ? false
        : schedule(
            query.state.data,
            getEagleWorkspaceCache(client, ownerId, libraryMode).operations.hasPending(),
            query.state.error ? query.state.errorUpdateCount : 0,
          ),
    refetchIntervalInBackground: false,
  });
}
/** Observe durable outcomes even while a modal is closed. */
export function useAssetOperationProgress(includePrivate: boolean, enabled: boolean) {
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const client = useQueryClient();
  const rows = useAssetOperationList(includePrivate, enabled, true).data;
  const previous = useRef<AssetOperationSummary[] | undefined>(undefined);
  useEffect(() => {
    const mode = libraryMode;
    const changes = getEagleWorkspaceCache(client, ownerId, mode).operations;
    for (const tracked of changes.entries) {
      if (tracked.pending && !rows?.some((row) => row.id === tracked.id))
        void getAssetOperationRefresher(client, ownerId).reconcile(mode, {
          id: tracked.id,
          kind: tracked.kind,
          libraryMode: mode,
          total: tracked.assetIds.length,
          completed: 0,
          running: 0,
          queued: 0,
          failed: 0,
          cancelled: 0,
          state: 'STOPPED',
          errors: [],
        });
    }
    for (const row of rows ?? []) {
      if (row.undoOf && changes.entries.some((entry) => entry.id === row.undoOf)) {
        changes.setUndo(row.undoOf, row.id);
        if (!changes.entries.some((entry) => entry.id === row.id))
          getEagleWorkspaceCache(client, ownerId, mode).beginOperation(row.id, 'RESTORE', []);
      }
      const tracked = changes.entries.find((entry) => entry.id === row.id);
      const old = previous.current?.find((candidate) => candidate.id === row.id);
      if (tracked) changes.observe(row);
      if (
        !row.running &&
        !row.queued &&
        (tracked?.pending ||
          (previous.current !== undefined && JSON.stringify(old) !== JSON.stringify(row)))
      ) {
        void getAssetOperationRefresher(client, ownerId).reconcile(mode, row);
      }
    }
    previous.current = rows;
  }, [client, ownerId, libraryMode, rows]);
}
