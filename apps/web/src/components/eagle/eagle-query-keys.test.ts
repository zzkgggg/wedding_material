import { describe, expect, it } from 'vitest';
import {
  createEagleQueryKeys,
  eagleAssetListFilters,
  eagleQuerySection,
  isEagleAssetListKey,
  isEagleAssetListShape,
  isEagleOperationKey,
  isEagleQuery,
} from './eagle-query-keys';

describe('createEagleQueryKeys', () => {
  it('isolates every Eagle cache namespace by owner', () => {
    const ownerA = createEagleQueryKeys('owner-a');
    const ownerB = createEagleQueryKeys('owner-b');

    expect(ownerA.assets).toEqual(['eagle', 'owner-a', 'MATERIAL', 'assets']);
    expect(ownerA.assetDetailPrefix('asset-1')).toEqual([
      'eagle',
      'owner-a',
      'MATERIAL',
      'asset-detail',
      'asset-1',
    ]);
    expect(ownerA.assetList('ACTIVE', { rating: 5 })).not.toEqual(
      ownerB.assetList('ACTIVE', { rating: 5 }),
    );
  });
});

it('shares count and operation namespaces without conflating list pages or privacy scopes', () => {
  const keys = createEagleQueryKeys('owner');
  expect(keys.libraryCounts).toEqual(['eagle', 'owner', 'MATERIAL', 'assets', 'library-count']);
  expect(keys.libraryCount(false, 2)).toEqual([...keys.libraryCounts, false, 2]);
  expect(keys.libraryCount(false, 2)).not.toEqual(keys.libraryCount(true, 2));
  expect(keys.libraryCount(false, 2)).not.toEqual(keys.libraryCount(false, 3));
  expect(keys.operationList(false)).toEqual([...keys.operations, false]);
  expect(keys.operationList(false)).not.toEqual(keys.operationList(true));
});

it('centralizes the asset list shape and filters beside the constructors', () => {
  const keys = createEagleQueryKeys('owner');
  const list = keys.assetList('ACTIVE', { smartFolderId: 'folder' });
  expect(eagleQuerySection(list)).toBe('assets');
  expect(isEagleAssetListShape(list)).toBe(true);
  expect(eagleAssetListFilters(list)).toEqual({ smartFolderId: 'folder' });
  for (const key of [
    keys.libraryCount(false, 0),
    ['eagle', 'owner', 'MATERIAL', 'assets', 'ACTIVE', null],
    ['eagle', 'owner', 'MATERIAL', 'assets', 'ACTIVE', []],
  ]) {
    expect(isEagleAssetListShape(key)).toBe(false);
    expect(eagleAssetListFilters(key)).toBeNull();
  }
});

it('recognizes only scoped asset pages, excluding counts, receipts and transient fetches', () => {
  const keys = createEagleQueryKeys('owner');
  for (const view of ['ACTIVE', 'PRIVATE', 'TRASH'])
    expect(isEagleAssetListKey(keys.assetList(view, {}), 'owner', 'MATERIAL')).toBe(true);
  for (const key of [
    keys.libraryCount(false, 0),
    keys.operationList(false),
    [...keys.assetList('ACTIVE', {}), 'operation-first-page'],
    ['eagle', 'owner', 'MATERIAL', 'assets', 'ACTIVE', null],
    ['eagle', 'owner', 'MATERIAL', 'assets', 'ACTIVE', []],
  ])
    expect(isEagleAssetListKey(key, 'owner', 'MATERIAL')).toBe(false);
  expect(isEagleAssetListKey(keys.assetList('ACTIVE', {}), 'other', 'MATERIAL')).toBe(false);
  expect(isEagleOperationKey(keys.operationList(true), 'owner', 'MATERIAL')).toBe(true);
  expect(isEagleOperationKey(keys.assets, 'owner', 'MATERIAL')).toBe(false);
  expect(isEagleQuery(keys.assets, 'owner', 'MATERIAL')).toBe(true);
});

it('owns the agent namespaces with stable shapes and isolated privacy scopes', () => {
  const keys = createEagleQueryKeys('owner');
  expect(keys.agentKinds).toEqual([...keys.root, 'agent', 'kinds']);
  expect(keys.agent(true)).toEqual([...keys.root, 'agent', true]);
  expect(keys.agentRequest(true, 'request')).toEqual([...keys.agent(true), 'request', 'request']);
  expect(keys.agentRequestHistory(false, 'request')).toEqual([
    ...keys.agent(false),
    'history',
    'request',
  ]);
  expect(keys.agent(false)).not.toEqual(keys.agent(true));
  expect(keys.pyramid('asset')).toEqual([...keys.root, 'pyramid', 'asset']);
});

it('selects a list view through the key protocol without leaking its tuple positions', () => {
  const keys = createEagleQueryKeys('owner');
  expect(isEagleAssetListKey(keys.assetList('TRASH', {}), 'owner', 'MATERIAL', 'TRASH')).toBe(true);
  for (const view of ['ACTIVE', 'PRIVATE'])
    expect(isEagleAssetListKey(keys.assetList(view, {}), 'owner', 'MATERIAL', 'TRASH')).toBe(false);
  expect(isEagleAssetListKey(keys.assetList('TRASH', {}), 'other', 'MATERIAL', 'TRASH')).toBe(
    false,
  );
});
