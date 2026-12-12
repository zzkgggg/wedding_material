// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyEagleQuickFilterState } from './eagle-quick-filter-state';
import { useEagleBrowseSession } from './useEagleBrowseSession';

const selection = {
  selectedAssetIds: [],
  selectedAssetId: null,
  isBatchSelection: false,
  selectionMode: false,
};

function makeCache(browse: Record<string, unknown> | null = null) {
  return { browse } as never;
}

afterEach(() => {
  window.localStorage.clear();
  vi.useRealTimers();
});

it('restores the saved browse session for a public workspace', () => {
  const workspaceCache = makeCache({
    search: 'cat',
    quickFilters: createEmptyEagleQuickFilterState(),
    activeSmartFolderId: null,
    smartFolderOrder: 'DATE',
    libraryView: 'ACTIVE',
    filtersExpanded: true,
    selectedAssetIds: [],
    selectedAssetId: null,
    isInspectorVisible: true,
    isBatchSelection: false,
    selectionMode: false,
  });
  const { result } = renderHook(() =>
    useEagleBrowseSession({
      ownerId: 'owner',
      libraryMode: 'MATERIAL',
      privateVisible: false,
      compact: false,
      privacyRulesRevision: 0,
      workspaceCache,
      selection,
    }),
  );

  expect(result.current.search).toBe('cat');
  expect(result.current.filtersExpanded).toBe(true);
  expect(result.current.isInspectorVisible).toBe(true);
  expect(result.current.thumbnailSize).toBe(210);
});

it('ignores saved browse state when the private scope is active', () => {
  const workspaceCache = makeCache({
    search: 'secret',
    quickFilters: createEmptyEagleQuickFilterState(),
    activeSmartFolderId: null,
    smartFolderOrder: 'RELEVANCE',
    libraryView: 'PRIVATE',
    filtersExpanded: true,
    selectedAssetIds: [],
    selectedAssetId: null,
    isInspectorVisible: true,
    isBatchSelection: false,
    selectionMode: false,
  });
  const { result } = renderHook(() =>
    useEagleBrowseSession({
      ownerId: 'owner',
      libraryMode: 'MATERIAL',
      privateVisible: true,
      compact: false,
      privacyRulesRevision: 0,
      workspaceCache,
      selection,
    }),
  );

  expect(result.current.search).toBe('');
  expect(result.current.libraryView).toBe('ACTIVE');
  expect(result.current.smartFolderOrder).toBe('DATE');
  expect(result.current.filtersExpanded).toBe(false);
  expect(result.current.isInspectorVisible).toBe(false);
});

it('reads and persists the thumbnail size per owner and mode', () => {
  const key = `seker-eagle.preferences.v1:${JSON.stringify(['owner', 'MATERIAL'])}`;
  window.localStorage.setItem(key, JSON.stringify({ thumbnailSize: 260 }));
  const { result } = renderHook(() =>
    useEagleBrowseSession({
      ownerId: 'owner',
      libraryMode: 'MATERIAL',
      privateVisible: false,
      compact: false,
      privacyRulesRevision: 0,
      workspaceCache: makeCache(),
      selection,
    }),
  );

  expect(result.current.thumbnailSize).toBe(260);
  act(() => result.current.setThumbnailSize(280));
  expect(JSON.parse(window.localStorage.getItem(key) ?? '{}')).toEqual({
    thumbnailSize: 280,
  });
});

it('keeps the saved library view across a session restore', () => {
  const workspaceCache = makeCache({
    search: '',
    quickFilters: createEmptyEagleQuickFilterState(),
    activeSmartFolderId: 'folder-1',
    smartFolderOrder: 'RELEVANCE',
    libraryView: 'ACTIVE',
    filtersExpanded: false,
    selectedAssetIds: [],
    selectedAssetId: null,
    isInspectorVisible: false,
    isBatchSelection: false,
    selectionMode: false,
  });
  const { result } = renderHook(() =>
    useEagleBrowseSession({
      ownerId: 'owner',
      libraryMode: 'MATERIAL',
      privateVisible: false,
      compact: false,
      privacyRulesRevision: 0,
      workspaceCache,
      selection,
    }),
  );

  expect(result.current.libraryView).toBe('ACTIVE');
  expect(result.current.activeSmartFolderId).toBe('folder-1');
  expect(result.current.smartFolderOrder).toBe('RELEVANCE');
});
