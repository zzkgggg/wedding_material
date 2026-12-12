import { serializeAssetList, serializeAsset, assetListInclude } from './eagle-asset-projection';
import assert from 'node:assert/strict';
import test from 'node:test';

test('asset projections share one safe read model without importing the application service', () => {
  const row = {
    id: 'asset',
    libraryMode: 'MATERIAL',
    originalName: 'material.jpg',
    displayName: 'material',
    mediaRevision: 2,
    rowVersion: 3,
    byteSize: 42n,
    isPrivate: true,
    ownerId: 'secret-owner',
    originalObjectKey: 'private-storage-key',
    manualTagLinks: [{ tag: { id: 'tag', name: 'private', marksAssetsPrivate: true } }],
    renditions: [{ id: 'thumb', kind: 'THUMBNAIL', byteSize: 12n }],
    annotation: null,
    colorAnalyses: [],
  };
  const list = serializeAssetList(row as never);
  assert.equal('ownerId' in list, false);
  assert.equal('originalObjectKey' in list, false);
  assert.equal(list.byteSize, 42);
  assert.equal('photoLocation' in list, false);
  assert.equal(list.originalUrl, '/api/eagle/assets/asset/original');
  assert.deepEqual(list.renditions, [
    {
      id: 'thumb',
      kind: 'THUMBNAIL',
      byteSize: 12,
      url: '/api/eagle/assets/asset/renditions/thumb',
    },
  ]);
  const details = serializeAsset(row as never);
  assert.deepEqual(details.privacyReasons, [{ kind: 'TAG', id: 'tag', name: 'private' }]);
  assert.equal('photoFaces' in details, false);
  assert.equal('ownerId' in details, false);
  assert.equal('photoMetadata' in assetListInclude, false);
  assert.equal('photoLocation' in serializeAssetList({ ...row } as never), false);
  assert.deepEqual(serializeAsset({ ...row, isPrivate: false } as never).privacyReasons, []);
});
