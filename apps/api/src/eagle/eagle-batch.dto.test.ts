import assert from 'node:assert/strict';
import test from 'node:test';
import { validate } from 'class-validator';
import { BatchChangeEagleManualTagsDto } from './eagle.dto';

function createAssetIds(count: number) {
  return Array.from(
    { length: count },
    (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  );
}

function createBatchDto(assetCount: number) {
  return Object.assign(new BatchChangeEagleManualTagsDto(), {
    assetIds: createAssetIds(assetCount),
    addTagIds: [],
    removeTagIds: [],
    clearAll: true,
  });
}

test('batch manual tag changes accept up to 1000 assets', async () => {
  const errors = await validate(createBatchDto(1000));

  assert.equal(
    errors.some(({ property }) => property === 'assetIds'),
    false,
  );
});

test('batch manual tags accept the whole selection beyond the old 1000-item product cap', async () => {
  const errors = await validate(createBatchDto(1001));

  assert.equal(
    errors.some(({ property }) => property === 'assetIds'),
    false,
  );
});

test('date sorting accepts only declared values and cannot smuggle an owner', async () => {
  const { ListEagleAssetsDto } = await import('./eagle.dto');
  for (const sort of ['CAPTURED_AT', 'ADDED_AT', undefined]) {
    assert.deepEqual(await validate(Object.assign(new ListEagleAssetsDto(), { sort })), []);
  }
  for (const sort of ['chronologicalAt DESC', 'createdAt', '', ['ADDED_AT'], 1]) {
    const errors = await validate(Object.assign(new ListEagleAssetsDto(), { sort }));
    assert.ok(errors.some(({ property }) => property === 'sort'));
  }
  const errors = await validate(
    Object.assign(new ListEagleAssetsDto(), { sort: 'ADDED_AT', ownerId: 'victim' }),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  assert.ok(errors.some(({ property }) => property === 'ownerId'));
});
