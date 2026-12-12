import assert from 'node:assert/strict';
import test from 'node:test';
import { compileSearchPredicate } from './eagle-search-predicate';
import { buildEagleFilterWhere } from './eagle-filter-query';

test('search compiles the canonical asset filters into a bound, owner-scoped SQL predicate', () => {
  const hostile = "相机' OR true --";
  const query = compileSearchPredicate({
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    AND: [
      { annotation: { is: { description: { contains: hostile, mode: 'insensitive' } } } },
      { manualTagLinks: { none: { tagId: { in: ['tag'] } } } },
      { NOT: { annotation: { is: null } } },
    ],
  });
  assert.match(query.sql, /EXISTS/);
  assert.match(query.sql, /"EagleAssetAnnotation"/);
  assert.match(query.sql, /"EagleAssetManualTag"/);
  assert.match(query.sql, /::"LibraryMode"/);
  assert.ok(!query.sql.includes(hostile));
  assert.ok(query.values.includes(`%${hostile}%`));
});

test('the shared rule engine remains the only definition of search filter behavior', () => {
  const where = buildEagleFilterWhere(
    {
      version: 2,
      conditions: [
        {
          id: 'c',
          match: 'ANY',
          result: 'NOT_MATCH',
          rules: [
            { id: 'b', field: 'RATING', operator: 'EQUALS', value: '0' },
            { id: 'c', field: 'COLOR', operator: 'EQUALS', value: '#aabbcc' },
          ],
        },
      ],
    },
    'MATERIAL',
  );
  const query = compileSearchPredicate(where);
  assert.match(query.sql, /NOT/);
  assert.match(query.sql, /"EagleAssetColorSwatch"/);
  assert.match(query.sql, /"EagleColorAnalysisStatus"/);
});

test('unsupported fields and operators fail closed instead of falling back to an unbounded ID list', () => {
  assert.throws(
    () => compileSearchPredicate({ unreviewedField: 1 } as never),
    /Unsupported search/,
  );
  assert.throws(
    () => compileSearchPredicate({ rating: { unreviewedOperator: 1 } } as never),
    /Unsupported search/,
  );
});

test('color predicates are exact scoped SQL expressions rather than Lab component boxes', () => {
  const sql = compileSearchPredicate({
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    colorMatch: '#ffffff',
  } as never);
  assert.match(sql.sql, /"mediaRevision"/);
  assert.match(sql.sql, /"EagleAssetColorSwatch"/);
  assert.match(sql.sql, /IS NOT NULL/);
  assert.ok(sql.values.includes('#ffffff'));
  assert.ok(sql.values.includes('owner'));
});

test('a query that has already joined the asset row compiles the same predicate under its alias', () => {
  const where = {
    ownerId: 'owner',
    libraryMode: 'MATERIAL' as const,
    rating: { gte: 3 },
    manualTagLinks: { some: { tagId: 'tag' } },
  };
  const standalone = compileSearchPredicate(where);
  const joined = compileSearchPredicate(where, undefined, 'a');
  assert.equal(joined.sql, standalone.sql.replaceAll('asset."', 'a."'));
  assert.deepEqual(joined.values, standalone.values);
  assert.match(joined.sql, /a\."ownerId"=\?/);
  assert.match(joined.sql, /search_scope_1\."assetId"=a\."id"/);
  assert.doesNotMatch(joined.sql, /"asset"\./);
});
