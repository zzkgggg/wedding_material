import { observePrismaAdapter } from './database-query-probe.mjs';
import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { before, after, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { PrismaClient } from '@prisma/client';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { EagleService } from '../../apps/api/dist/eagle/eagle.service.js';
import { EagleImageSearchService } from '../../apps/api/dist/eagle/eagle-image-search.service.js';

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL,
  s3Endpoint: process.env.S3_ENDPOINT,
  s3Bucket: process.env.S3_BUCKET,
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');
const db = new PrismaClient({
  adapter: observePrismaAdapter((e) => queries.push(e.query)),
  log: [{ emit: 'event', level: 'query' }],
});
const ownerId = randomUUID();
const prefix = `${ownerId}-`;
const assetId = (n) => `${prefix}asset-${String(n).padStart(5, '0')}`;
let queries = [];
const searchSpaces = [];

before(async () => {
  await db.user.create({
    data: { id: ownerId, email: `${ownerId}@example.invalid`, passwordHash: 'synthetic-only' },
  });
  await db.$executeRaw`
    INSERT INTO "EagleAsset" (id,"ownerId","libraryMode","originalName","displayName","normalizedDisplayName","mimeType",format,"byteSize","originalObjectKey","updatedAt",rating,"mediaRevision")
    SELECT ${prefix}||'asset-'||lpad(n::text,5,'0'),${ownerId},'MATERIAL','synthetic.jpg','synthetic','synthetic','image/jpeg','jpeg',42,${prefix}||n,now(),CASE WHEN n>=59800 THEN 5 ELSE 1 END,1 FROM generate_series(0,59999) n`;
  await db.$executeRaw`ANALYZE "EagleAsset"`;
});
after(async () => {
  await db.eagleSmartFolderSemanticMatch.deleteMany({ where: { ownerId } });
  await db.eagleAssetEmbedding.deleteMany({ where: { ownerId } });
  await db.eagleAsset.deleteMany({ where: { ownerId } });
  await db.eagleSmartFolder.deleteMany({ where: { ownerId } });
  await db.user.delete({ where: { id: ownerId } });
  await db.eagleEmbeddingSpace.deleteMany({ where: { id: { in: searchSpaces } } });
  await db.$disconnect();
});
test('date-ordered empty searches finish in one database round trip across sixty thousand assets', async () => {
  const ranker = new EagleImageSearchService(db, {}, 'MATERIAL');
  queries = [];
  const started = performance.now();
  const result = await ranker.rankPage(
    ownerId,
    'no-synthetic-result-8e260cc8',
    { status: 'UNAVAILABLE', spaceId: 'synthetic' },
    undefined,
    40,
    false,
    false,
    undefined,
    'CAPTURED_AT',
  );
  console.log(
    'empty date search',
    JSON.stringify({ ms: performance.now() - started, sql: queries.length }),
  );
  assert.deepEqual(result, []);
  assert.equal(
    queries.length,
    1,
    'no-match searches must not paginate through the entire library over SQL',
  );
});
test('sparse date searches page every match past a thousand while retaining owner, mode, private and trash boundaries', async () => {
  const match = 'sparse-date-search-8e260cc8';
  const changed = Array.from({ length: 1053 }, (_, n) => assetId(n));
  await db.eagleAsset.updateMany({
    where: { id: { in: changed } },
    data: { normalizedDisplayName: match },
  });
  await db.eagleAsset.update({ where: { id: assetId(0) }, data: { isPrivate: true } });
  await db.eagleAsset.update({ where: { id: assetId(1) }, data: { deletedAt: new Date() } });
  const ranker = new EagleImageSearchService(db, {}, 'MATERIAL');
  const context = { status: 'UNAVAILABLE', spaceId: 'synthetic' };
  try {
    for (const sort of ['CAPTURED_AT', 'ADDED_AT'])
      for (const includePrivate of [false, true]) {
        const field = sort === 'CAPTURED_AT' ? 'chronologicalAt' : 'libraryAddedAt';
        const expected = await db.eagleAsset.findMany({
          where: {
            ownerId,
            libraryMode: 'MATERIAL',
            deletedAt: null,
            normalizedDisplayName: match,
            ...(includePrivate ? {} : { isPrivate: false }),
          },
          orderBy: [{ [field]: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        const seen = [];
        let after;
        for (;;) {
          queries = [];
          const page = await ranker.rankPage(
            ownerId,
            match,
            context,
            after,
            40,
            includePrivate,
            false,
            undefined,
            sort,
          );
          assert.equal(queries.length, 1);
          assert.ok(page.every((row) => row.tier === 3 && row.similarity === 1));
          seen.push(...page.map((row) => row.assetId));
          assert.ok(seen.length <= expected.length, 'cursor must advance without duplicates');
          if (page.length < 40) break;
          after = page.at(-1);
        }
        assert.deepEqual(
          seen,
          expected.map((row) => row.id),
        );
        assert.ok(seen.length > 1000);
      }
    assert.deepEqual(
      await ranker.rankPage(
        randomUUID(),
        match,
        context,
        undefined,
        40,
        true,
        false,
        undefined,
        'CAPTURED_AT',
      ),
      [],
    );
    const trash = await ranker.rankPage(
      ownerId,
      match,
      context,
      undefined,
      40,
      true,
      true,
      undefined,
      'CAPTURED_AT',
    );
    assert.deepEqual(
      trash.map((row) => row.assetId),
      [assetId(1)],
    );
  } finally {
    await db.eagleAsset.updateMany({
      where: { id: { in: changed } },
      data: { normalizedDisplayName: 'synthetic', isPrivate: false, deletedAt: null },
    });
  }
});
test('sparse smart-folder filters do not repeatedly hydrate rejected candidate batches', async () => {
  const space =
    (await db.eagleEmbeddingSpace.findFirst({ where: { isCurrent: true } })) ??
    (await db.eagleEmbeddingSpace.create({
      data: {
        id: randomUUID(),
        model: 'Qwen/Qwen3-VL-Embedding-2B',
        revision: 'synthetic',
        dimensions: 1024,
        normalized: true,
        instructionVersion: 'image-retrieval-v1',
        preprocessingVersion: 'preview-webp-v1',
        isCurrent: true,
      },
    }));
  const folder = await db.eagleSmartFolder.create({
    data: {
      ownerId,
      libraryMode: 'MATERIAL',
      name: 'Synthetic',
      normalizedName: 'synthetic',
      queryJson: { version: 2, conditions: [], semantic: { text: 'synthetic', breadth: 'BROAD' } },
    },
  });
  const snapshot = await db.eagleSmartFolderSemanticSnapshot.create({
    data: {
      ownerId,
      libraryMode: 'MATERIAL',
      folderId: folder.id,
      intentKey: 'synthetic',
      text: 'synthetic',
      breadth: 'BROAD',
      threshold: 0.25,
      spaceId: space.id,
    },
  });
  const vector = `[1,${Array(1023).fill(0).join(',')}]`;
  await db.$executeRaw`UPDATE "EagleSmartFolderSemanticSnapshot" SET "queryVector"=${vector}::vector,status='READY',"isActive"=true WHERE id=${snapshot.id}`;
  await db.$executeRaw`
    INSERT INTO "EagleAssetEmbedding" (id,"ownerId","libraryMode","assetId","assetRevision","spaceId",status,"isCurrent","updatedAt")
    SELECT ${prefix}||'embedding-'||lpad(n::text,5,'0'),${ownerId},'MATERIAL',${prefix}||'asset-'||lpad(n::text,5,'0'),1,${space.id},'READY',true,now() FROM generate_series(59000,59999) n`;
  await db.$executeRaw`
    INSERT INTO "EagleSmartFolderSemanticMatch" ("ownerId","libraryMode","snapshotId","embeddingId",similarity)
    SELECT ${ownerId},'MATERIAL',${snapshot.id},${prefix}||'embedding-'||lpad(n::text,5,'0'),1-(n-59000)::float8/10000 FROM generate_series(59000,59999) n`;
  const service = new EagleService(db, undefined, 'MATERIAL');
  await setImmediate();
  queries = [];
  const page = await service.listAssets(ownerId, {
    smartFolderId: folder.id,
    smartFolderOrder: 'RELEVANCE',
    rating: 5,
    limit: 10,
  });
  await setImmediate();
  const rankings = queries.filter((q) => q.includes('max(m.similarity)'));
  assert.deepEqual(
    page.items.map((r) => r.id),
    Array.from({ length: 10 }, (_, i) => assetId(59800 + i)),
  );
  console.log('smart folder', JSON.stringify({ sql: queries.length, rankings: rankings.length }));
  assert.equal(
    rankings.length,
    1,
    'a selective filter must be applied before relevance pagination, not after each 250-row batch',
  );
  const all = [...page.items.map((r) => r.id)];
  let cursor = page.nextCursor;
  while (cursor) {
    const next = await service.listAssets(ownerId, {
      smartFolderId: folder.id,
      smartFolderOrder: 'RELEVANCE',
      rating: 5,
      limit: 40,
      cursor,
    });
    all.push(...next.items.map((r) => r.id));
    cursor = next.nextCursor;
  }
  assert.deepEqual(
    all,
    Array.from({ length: 200 }, (_, i) => assetId(59800 + i)),
  );
  await assert.rejects(
    service.listAssets(randomUUID(), {
      smartFolderId: folder.id,
      smartFolderOrder: 'RELEVANCE',
      limit: 10,
    }),
    /不存在/,
  );
});

async function prepareRelevanceFixture() {
  let space = await db.eagleEmbeddingSpace.findFirst({ where: { isCurrent: true } });
  if (!space) {
    space = await db.eagleEmbeddingSpace.create({
      data: {
        id: randomUUID(),
        model: 'Qwen/Qwen3-VL-Embedding-2B',
        revision: randomUUID(),
        dimensions: 1024,
        normalized: true,
        instructionVersion: 'synthetic',
        preprocessingVersion: 'synthetic',
        isCurrent: true,
      },
    });
    searchSpaces.push(space.id);
  }
  const vector = `[1,${Array(1023).fill(0).join(',')}]`;
  await db.$executeRaw`INSERT INTO "EagleAssetEmbedding" (id,"ownerId","libraryMode","assetId","assetRevision","spaceId",status,"isCurrent",embedding,"l2Norm","updatedAt")
    SELECT ${space.id}||'-'||id,${ownerId},'MATERIAL',id,"mediaRevision",${space.id},'READY',true,${vector}::vector,1,now() FROM "EagleAsset" WHERE "ownerId"=${ownerId} AND rating=5
    ON CONFLICT ("assetId","assetRevision","spaceId") DO UPDATE SET embedding=EXCLUDED.embedding,"l2Norm"=1`;
  const ranker = new EagleImageSearchService(db, {}, 'MATERIAL');
  const context = { status: 'READY', spaceId: space.id, vector };
  return { ranker, context };
}
function observeHydration(hydrated, beforeRead = async () => {}) {
  return new Proxy(db, {
    get(target, key) {
      if (key === 'eagleAsset')
        return new Proxy(target.eagleAsset, {
          get(model, method) {
            if (method === 'findMany')
              return async (args) => {
                await beforeRead(args);
                const rows = await model.findMany(args);
                hydrated.push(rows.length);
                return rows;
              };
            return Reflect.get(model, method);
          },
        });
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
test('interactive relevance search hydrates only the requested page plus its continuation sentinel', async () => {
  const { ranker, context } = await prepareRelevanceFixture();
  const hydrated = [];
  const traced = observeHydration(hydrated);
  const service = new EagleService(
    traced,
    { prepare: async () => context, rankPage: ranker.rankPage.bind(ranker) },
    'MATERIAL',
  );
  const first = await service.listAssets(ownerId, {
    search: 'unmatched-text',
    rating: 5,
    limit: 40,
  });
  assert.equal(first.items.length, 40);
  assert.ok(first.nextCursor);
  console.log('relevance page hydration', JSON.stringify({ requested: 40, hydrated }));
  assert.deepEqual(
    hydrated,
    [41],
    'filtered ranking must not hydrate 250 full cards for a 40-card page',
  );
});

test('relevance search fills concurrent candidate losses and keeps every remaining page complete', async () => {
  const { ranker, context } = await prepareRelevanceFixture();
  const expected = await db.eagleAsset.findMany({
    where: { ownerId, libraryMode: 'MATERIAL', rating: 5, deletedAt: null, isPrivate: false },
    orderBy: [{ libraryAddedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  const removed = expected[0].id,
    hydrated = [];
  let changed = false;
  const traced = observeHydration(hydrated, async () => {
    if (!changed) {
      changed = true;
      await db.eagleAsset.update({ where: { id: removed }, data: { rating: 1 } });
    }
  });
  const service = new EagleService(
    traced,
    { prepare: async () => context, rankPage: ranker.rankPage.bind(ranker) },
    'MATERIAL',
  );
  try {
    const first = await service.listAssets(ownerId, {
      search: 'unmatched-text',
      rating: 5,
      limit: 40,
    });
    assert.equal(first.items.length, 40);
    assert.deepEqual(
      hydrated,
      [40, 1],
      'a stale candidate should refill only the missing sentinel',
    );
    const seen = first.items.map((row) => row.id);
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await service.listAssets(ownerId, {
        search: 'unmatched-text',
        rating: 5,
        limit: 40,
        cursor,
      });
      seen.push(...page.items.map((row) => row.id));
      assert.ok(seen.length < expected.length);
      cursor = page.nextCursor;
    }
    assert.deepEqual(
      seen,
      expected.slice(1).map((row) => row.id),
    );
    assert.ok(hydrated.every((count) => count <= 41));
  } finally {
    await db.eagleAsset.update({ where: { id: removed }, data: { rating: 5 } });
  }
});
