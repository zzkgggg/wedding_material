import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleAssetWhere } from './library-values';

test('visible asset variants keep owner, mode and privacy explicit', () => {
  assert.deepEqual(visibleAssetWhere('owner', 'MATERIAL', false), {
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    isPrivate: false,
    deletedAt: null,
  });
  assert.deepEqual(visibleAssetWhere('owner', 'MATERIAL', true, 'media'), {
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    purgeAfter: null,
  });
  assert.deepEqual(visibleAssetWhere('owner', 'MATERIAL', false, 'trash'), {
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    isPrivate: false,
    deletedAt: { not: null },
    purgeAfter: null,
  });
});

test('frozen task scope keeps transferred members visible', () => {
  assert.deepEqual(visibleAssetWhere('owner', 'MATERIAL', false, 'frozen-task'), {
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    isPrivate: false,
    OR: [{ purgeAfter: null }, { transferredAt: { not: null } }],
  });
});
