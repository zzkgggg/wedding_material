import 'reflect-metadata';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { log } from 'node:console';
import { PrismaClient, Prisma } from '@prisma/client';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { requireApi } from './api-dependencies.mjs';
import { LibraryReadStore, createLibraryReadPool } from '../../apps/api/dist/eagle/reader-store.js';
import { createLibraryReaderServer } from '../../apps/api/dist/eagle/reader-server.js';
import {
  DEFAULT_LIBRARY_READ_ACTIONS,
  libraryReadObserver,
} from '../../apps/api/dist/eagle/reader-observability.js';
import {
  readResidentSmartFolderPage,
  withResidentSemanticGraph,
} from '../../apps/api/dist/eagle/reader-semantic-store.js';
import { COLOR_PALETTE_VERSION, hexColorLab } from '../../packages/library-core/dist/index.js';

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL,
  s3Endpoint: process.env.S3_ENDPOINT,
  s3Bucket: process.env.S3_BUCKET,
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');
const rowCount = Number(process.env.READER_BENCHMARK_ROWS ?? 60000);
assert.ok(Number.isSafeInteger(rowCount) && rowCount > 0);
const allActions = 'page,count,smartFolderPage,colorPage';

test('indexed material pages and real authenticated HTTP A/B retain identical results and report complete API latency', async () => {
  const db = new PrismaClient({ adapter: createPrismaAdapter() });
  const ownerId = randomUUID(),
    other = randomUUID();
  let app, server, pool, spaceId;
  const workspace = { id: 'shared-library-owner' };
  let rebound = false;
  const saved = { ...process.env };
  try {
    // The photo-era partial order indexes were dropped on purpose with the photo
    // library. The material default gallery pages by import time through its own
    // partial active-order index; that one index serves public and private-visible reads.
    const indices =
      await db.$queryRaw`SELECT indexname FROM pg_indexes WHERE tablename='EagleAsset' AND indexname='EagleAsset_active_library_order_idx'`;
    assert.equal(indices.length, 1, 'the material active import-order index is required');
    await db.user.createMany({
      data: [
        {
          id: ownerId,
          email: `${ownerId}@example.invalid`,
          passwordHash: 'synthetic-only',
          role: 'ADMIN',
        },
        {
          id: other,
          email: `${other}@example.invalid`,
          passwordHash: 'synthetic-only',
          role: 'USER',
        },
      ],
    });
    const mode = 'MATERIAL';
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "EagleAsset" (id,"ownerId","libraryMode","originalName","displayName","normalizedDisplayName","mimeType",format,"byteSize",width,height,rating,"isPrivate","originalObjectKey","chronologicalAt","libraryAddedAt","updatedAt")
      SELECT ${ownerId}||'-'||${mode}||'-'||n,${ownerId},${mode}::"LibraryMode",'IMG_'||n,'IMG_'||n,'img_'||n,'image/jpeg','jpg',20000000,6000,4000,
        CASE WHEN n%100=0 THEN 4 ELSE NULL END,n%5=0,'synthetic/'||${mode}||'/'||n,
        timestamp '2020-01-01'+n*interval '1 hour',timestamp '2026-01-01'+n*interval '1 second',now()
      FROM generate_series(1,${rowCount}::int) n`);
    const [labL, labA, labB] = hexColorLab('#ffffff');
    await db.$executeRaw(Prisma.sql`INSERT INTO "EagleAssetColorAnalysis" (id,"ownerId","libraryMode","assetId","assetRevision","processorVersion",status,"isCurrent","updatedAt")
      SELECT 'color-'||id,"ownerId","libraryMode",id,0,${COLOR_PALETTE_VERSION},'COMPLETED',true,now() FROM "EagleAsset" WHERE "ownerId"=${ownerId} AND "libraryMode"='MATERIAL'`);
    await db.$executeRaw(Prisma.sql`INSERT INTO "EagleAssetColorSwatch" ("ownerId","libraryMode","analysisId",rank,hex,weight,"labL","labA","labB")
      SELECT "ownerId","libraryMode",id,0,'#ffffff',1,${labL},${labA},${labB} FROM "EagleAssetColorAnalysis" WHERE "ownerId"=${ownerId}`);
    spaceId = randomUUID();
    const folderId = randomUUID(),
      snapshotId = randomUUID();
    await db.eagleEmbeddingSpace.create({
      data: {
        id: spaceId,
        model: 'synthetic',
        revision: spaceId,
        dimensions: 1024,
        instructionVersion: 'synthetic',
        preprocessingVersion: 'synthetic',
        normalized: true,
      },
    });
    const semantic = { text: 'synthetic', breadth: 'BALANCED' };
    await db.eagleSmartFolder.create({
      data: {
        id: folderId,
        ownerId,
        libraryMode: 'MATERIAL',
        name: 'Synthetic',
        normalizedName: 'synthetic',
        queryJson: { version: 2, conditions: [], semantic },
      },
    });
    await db.$executeRaw(Prisma.sql`INSERT INTO "EagleAssetEmbedding" (id,"ownerId","libraryMode","assetId","assetRevision","spaceId",status,"isCurrent","updatedAt")
      SELECT 'embedding-'||id,"ownerId","libraryMode",id,0,${spaceId},'READY',true,now() FROM "EagleAsset" WHERE "ownerId"=${ownerId} AND "libraryMode"='MATERIAL' LIMIT 6000`);
    await db.eagleSmartFolderSemanticSnapshot.create({
      data: {
        id: snapshotId,
        ownerId,
        libraryMode: 'MATERIAL',
        folderId,
        intentKey: createHash('sha256')
          .update(JSON.stringify([semantic.text, semantic.breadth, spaceId]))
          .digest('hex'),
        ...semantic,
        threshold: 0,
        spaceId,
        isActive: false,
        status: 'READY',
      },
    });
    await db.$executeRaw(
      Prisma.sql`UPDATE "EagleSmartFolderSemanticSnapshot" SET "isActive"=true,"queryVector"=${JSON.stringify([1, ...Array(1023).fill(0)])}::vector WHERE id=${snapshotId}`,
    );
    await db.$executeRaw(Prisma.sql`INSERT INTO "EagleSmartFolderSemanticMatch" ("ownerId","libraryMode","snapshotId","embeddingId",similarity)
      SELECT "ownerId","libraryMode",${snapshotId},id,0.9 FROM "EagleAssetEmbedding" WHERE "ownerId"=${ownerId} AND "spaceId"=${spaceId}`);
    // Tell the planner about every table the fixture has just filled. Autovacuum reaches each
    // one about a minute later at an unpredictable moment, and until then it may nest one full
    // scan of the owner's swatches inside every colour analysis: sixty thousand assets then never
    // produce a page. This test measures a planner that knows the library.
    await db.$executeRawUnsafe(
      'ANALYZE "EagleAsset", "EagleAssetColorAnalysis", "EagleAssetColorSwatch", "EagleAssetEmbedding", "EagleSmartFolderSemanticMatch"',
    );
    // The material default page orders by import time (ADDED_AT), not the
    // retired photo capture-time sort.
    for (const privateVisible of [false, true]) {
      const result = await db.$queryRaw(
        Prisma.sql`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT id FROM "EagleAsset" WHERE "ownerId"=${ownerId} AND "libraryMode"='MATERIAL' AND "deletedAt" IS NULL ${privateVisible ? Prisma.empty : Prisma.sql`AND NOT "isPrivate"`} ORDER BY "libraryAddedAt" DESC,id DESC LIMIT 41`,
      );
      const explain = result[0]['QUERY PLAN'][0];
      const scans = [];
      function visit(node) {
        assert.ok(
          !['Sort', 'Incremental Sort'].includes(node['Node Type']),
          'default asset page must not scan then sort',
        );
        if (node['Index Name'])
          scans.push({
            index: node['Index Name'],
            rows: node['Actual Rows'],
            loops: node['Actual Loops'],
          });
        node.Plans?.forEach(visit);
      }
      visit(explain.Plan);
      assert.ok(
        scans.some(
          (scan) =>
            scan.index === 'EagleAsset_active_library_order_idx' && scan.rows * scan.loops <= 410,
        ),
        `default material page must read the active import-order index: ${JSON.stringify(scans)}`,
      );
      log(
        JSON.stringify({
          fixture: 'import order index',
          privateVisible,
          selectionMs: explain['Execution Time'],
          scans,
        }),
      );
    }
    const trashIndices =
      await db.$queryRaw`SELECT indexname FROM pg_indexes WHERE tablename='EagleAsset' AND indexname IN ('EagleAsset_trash_deleted_order_idx','EagleAsset_trash_public_deleted_order_idx')`;
    assert.equal(
      trashIndices.length,
      2,
      'both private-visible and public trash deletion order indices are required',
    );
    // The shared table carries fixtures and dead tuples from every earlier test,
    // which can turn this plan into a near-tie between the trash ordering index
    // and a general index plus incremental sort. Probe a copy sized like a real
    // owner instead: about 120k assets, about 13k trash rows, accurate statistics.
    await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS trash_plan_probe CASCADE');
    await db.$executeRawUnsafe('CREATE SCHEMA trash_plan_probe');
    await db.$executeRawUnsafe(
      'CREATE TABLE trash_plan_probe."EagleAsset" (LIKE public."EagleAsset" INCLUDING ALL)',
    );
    await db.$executeRaw(Prisma.sql`
      INSERT INTO trash_plan_probe."EagleAsset" (id,"ownerId","libraryMode","originalName","displayName","normalizedDisplayName","mimeType",format,"byteSize","isPrivate","originalObjectKey","chronologicalAt","libraryAddedAt","updatedAt")
      SELECT 'probe-active-'||n,${ownerId},'MATERIAL','IMG_'||n,'IMG_'||n,'img_'||n,'image/jpeg','jpg',20000000,n%5=0,'synthetic/probe/active/'||n,
        timestamp '2020-01-01'+n*interval '1 hour',timestamp '2026-01-01'+n*interval '1 second',now()
      FROM generate_series(1,120000) n`);
    await db.$executeRaw(Prisma.sql`
      INSERT INTO trash_plan_probe."EagleAsset" (id,"ownerId","libraryMode","originalName","displayName","normalizedDisplayName","mimeType",format,"byteSize","isPrivate","originalObjectKey","chronologicalAt","libraryAddedAt","deletedAt","purgeAfter","updatedAt")
      SELECT 'probe-trash-'||n,${ownerId},'MATERIAL','TRASH_'||n,'TRASH_'||n,'trash_'||n,'image/jpeg','jpg',20000000,n%5=0,'synthetic/probe/trash/'||n,
        timestamp '2020-01-01'+n*interval '1 hour',timestamp '2026-01-01'+n*interval '1 second',timestamp '2026-11-01'+n*interval '1 minute',NULL,now()
      FROM generate_series(1,13000) n`);
    await db.$executeRawUnsafe('ANALYZE trash_plan_probe."EagleAsset"');
    const probeIndices = await db.$queryRaw`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname='trash_plan_probe' AND tablename='EagleAsset'`;
    for (const privateVisible of [false, true]) {
      const result = await db.$queryRaw(
        Prisma.sql`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT id FROM trash_plan_probe."EagleAsset" WHERE "ownerId"=${ownerId} AND "libraryMode"='MATERIAL' AND "deletedAt" IS NOT NULL AND "purgeAfter" IS NULL ${privateVisible ? Prisma.empty : Prisma.sql`AND NOT "isPrivate"`} ORDER BY "deletedAt" DESC,id DESC LIMIT 41`,
      );
      const explain = result[0]['QUERY PLAN'][0];
      const planText = JSON.stringify(explain.Plan);
      const scans = [];
      // The contract is a bounded page, not one exact plan: the planner may take
      // either the partial trash index or a general deletedAt index plus an
      // incremental sort that only reorders ties. A full sort of the trash set
      // or a page that reads beyond the limit would break the contract.
      function visitTrash(node) {
        assert.notEqual(
          node['Node Type'],
          'Sort',
          `trash page must not sort the whole trash set (privateVisible=${privateVisible}): ${planText}`,
        );
        if (node['Node Type'] === 'Incremental Sort')
          assert.ok(
            node['Presorted Key']?.some((key) => key.includes('deletedAt')),
            `trash page may only sort ties within the same deletion time: ${planText}`,
          );
        if (node['Index Name'])
          scans.push({
            index: node['Index Name'],
            rows: node['Actual Rows'],
            loops: node['Actual Loops'],
          });
        node.Plans?.forEach(visitTrash);
      }
      visitTrash(explain.Plan);
      assert.equal(scans.length, 1, `trash page must read exactly one index: ${planText}`);
      const used = probeIndices.find((index) => index.indexname === scans[0].index);
      assert.ok(used, `trash page must read a copied index: ${planText}`);
      assert.match(
        used.indexdef,
        /"deletedAt"/u,
        `trash page must read in deletion-time order, not ${used.indexname}: ${used.indexdef}`,
      );
      assert.ok(scans[0].rows * scans[0].loops <= 410);
      log(
        JSON.stringify({
          fixture: 'trash deletion order index',
          privateVisible,
          selectionMs: explain['Execution Time'],
          scans,
          indexDefinition: used.indexdef,
        }),
      );
    }
    await db.$executeRawUnsafe('DROP SCHEMA trash_plan_probe CASCADE');
    await db.$executeRawUnsafe('ANALYZE "EagleAsset"');
    pool = createLibraryReadPool(process.env.DATABASE_URL);
    const store = new LibraryReadStore(pool);
    await store.synchronize({ ownerId, libraryMode: 'MATERIAL' });
    server = createLibraryReaderServer(store, 'synthetic-reader', 2097152, {
      semanticQuery: (index, ids, read) =>
        withResidentSemanticGraph(index, ids, (graph, view) => read(graph.context, view)),
      smartFolderPage: (index, options, signal) =>
        readResidentSmartFolderPage(index, options, undefined, signal),
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    Object.assign(process.env, {
      NODE_ENV: 'test',
      PORT: '3000',
      CANONICAL_ORIGIN: 'http://localhost:3000',
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      ACCESS_TOKEN_TTL_SECONDS: '3600',
      REFRESH_TOKEN_TTL_SECONDS: '3600',
      S3_PUBLIC_ENDPOINT: 'http://localhost:3000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'synthetic-only',
      S3_SECRET_ACCESS_KEY: 'synthetic-only',
      EAGLE_READER_URL: `http://127.0.0.1:${server.address().port}`,
      EAGLE_READER_TOKEN: 'synthetic-reader',
    });
    // The migration fixture owns the shared workspace, but the synthetic
    // 60k index belongs to this test. Scope both HTTP paths to that index.
    const binding = await db.appDeploymentIdentity.findUnique({ where: workspace });
    if (binding) {
      assert.equal(
        binding.value,
        'legacy-library-owner',
        'requires the isolated migration fixture',
      );
      await db.appDeploymentIdentity.update({
        where: { ...workspace, value: binding.value },
        data: { value: ownerId },
      });
      rebound = true;
    }
    const { NestFactory } = requireApi('@nestjs/core');
    const { ValidationPipe } = requireApi('@nestjs/common');
    const cookieParser = requireApi('cookie-parser');
    const { AppModule } = await import('../../apps/api/dist/app.module.js');
    const { SessionTokenService } =
      await import('../../apps/api/dist/auth/session-token.service.js');
    app = await NestFactory.create(AppModule, { logger: false });
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    const session = await app
      .get(SessionTokenService)
      .createSession(await db.user.findUniqueOrThrow({ where: { id: ownerId } }));
    const principal = await app.get(SessionTokenService).verifyAccessToken(session.accessToken);
    assert.equal(
      principal.libraryOwnerId,
      ownerId,
      'HTTP and in-memory reads must share the fixture owner',
    );
    const cookie = `sekereagle_access=${session.accessToken}`;
    const diagnostics = '/api/admin/eagle-processing/reader-metrics';
    assert.equal((await fetch(origin + diagnostics)).status, 401);
    const ordinary = await app
      .get(SessionTokenService)
      .createSession(await db.user.findUniqueOrThrow({ where: { id: other } }));
    assert.equal(
      (
        await fetch(origin + diagnostics, {
          headers: { cookie: `sekereagle_access=${ordinary.accessToken}` },
        })
      ).status,
      403,
    );
    const rating = {
      version: 2,
      conditions: [
        {
          id: 'rating',
          match: 'ALL',
          result: 'MATCH',
          rules: [{ id: 'r', field: 'RATING', operator: 'GTE', value: '1' }],
        },
      ],
    };
    const cases = [
      ['material-page', '/api/eagle/assets?limit=40'],
      ['count-all', '/api/eagle/assets/filter-count', { query: { version: 2, conditions: [] } }],
      ['count-rating', '/api/eagle/assets/filter-count', { query: rating }],
      [
        'semantic',
        `/api/eagle/assets?limit=40&smartFolderOrder=RELEVANCE&smartFolderId=${folderId}`,
      ],
      ['color', '/api/eagle/assets?limit=40&color=%23ffffff'],
    ];
    const invoke = async (path, body) => {
      const start = performance.now();
      const response = await fetch(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = await response.json();
      assert.equal(response.status, body ? 201 : 200, JSON.stringify(data));
      const ms = performance.now() - start;
      // Cursor JSON property order is not protocol semantics; compare the complete decoded value.
      for (const key of ['nextCursor', 'previousCursor'])
        if (typeof data[key] === 'string' && data[key].startsWith('image:'))
          data[key] = JSON.parse(Buffer.from(data[key].slice(6), 'base64url').toString());
      return { ms, data };
    };
    const percentile = (values, fraction) =>
      [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
    for (const [label, path, body] of cases) {
      const samples = { sql: [], reader: [], selected: [] };
      let baseline;
      const decisions = { sql: {}, reader: {}, selected: {} };
      for (let n = 0; n < 12; n++)
        for (const mode of n % 2 ? ['selected', 'reader', 'sql'] : ['sql', 'reader', 'selected']) {
          process.env.EAGLE_READER_ACTIONS =
            mode === 'sql' ? '' : mode === 'reader' ? allActions : DEFAULT_LIBRARY_READ_ACTIONS;
          const before = libraryReadObserver.snapshot().actions;
          const result = await invoke(path, body);
          const after = libraryReadObserver.snapshot().actions;
          for (const action of Object.keys(after)) {
            const delta = (decisions[mode][action] ??= { attempts: 0, hits: 0, fallbacks: 0 });
            for (const key of Object.keys(delta))
              delta[key] += after[action][key] - before[action][key];
          }
          if (!baseline) baseline = result.data;
          else assert.deepEqual(result.data, baseline, `${label} SQL/reader must agree`);
          if (n >= 2) samples[mode].push(result.ms);
        }
      const expectedAction = {
        'material-page': 'page',
        'count-all': 'count',
        'count-rating': 'count',
        semantic: 'smartFolderPage',
        color: 'colorPage',
      }[label];
      assert.equal(decisions.sql[expectedAction].attempts, 0);
      assert.ok(
        decisions.reader[expectedAction].hits > 0,
        `${label} must exercise its intended reader action: ${JSON.stringify(libraryReadObserver.snapshot().actions[expectedAction])}`,
      );
      assert.equal(
        decisions.selected[expectedAction].attempts,
        DEFAULT_LIBRARY_READ_ACTIONS.split(',').includes(expectedAction) ? 12 : 0,
      );
      log(
        JSON.stringify({
          fixture: 'authenticated HTTP reader A/B',
          decisions,
          label,
          resourcesPerMode: rowCount,
          samples: 10,
          sqlP50Ms: percentile(samples.sql, 0.5),
          sqlP95Ms: percentile(samples.sql, 0.95),
          readerP50Ms: percentile(samples.reader, 0.5),
          readerP95Ms: percentile(samples.reader, 0.95),
          selectedP50Ms: percentile(samples.selected, 0.5),
          selectedP95Ms: percentile(samples.selected, 0.95),
          scope:
            'warm local synthetic, includes auth, HTTP, hydration; excludes media GET and browser rendering',
        }),
      );
    }
    const diagnostic = await fetch(origin + diagnostics, { headers: { cookie } });
    assert.equal(diagnostic.status, 200);
    const metrics = await diagnostic.json();
    assert.ok(!JSON.stringify(metrics).includes(ownerId));
    log(JSON.stringify({ fixture: 'per-action reader metrics', metrics }));
  } finally {
    const scoped = { ...workspace, value: ownerId };
    if (rebound) {
      await db.appDeploymentIdentity.update({
        where: scoped,
        data: { value: 'legacy-library-owner' },
      });
    } else {
      await db.appDeploymentIdentity.deleteMany({ where: scoped });
    }
    if (app) await app.close();
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    if (pool) await pool.end();
    // Delete fixture children by scope before their parents; the final resource
    // deletion still passes the database's ordinary foreign-key checks.
    await db.eagleSmartFolder.deleteMany({ where: { ownerId } });
    for (const child of [
      db.eagleAssetColorSwatch,
      db.eagleAssetColorAnalysis,
      db.eagleAssetEmbedding,
    ])
      await child.deleteMany({ where: { ownerId } });
    await db.eagleAsset.deleteMany({ where: { ownerId: { in: [ownerId, other] } } });
    if (spaceId) await db.eagleEmbeddingSpace.deleteMany({ where: { id: spaceId } });
    await db.eagleLibraryReadState.deleteMany({ where: { ownerId: { in: [ownerId, other] } } });
    await db.user.deleteMany({ where: { id: { in: [ownerId, other] } } });
    await db.$disconnect();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
