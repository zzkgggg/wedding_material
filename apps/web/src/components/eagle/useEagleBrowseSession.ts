import { useEffect, useId, useMemo, useState } from 'react';
import { hashKey } from '@tanstack/react-query';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import type { LibraryMode } from '../../lib/library-api-scope';
import {
  buildEagleQuickFilterQuery,
  countActiveEagleQuickFilters,
  createEmptyEagleQuickFilterState,
  type EagleQuickFilterState,
} from './eagle-quick-filter-state';
import type { getEagleWorkspaceCache, EagleLibraryView } from './eagle-workspace-cache';

type EagleWorkspaceSection = 'TAGS' | 'PENDING' | 'SETTINGS' | 'TASKS';

const EAGLE_PREFERENCES_KEY = 'seker-eagle.preferences.v1';
const DEFAULT_THUMBNAIL_SIZE = 210;

function getWorkspaceSection(view: EagleLibraryView): EagleWorkspaceSection | null {
  if (view === 'MANUAL_TAGS') return 'TAGS';
  if (view === 'PROCESSING') return 'TASKS';
  if (view === 'VECTOR_REVIEW' || view === 'VECTOR_UNCLASSIFIED') return 'PENDING';
  if (view === 'VECTOR_TAGS' || view === 'ACCOUNT' || view === 'APPEARANCE') return 'SETTINGS';
  return null;
}

function readThumbnailSize(preferencesKey = EAGLE_PREFERENCES_KEY): number {
  try {
    const preferences: unknown = JSON.parse(window.localStorage.getItem(preferencesKey) ?? '{}');
    const value =
      typeof preferences === 'object' && preferences !== null && 'thumbnailSize' in preferences
        ? preferences.thumbnailSize
        : undefined;
    return typeof value === 'number' && value >= 140 && value <= 320
      ? value
      : DEFAULT_THUMBNAIL_SIZE;
  } catch {
    return DEFAULT_THUMBNAIL_SIZE;
  }
}

export interface EagleBrowseSelectionSnapshot {
  selectedAssetIds: string[];
  selectedAssetId: string | null;
  isBatchSelection: boolean;
  selectionMode: boolean;
}

export function useEagleBrowseSession(options: {
  ownerId: string;
  libraryMode: LibraryMode;
  privateVisible: boolean;
  compact: boolean;
  privacyRulesRevision: number;
  workspaceCache: ReturnType<typeof getEagleWorkspaceCache>;
  selection: EagleBrowseSelectionSnapshot;
}) {
  const { ownerId, libraryMode, privateVisible, workspaceCache, selection } = options;
  const preferencesKey = `${EAGLE_PREFERENCES_KEY}:${JSON.stringify([ownerId, libraryMode])}`;

  const [search, setSearch] = useState(() =>
    privateVisible ? '' : (workspaceCache.browse?.search ?? ''),
  );
  const [libraryView, setLibraryView] = useState<EagleLibraryView>(() => {
    const saved = !privateVisible ? workspaceCache.browse?.libraryView : undefined;
    return saved && saved !== 'PRIVATE' ? saved : 'ACTIVE';
  });
  const [smartFolderOrder, setSmartFolderOrder] = useState<'DATE' | 'RELEVANCE'>(() =>
    privateVisible ? 'DATE' : (workspaceCache.browse?.smartFolderOrder ?? 'DATE'),
  );
  const [activeSmartFolderId, setActiveSmartFolderId] = useState<string | null>(() =>
    !privateVisible && libraryView === 'ACTIVE'
      ? (workspaceCache.browse?.activeSmartFolderId ?? null)
      : null,
  );
  const [filterResetKey, setFilterResetKey] = useState(0);
  // Search commits explicitly on Enter, so it applies immediately instead of
  // debouncing every keystroke into its own backend query.
  const deferredSearch = search.normalize('NFKC').trim();
  const [quickFilters, setQuickFilters] = useState<EagleQuickFilterState>(
    () =>
      (!privateVisible && workspaceCache.browse?.quickFilters) ||
      createEmptyEagleQuickFilterState(),
  );
  const deferredQuickFilters = useDebouncedValue(quickFilters, 150, filterResetKey);
  const filterInputsPending = hashKey([quickFilters]) !== hashKey([deferredQuickFilters]);
  const [filtersExpanded, setFiltersExpanded] = useState(
    () => !privateVisible && (workspaceCache.browse?.filtersExpanded ?? false),
  );
  const filterPanelId = useId();
  const [isInspectorVisible, setIsInspectorVisible] = useState(
    () => !privateVisible && (workspaceCache.browse?.isInspectorVisible ?? false),
  );
  const [thumbnailSize, setThumbnailSize] = useState(() => readThumbnailSize(preferencesKey));

  useEffect(() => {
    window.localStorage.setItem(preferencesKey, JSON.stringify({ thumbnailSize }));
  }, [thumbnailSize, preferencesKey]);

  const activeFilterCount = countActiveEagleQuickFilters(quickFilters);
  const appliedFilterCount = countActiveEagleQuickFilters(deferredQuickFilters);
  const filterQuery = useMemo(
    () => buildEagleQuickFilterQuery(deferredQuickFilters),
    [deferredQuickFilters],
  );
  const workspaceSection = getWorkspaceSection(libraryView);
  const isAssetView =
    libraryView === 'ACTIVE' || libraryView === 'PRIVATE' || libraryView === 'TRASH';

  useEffect(() => {
    if (!privateVisible && libraryView !== 'PRIVATE') {
      workspaceCache.browse = {
        search,
        quickFilters,
        activeSmartFolderId,
        smartFolderOrder,
        libraryView,
        filtersExpanded,
        selectedAssetIds: selection.selectedAssetIds,
        selectedAssetId: selection.selectedAssetId,
        isInspectorVisible,
        isBatchSelection: selection.isBatchSelection,
        selectionMode: selection.selectionMode,
      };
    }
  }, [
    workspaceCache,
    privateVisible,
    libraryView,
    search,
    quickFilters,
    activeSmartFolderId,
    smartFolderOrder,
    filtersExpanded,
    selection.selectedAssetIds,
    selection.selectedAssetId,
    isInspectorVisible,
    selection.isBatchSelection,
    selection.selectionMode,
  ]);

  return {
    search,
    setSearch,
    libraryView,
    setLibraryView,
    smartFolderOrder,
    setSmartFolderOrder,
    activeSmartFolderId,
    setActiveSmartFolderId,
    filterResetKey,
    setFilterResetKey,
    quickFilters,
    setQuickFilters,
    deferredSearch,
    deferredQuickFilters,
    filterInputsPending,
    filtersExpanded,
    setFiltersExpanded,
    filterPanelId,
    isInspectorVisible,
    setIsInspectorVisible,
    thumbnailSize,
    setThumbnailSize,
    activeFilterCount,
    appliedFilterCount,
    filterQuery,
    workspaceSection,
    isAssetView,
    showsAssetControls: true,
  };
}

export type { EagleWorkspaceSection };
