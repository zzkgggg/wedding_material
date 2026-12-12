import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syncAssetPrivacy, inheritedPrivacyTag, preserveReplacementPrivacy } from './index';

test('empty asset scope never updates other assets', async () => {
  const scopes: unknown[] = [];
  const tx = {
    $queryRaw: async () => [],
    $executeRaw: async () => {
      throw new Error('unexpected write');
    },
    eagleAsset: {
      updateMany: async (input: { where: { id?: { in: string[] } } }) => {
        scopes.push(input.where.id?.in);
        return { count: 0 };
      },
    },
  };
  assert.equal(await syncAssetPrivacy(tx as never, 'owner', [], 'MATERIAL'), 0);
  assert.deepEqual(scopes, [[], []]);
});
test('inherited privacy never turns an existing public tag private', async () => {
  const created: string[] = [];
  const tx = {
    eagleManualTag: {
      upsert: async (input: {
        update: unknown;
        create: { name: string; ownerId: string; libraryMode: string };
      }) => {
        assert.deepEqual(input.update, {});
        assert.equal(input.create.ownerId, 'owner');
        assert.equal(input.create.libraryMode, 'MATERIAL');
        created.push(input.create.name);
        return { id: 'private', marksAssetsPrivate: created.length === 2 };
      },
    },
  };
  assert.equal(await inheritedPrivacyTag(tx as never, 'owner', 'MATERIAL'), 'private');
  assert.deepEqual(created, ['继承私密', '继承私密 2']);
});
test('inherited privacy fails closed if all labels collide with public labels', async () => {
  const tx = { eagleManualTag: { upsert: async () => ({ marksAssetsPrivate: false }) } };
  await assert.rejects(inheritedPrivacyTag(tx as never, 'owner', 'MATERIAL'), /无法创建/);
});

test('material scope preserves manual tag semantics and counts changed assets', async () => {
  let writes = 0;
  const tx = {
    $queryRaw: async () => [],
    eagleAsset: {
      updateMany: async (input: {
        where: { ownerId: string; libraryMode: string; id?: { in: string[] } };
      }) => {
        assert.equal(input.where.ownerId, 'owner');
        assert.equal(input.where.libraryMode, 'MATERIAL');
        assert.deepEqual(input.where.id?.in, ['one']);
        writes++;
        return { count: 1 };
      },
    },
  };
  assert.equal(await syncAssetPrivacy(tx as never, 'owner', ['one']), 2);
  assert.equal(writes, 2);
});

test('public replacements do not acquire inherited privacy labels', async () => {
  assert.deepEqual(
    await preserveReplacementPrivacy({} as never, 'owner', 'MATERIAL', {
      id: 'asset',
      isPrivate: false,
      livePhotoIdentifier: null,
      livePhotoRole: null,
      manualTagLinks: [],
    }),
    [],
  );
});
for (const hasPrivateTag of [false, true]) {
  test(`unpaired replacement preserves scoped privacy without changing existing rules (labelled: ${hasPrivateTag})`, async () => {
    let created: unknown[] = [];
    const tx = {
      eagleManualTag: { upsert: async () => ({ id: 'inherited', marksAssetsPrivate: true }) },
      eagleAssetManualTag: {
        createMany: async ({ data }: { data: unknown[] }) => {
          created = data;
        },
      },
    };
    const retained = await preserveReplacementPrivacy(tx as never, 'owner', 'MATERIAL', {
      id: 'asset',
      isPrivate: true,
      livePhotoIdentifier: null,
      livePhotoRole: null,
      manualTagLinks: hasPrivateTag ? [{ tag: { marksAssetsPrivate: true } }] : [],
    });
    assert.deepEqual(retained, ['asset']);
    assert.deepEqual(
      created,
      hasPrivateTag
        ? []
        : [{ ownerId: 'owner', libraryMode: 'MATERIAL', assetId: 'asset', tagId: 'inherited' }],
    );
  });
}
