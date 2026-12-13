import { expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { createEagleQueryKeys } from './eagle-query-keys';
import { refreshAfterNewAsset, refreshEagleAssetRelations } from './eagle-write-refresh';
import { makeEagleAsset } from '../../test/eagle-fixtures';
it('relationship writes refresh tag-sensitive membership and counts', async () => {
  const client = new QueryClient();
  const keys = createEagleQueryKeys('owner', 'MATERIAL');
  const affected = [
    keys.assetList('ACTIVE', { manualTagIds: ['t'] }),
    keys.assetList('ACTIVE', { search: 'sunset' }),
    keys.assetDetail('a', 'ACTIVE'),
    keys.manualTags,
    keys.manualTagGroups,
    keys.smartFolders,
    [...keys.root, 'vector-summary'],
  ];
  const unaffected = [keys.assetList('ACTIVE', {})];
  [...affected, ...unaffected].forEach((key) => client.setQueryData(key, makeEagleAsset()));
  const otherOwner = createEagleQueryKeys('other', 'MATERIAL').assetList('ACTIVE', {
    manualTagIds: ['t'],
  });
  [otherOwner].forEach((key) => client.setQueryData(key, makeEagleAsset()));
  await refreshEagleAssetRelations(client, keys, ['a']);
  affected.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  unaffected.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(false));
  [otherOwner].forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(false));
  client.clear();
});
it('marks inactive cached lists stale when a new asset is published', async () => {
  const client = new QueryClient();
  const keys = createEagleQueryKeys('owner', 'MATERIAL');
  const inactive = keys.assetList('ACTIVE', { search: 'sunset' });
  client.setQueryData(inactive, makeEagleAsset());
  await refreshAfterNewAsset(client, keys);
  expect(client.getQueryState(inactive)?.isInvalidated).toBe(true);
  client.clear();
});
