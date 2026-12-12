import {
  eagleAssetListFilters,
  eagleQuerySection,
  isEagleAssetListShape,
  isEagleQuery,
  isEagleTaskCenterKey,
} from '../../lib/eagle-query-key-shape';
import type { LibraryMode } from '../../lib/library-api-scope';

export function createEagleQueryKeys(
  ownerId: string | null,
  libraryMode: LibraryMode = 'MATERIAL',
) {
  const root = ['eagle', ownerId, libraryMode] as const;
  return {
    owner: ['eagle', ownerId] as const,
    taskCenter: ['task-center', ownerId, libraryMode] as const,
    root,
    vectorSummary: [...root, 'vector-summary'] as const,
    pyramid: (assetId: string) => [...root, 'pyramid', assetId] as const,
    agent: (visible: boolean) => [...root, 'agent', visible] as const,
    agentRequests: (visible: boolean) => [...root, 'agent', visible, 'requests'] as const,
    agentRequest: (visible: boolean, id: string) =>
      [...root, 'agent', visible, 'request', id] as const,
    agentRequestHistory: (visible: boolean, id: string) =>
      [...root, 'agent', visible, 'history', id] as const,
    agentInstructions: [...root, 'agent', 'instructions'] as const,
    agentKinds: [...root, 'agent', 'kinds'] as const,
    photoStackAsset: (id: string) => [...root, 'stack-asset', id] as const,
    assets: [...root, 'assets'] as const,
    libraryCounts: [...root, 'assets', 'library-count'] as const,
    libraryCount: (visible: boolean, revision: number) =>
      [...root, 'assets', 'library-count', visible, revision] as const,
    operations: [...root, 'operations'] as const,
    operationList: (visible: boolean) => [...root, 'operations', visible] as const,
    duplicates: [...root, 'duplicates'] as const,
    assetList: (view: string, filters: object) => [...root, 'assets', view, filters] as const,
    assetDetails: [...root, 'asset-detail'] as const,
    assetDetailPrefix: (assetId: string | null) => [...root, 'asset-detail', assetId] as const,
    assetDetail: (assetId: string | null, view: string) =>
      [...root, 'asset-detail', assetId, view] as const,
    assetUpdates: (assetIds: string[]) => [...root, 'asset-updates', assetIds] as const,
    manualTags: [...root, 'manual-tags'] as const,
    manualTagGroups: [...root, 'manual-tag-groups'] as const,
    smartFolders: [...root, 'smart-folders'] as const,
  };
}

export {
  eagleAssetListFilters,
  eagleQuerySection,
  isEagleAssetListShape,
  isEagleQuery,
  isEagleTaskCenterKey,
};

export function isEagleAssetDetailKey(key: readonly unknown[], ownerId: string, mode: string) {
  return (
    isEagleQuery(key, ownerId, mode) && (key[3] === 'asset-detail' || key[3] === 'stack-asset')
  );
}

export function isEagleOperationKey(key: readonly unknown[], ownerId: string, mode: string) {
  return isEagleQuery(key, ownerId, mode) && key[3] === 'operations';
}

export function isEagleAssetListKey(
  key: readonly unknown[],
  ownerId: string,
  mode: string,
  view?: 'ACTIVE' | 'PRIVATE' | 'TRASH',
) {
  return (
    isEagleQuery(key, ownerId, mode) &&
    key.length === 6 &&
    key[3] === 'assets' &&
    ['ACTIVE', 'PRIVATE', 'TRASH'].includes(key[4] as string) &&
    (view === undefined || key[4] === view) &&
    key[5] !== null &&
    typeof key[5] === 'object' &&
    !Array.isArray(key[5])
  );
}
