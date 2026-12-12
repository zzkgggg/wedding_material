import assert from 'node:assert/strict';
import test from 'node:test';
import type { Prisma } from '@prisma/client';
import { rankSmartFolderMatches } from './eagle-smart-folder-ranking';
import type { AssetSearchWhere } from './eagle-search-predicate';

const scope = { ownerId: 'owner', libraryMode: 'MATERIAL' as const };

async function statement(where: AssetSearchWhere | undefined) {
  let query: Prisma.Sql | undefined;
  await rankSmartFolderMatches(
    {
      $queryRaw: (sql: Prisma.Sql) => ((query = sql), Promise.resolve([])),
    } as never,
    scope,
    ['folder'],
    undefined,
    4,
    true,
    false,
    undefined,
    where,
  );
  assert.ok(query);
  return query;
}

test('an ordinary folder filter is checked on the joined asset row and never rescans the library', async () => {
  const query = await statement({ ...scope, rating: { gte: 3 } });
  assert.match(query.sql, /a\."ownerId"=\?/);
  assert.match(query.sql, /a\."rating" >= \?/);
  assert.equal(query.sql.split('"EagleAsset"').length, 2, 'the asset table is read exactly once');
});

test('a folder filter with relations stays correlated to the joined asset row', async () => {
  const query = await statement({ ...scope, manualTagLinks: { some: { tagId: 'tag' } } });
  assert.match(query.sql, /search_scope_1\."assetId"=a\."id"/);
  assert.deepEqual(query.values, ['owner', 'MATERIAL', ['folder'], 'owner', 'MATERIAL', 'tag', 4]);
});

test('a color filter keeps its own scored candidate list', async () => {
  const query = await statement({ ...scope, colorMatch: '#ffffff' });
  assert.match(query.sql, /AND a\.id IN \(WITH color_assets AS MATERIALIZED/);
  assert.match(query.sql, /color_match_0/);
});

test('no folder filter adds no predicate', async () => {
  const query = await statement(undefined);
  assert.doesNotMatch(query.sql, /"EagleAsset" asset/);
  assert.equal(query.sql.includes('AND \n      GROUP BY'), false);
});
