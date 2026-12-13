import { requireApi } from './api-dependencies.mjs';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { DEFAULT_PHOTO_EDITS } from '../../packages/library-core/dist/index.js';
import {
  readEagleEditRecipe,
  saveEagleEditRecipe,
} from '../../apps/api/dist/eagle/eagle-edit-recipe.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { EagleService } from '../../apps/api/dist/eagle/eagle.service.js';
import { setEagleTrash } from '../../apps/api/dist/eagle/eagle-trash.js';
import { EagleUploadService } from '../../apps/api/dist/eagle/eagle-upload.service.js';

async function finalizeAcceptedUpload(service, sessionId) {
  const result = await service.recoverUploadSession(sessionId);
  assert.ok(result, 'the operations host must finalize an accepted upload');
  return result;
}

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL ?? '',
  s3Endpoint: process.env.S3_ENDPOINT ?? '',
  s3Bucket: process.env.S3_BUCKET ?? '',
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');
const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
after(() => prisma.$disconnect());

async function fixtures() {
  const ownerId = randomUUID();
  await prisma.user.create({
    data: { id: ownerId, email: `${ownerId}@example.invalid`, passwordHash: 'test-only' },
  });
  const create = (libraryMode) =>
    prisma.eagleAsset.create({
      data: {
        ownerId,
        libraryMode,
        originalName: 'test.jpg',
        displayName: 'sample',
        normalizedDisplayName: 'sample',
        mimeType: 'image/jpeg',
        format: 'jpeg',
        byteSize: 1,
        sha256: 'a'.repeat(64),
        originalObjectKey: `users/${ownerId}/assets/${randomUUID()}/original.jpg`,
        lifecycleStatus: 'READY',
      },
    });
  const service = (libraryMode) => {
    const eagle = new EagleService(prisma, undefined, libraryMode);
    // Keep the fixture's historical setTrash surface while exercising the shared primitive.
    return Object.assign(eagle, {
      setTrash: async (ownerId, assetIds, restore, includePrivate = false) => ({
        affectedAssetCount: await prisma.$transaction((transaction) =>
          setEagleTrash(transaction, { ownerId, libraryMode }, assetIds, restore, includePrivate),
        ),
      }),
    });
  };
  return {
    ownerId,
    material: await create('MATERIAL'),
    materials: service('MATERIAL'),
  };
}

test('existing editor copies retain private tags and metadata atomically in their source library', async () => {
  const f = await fixtures();
  const mode = 'MATERIAL';
  const id = f.material.id;
  const source = await prisma.eagleAsset.update({
    where: { id },
    data: { isPrivate: true, rating: 4 },
  });
  const tag = await prisma.eagleManualTag.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: mode,
      name: 'private',
      normalizedName: 'private',
      marksAssetsPrivate: true,
    },
  });
  await prisma.eagleAssetManualTag.create({
    data: { ownerId: f.ownerId, libraryMode: mode, assetId: id, tagId: tag.id },
  });
  await prisma.eagleAssetAnnotation.create({
    data: { ownerId: f.ownerId, libraryMode: mode, assetId: id, description: 'keep description' },
  });
  const storage = {
    createMultipartUpload: async () => randomUUID(),
    completeMultipartUpload: async () => {},
    headObject: async () => ({ ContentLength: 12 }),
    abortMultipartUpload: async () => {},
  };
  const capabilities = { assertUploadAllowed: () => ({ mimeType: 'image/png' }) };
  const inspection = {
    inspect: async () => ({
      sha256: randomUUID().replaceAll('-', '').repeat(2),
      format: 'png',
      width: 20,
      height: 10,
      durationMs: null,
    }),
  };
  const service = new EagleUploadService(prisma, storage, capabilities, inspection, mode);
  const input = {
    editRecipe: { version: 1, edits: { ...DEFAULT_PHOTO_EDITS, exposure: 25 } },
    originalName: 'edited.png',
    mimeType: 'image/png',
    size: 12,
    duplicatePolicy: 'CREATE_COPY',
    copySourceAssetId: id,
    copySourceRowVersion: source.rowVersion,
  };
  await assert.rejects(() => service.initiate(f.ownerId, input), NotFoundException);
  await assert.rejects(() => service.initiate(randomUUID(), input, true), NotFoundException);
  const session = await service.initiate(f.ownerId, input, true);
  await service.complete(f.ownerId, session.id, { parts: [{ partNumber: 1, etag: 'part' }] });
  const result = await finalizeAcceptedUpload(service, session.id);
  const copy = await prisma.eagleAsset.findUniqueOrThrow({
    where: { id: result.assetId },
    include: {
      annotation: true,
      manualTagLinks: { include: { tag: true } },
      processingJobs: true,
    },
  });
  assert.notEqual(copy.id, source.id);
  const savedRecipe = await readEagleEditRecipe(prisma, f.ownerId, mode, copy.id, true);
  assert.equal(savedRecipe.recipe.edits.exposure, 25);
  assert.equal(savedRecipe.baseAssetId, source.id);
  assert.equal(savedRecipe.baseMediaRevision, source.mediaRevision);
  await saveEagleEditRecipe(
    prisma,
    f.ownerId,
    mode,
    source.id,
    {
      mediaRevision: source.mediaRevision,
      recipe: { version: 1, edits: { ...DEFAULT_PHOTO_EDITS, contrast: 12 } },
    },
    true,
  );
  assert.equal(
    (await readEagleEditRecipe(prisma, f.ownerId, mode, source.id, true)).recipe.edits.contrast,
    12,
  );
  await assert.rejects(
    () => readEagleEditRecipe(prisma, randomUUID(), mode, copy.id, true),
    NotFoundException,
  );
  await assert.rejects(
    () => readEagleEditRecipe(prisma, f.ownerId, mode, copy.id, false),
    NotFoundException,
  );

  assert.equal(copy.libraryMode, mode);
  assert.equal(copy.isPrivate, true);
  assert.equal(copy.rating, 4);
  assert.equal(copy.annotation.description, 'keep description');
  assert.deepEqual(
    copy.manualTagLinks.map((link) => link.tag.name).sort(),
    ['private', '已编辑'].sort(),
  );
  assert.ok(copy.processingJobs.some((job) => job.kind === 'GENERATE_RENDITIONS'));
  assert.equal(
    (await prisma.eagleAsset.findUniqueOrThrow({ where: { id } })).rowVersion,
    source.rowVersion,
  );
  const replay = await service.complete(f.ownerId, session.id, {
    parts: [{ partNumber: 1, etag: 'part' }],
  });
  assert.equal(replay.assetId, copy.id);
  assert.equal(
    await prisma.eagleManualTag.count({
      where: { ownerId: f.ownerId, libraryMode: mode, normalizedName: '已编辑' },
    }),
    1,
  );
  const editedTag = copy.manualTagLinks.find((link) => link.tag.name === '已编辑').tag;
  assert.equal(editedTag.libraryMode, mode);
  assert.equal(editedTag.ownerId, f.ownerId);
  const library = f.materials;
  const filtered = await library.listAssets(
    f.ownerId,
    { limit: 50, manualTagIds: [editedTag.id], privacy: 'PRIVATE' },
    { includePrivate: true },
  );
  assert.deepEqual(
    filtered.items.map((item) => item.id),
    [copy.id],
  );
  assert.equal(
    await prisma.eagleAssetManualTag.count({ where: { assetId: id, tagId: editedTag.id } }),
    0,
    'source must not be marked as edited',
  );
});

test('source changes during an existing editor upload roll back copy publication', async () => {
  const f = await fixtures();
  const service = new EagleUploadService(
    prisma,
    {
      createMultipartUpload: async () => randomUUID(),
      completeMultipartUpload: async () => {},
      headObject: async () => ({ ContentLength: 12 }),
    },
    { assertUploadAllowed: () => ({ mimeType: 'image/png' }) },
    {
      inspect: async () => ({
        sha256: 'e'.repeat(64),
        format: 'png',
        width: 20,
        height: 10,
        durationMs: null,
      }),
    },
    'MATERIAL',
  );
  const session = await service.initiate(f.ownerId, {
    originalName: 'edited.png',
    mimeType: 'image/png',
    size: 12,
    duplicatePolicy: 'CREATE_COPY',
    copySourceAssetId: f.material.id,
    copySourceRowVersion: 1,
  });
  await prisma.eagleAsset.update({
    where: { id: f.material.id },
    data: { rowVersion: { increment: 1 } },
  });
  await service.complete(f.ownerId, session.id, { parts: [{ partNumber: 1, etag: 'part' }] });
  await assert.rejects(() => service.recoverUploadSession(session.id), /原照片已变化/);
  assert.equal(
    await prisma.eagleAsset.count({ where: { ownerId: f.ownerId, libraryMode: 'MATERIAL' } }),
    1,
  );
});

test('real service lists and ID reads cannot cross owners', async () => {
  const f = await fixtures();
  assert.deepEqual(
    (await f.materials.listAssets(f.ownerId, { limit: 50 })).items.map((x) => x.id),
    [f.material.id],
  );
  await assert.rejects(() => f.materials.getAsset(randomUUID(), f.material.id), NotFoundException);
});

test('pagination cursor is bound to its original owner', async () => {
  const f = await fixtures();
  const { aspectRatio: _generated, ...materialData } = f.material;
  void _generated;
  await prisma.eagleAsset.create({
    data: {
      ...materialData,
      id: randomUUID(),
      originalObjectKey: `users/${f.ownerId}/assets/${randomUUID()}/second.jpg`,
    },
  });
  const page = await f.materials.listAssets(f.ownerId, { limit: 1 });
  assert.ok(page.nextCursor);
  await assert.rejects(
    () => f.materials.listAssets(randomUUID(), { limit: 1, cursor: page.nextCursor }),
    /游标/,
  );
  assert.equal(
    (await f.materials.listAssets(f.ownerId, { limit: 1, cursor: page.nextCursor })).items.length,
    1,
  );
});

test('real Nest routes preserve guards and inject the service graph', async () => {
  const defaults = {
    NODE_ENV: 'test',
    PORT: '3000',
    CANONICAL_ORIGIN: 'http://localhost:8180',
    JWT_ACCESS_SECRET: 'isolated-test-signing-key-at-least-32-characters',
    ACCESS_TOKEN_TTL_SECONDS: '900',
    REFRESH_TOKEN_TTL_SECONDS: '2592000',
    S3_PUBLIC_ENDPOINT: 'http://localhost:8180',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'isolated-test-only',
    S3_SECRET_ACCESS_KEY: 'isolated-test-only',
  };
  for (const [key, value] of Object.entries(defaults)) process.env[key] ??= value;
  const { NestFactory } = await import('@nestjs/core');
  const { ValidationPipe } = await import('@nestjs/common');
  const { default: cookieParser } = await import('cookie-parser');
  const { AppModule } = await import('../../apps/api/dist/app.module.js');
  const { SessionTokenService } = await import('../../apps/api/dist/auth/session-token.service.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  try {
    await app.listen(0, '127.0.0.1');
    const uploader = await prisma.user.create({
      data: {
        email: `uploader-${randomUUID()}@example.invalid`,
        username: '设计部-小王',
        passwordHash: 'test-only',
      },
    });
    const viewer = await prisma.user.create({
      data: {
        email: `viewer-${randomUUID()}@example.invalid`,
        username: '产品部-小李',
        passwordHash: 'test-only',
      },
    });
    const { LibraryWorkspaceOwnerService } =
      await import('../../apps/api/dist/auth/library-workspace-owner.service.js');
    const sharedOwnerId = await app.get(LibraryWorkspaceOwnerService).resolve(uploader.id);
    const sharedAssetId = randomUUID();
    await prisma.eagleAsset.create({
      data: {
        id: sharedAssetId,
        ownerId: sharedOwnerId,
        uploadedById: uploader.id,
        libraryMode: 'MATERIAL',
        originalName: 'shared.jpg',
        displayName: 'Shared Company Asset',
        normalizedDisplayName: 'shared company asset',
        mimeType: 'image/jpeg',
        format: 'jpg',
        byteSize: 10n,
        originalObjectKey: `users/${sharedOwnerId}/assets/${sharedAssetId}/original.jpg`,
        lifecycleStatus: 'READY',
        mediaRevision: 1,
      },
    });
    const session = await app.get(SessionTokenService).createSession(viewer);
    const { ACCESS_COOKIE_NAME } = await import('../../apps/api/dist/auth/auth.constants.js');
    const headers = {
      cookie: `${ACCESS_COOKIE_NAME}=${session.accessToken}`,
      origin: 'http://localhost:8180',
    };
    const base = await app.getUrl();
    const response = await fetch(`${base}/api/eagle/assets?limit=20`, { headers });
    assert.equal(response.status, 200);
    const listed = (await response.json()).items.find((row) => row.id === sharedAssetId);
    assert.ok(listed, 'other logged-in user must see assets in the shared company library');
    assert.equal(listed.uploadedById, uploader.id);
    assert.equal(listed.uploadedByUsername, '设计部-小王');
    assert.equal((await fetch(`${base}/api/eagle/assets/${sharedAssetId}/location`)).status, 401);
    const location = await fetch(`${base}/api/eagle/assets/${sharedAssetId}/location`, { headers });
    assert.equal(location.status, 200);
    assert.equal((await location.json()).assetId, sharedAssetId);
    const forbiddenTrash = await fetch(`${base}/api/eagle/assets/trash`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ assetIds: [sharedAssetId] }),
    });
    assert.equal(forbiddenTrash.status, 403);
    assert.equal((await fetch(`${base}/api/tokens`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/api/backup/status`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/api/eagle/assets`)).status, 401);
    for (const path of [
      '/api/auth/me',
      '/api/eagle/agent/requests',
      '/api/auth/privacy-visibility',
    ]) {
      const denied = await fetch(`${base}${path}`);
      assert.ok(denied.status >= 400);
      assert.equal(denied.headers.get('cache-control'), 'no-store');
      assert.equal(denied.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(denied.headers.get('x-frame-options'), 'DENY');
      assert.equal(denied.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(denied.headers.get('x-powered-by'), null);
    }
  } finally {
    await app.close();
  }
});

test('privacy display duration is stored per owner preference', async () => {
  const { PrivacyVisibilityService } =
    await import('../../apps/api/dist/auth/privacy-visibility.service.js');
  const f = await fixtures();
  const service = new PrivacyVisibilityService(
    prisma,
    { signAsync: async () => 'test-only' },
    { getOrThrow: () => 'http://localhost:8180' },
  );
  const response = { clearCookie: () => {} };
  await service.update(f.ownerId, response, { enabled: false, durationHours: 1 }, 'MATERIAL');
  assert.equal((await service.getStatus(f.ownerId, {}, 'MATERIAL')).durationHours, 1);
});

test('direct image-vector retrieval isolates owner/private/revisions and composes filters and cursors', async () => {
  const { EagleImageSearchService } =
    await import('../../apps/api/dist/eagle/eagle-image-search.service.js');
  const { Prisma } = await import('@prisma/client');
  const f = await fixtures(),
    other = await fixtures();
  const spaceId = 'qwen3-vl-embedding-2b-1024-v1',
    revision = '9f2f7e710d6d81056aa5c0a4f04764fec6bb7bda';
  const spaceData = {
    model: 'Qwen/Qwen3-VL-Embedding-2B',
    revision,
    dimensions: 1024,
    instructionVersion: 'image-retrieval-v1',
    preprocessingVersion: 'preview-webp-v1',
    normalized: true,
    isCurrent: true,
  };
  await prisma.eagleEmbeddingSpace.upsert({
    where: { id: spaceId },
    create: { id: spaceId, ...spaceData },
    update: spaceData,
  });
  const vector = Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0)),
    literal = `[${vector.join(',')}]`;
  async function embed(asset, assetRevision = 0) {
    await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "EagleAssetEmbedding" (id,"ownerId","libraryMode","assetId","assetRevision","spaceId",status,"isCurrent",embedding,"updatedAt")
    VALUES (${randomUUID()},${asset.ownerId},${asset.libraryMode}::"LibraryMode",${asset.id},${assetRevision},${spaceId},'READY',true,${literal}::vector,now())`);
  }
  await embed(f.material);
  await embed(other.material);
  const hidden = await prisma.eagleAsset.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      originalName: 'hidden.jpg',
      displayName: 'hidden',
      normalizedDisplayName: 'hidden',
      mimeType: 'image/jpeg',
      format: 'jpeg',
      byteSize: 1,
      originalObjectKey: `test/${randomUUID()}`,
      isPrivate: true,
      lifecycleStatus: 'READY',
    },
  });
  await embed(hidden);
  const stale = await prisma.eagleAsset.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      originalName: 'stale.jpg',
      displayName: 'stale',
      normalizedDisplayName: 'stale',
      mimeType: 'image/jpeg',
      format: 'jpeg',
      byteSize: 1,
      originalObjectKey: `test/${randomUUID()}`,
      mediaRevision: 1,
      lifecycleStatus: 'READY',
    },
  });
  await embed(stale, 0);
  const second = await prisma.eagleAsset.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      originalName: 'second.jpg',
      displayName: 'second',
      normalizedDisplayName: 'second',
      mimeType: 'image/jpeg',
      format: 'jpeg',
      byteSize: 1,
      originalObjectKey: `test/${randomUUID()}`,
      rating: 5,
      lifecycleStatus: 'READY',
    },
  });
  await embed(second);
  let textCalls = 0;
  const client = {
    embedText: async () => {
      textCalls++;
      return { embedding: vector, revision };
    },
  };
  const search = new EagleImageSearchService(prisma, client, 'MATERIAL');
  const materials = new EagleService(prisma, search, 'MATERIAL');
  const first = await materials.listAssets(f.ownerId, { limit: 1, search: '海边' });
  assert.ok(first.nextCursor);
  assert.equal(first.imageSearch.status, 'READY');
  const next = await materials.listAssets(f.ownerId, {
    limit: 1,
    search: '海边',
    cursor: first.nextCursor,
  });
  assert.notEqual(first.items[0].id, next.items[0].id);
  assert.equal(textCalls, 1);
  assert.deepEqual(
    new Set([...first.items, ...next.items].map((row) => row.id)),
    new Set([f.material.id, second.id]),
  );
  // Date paging must preserve the exact relevance query's eligible set and scores,
  // including owner/mode/privacy/current-version guards, without a top-K shortcut.
  for (const sort of ['CAPTURED_AT', 'ADDED_AT']) {
    const context = await search.prepare(f.ownerId, '海边');
    const oracle = await search.rankPage(f.ownerId, '海边', context, undefined, 100, false, false);
    const date = sort === 'CAPTURED_AT' ? 'chronologicalAt' : 'libraryAddedAt';
    const assets = await prisma.eagleAsset.findMany({
      where: {
        ownerId: f.ownerId,
        libraryMode: 'MATERIAL',
        id: { in: oracle.map((p) => p.assetId) },
      },
      orderBy: [{ [date]: 'desc' }, { id: 'desc' }],
    });
    const expected = assets.map((a) => ({
      ...oracle.find((p) => p.assetId === a.id),
      libraryAddedAt: a[date].toISOString(),
    }));
    const actual = [];
    let after;
    do {
      const page = await search.rankPage(
        f.ownerId,
        '海边',
        context,
        after,
        1,
        false,
        false,
        undefined,
        sort,
      );
      if (!page.length) break;
      actual.push(...page);
      after = page[0];
    } while (actual.length <= expected.length);
    assert.deepEqual(
      actual,
      expected,
      `MATERIAL ${sort} date pagination must equal exhaustive matching`,
    );
    const allowed = expected.slice(0, 1).map((p) => p.assetId);
    assert.deepEqual(
      await search.rankPage(
        f.ownerId,
        '海边',
        context,
        undefined,
        100,
        false,
        false,
        allowed,
        sort,
      ),
      expected.slice(0, 1),
    );
  }
  const rules = {
    version: 2,
    conditions: [
      {
        id: 'rating',
        match: 'ALL',
        result: 'MATCH',
        rules: [{ id: 'five', field: 'RATING', operator: 'EQUALS', value: '5' }],
      },
    ],
  };
  assert.deepEqual(
    (
      await materials.listAssets(f.ownerId, {
        limit: 10,
        search: '海边',
        rules: JSON.stringify(rules),
      })
    ).items.map((row) => row.id),
    [second.id],
  );
  await assert.rejects(
    () =>
      materials.listAssets(
        f.ownerId,
        { limit: 1, search: '海边', cursor: first.nextCursor, privacy: 'PRIVATE' },
        { includePrivate: true },
      ),
    /游标/,
  );
  await assert.rejects(
    () =>
      materials.listAssets(other.ownerId, { limit: 1, search: '海边', cursor: first.nextCursor }),
    /游标/,
  );
  const offline = new EagleService(
    prisma,
    new EagleImageSearchService(
      prisma,
      {
        embedText: async () => {
          throw new Error('offline');
        },
      },
      'MATERIAL',
    ),
    'MATERIAL',
  );
  const lexical = await offline.listAssets(f.ownerId, { limit: 10, search: 'sample' });
  assert.equal(lexical.imageSearch.status, 'UNAVAILABLE');
  assert.deepEqual(
    lexical.items.map((row) => row.id),
    [f.material.id],
  );
});

test('purge commits asset deletion and detached upload/capture pointers before retryable object cleanup', async () => {
  const { prepareAssetPurge, drainObjectDeletion } =
    await import('../../apps/worker/dist/asset-purge.js');
  const f = await fixtures();
  const privateAsset = await prisma.eagleAsset.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      originalName: 'private.jpg',
      displayName: 'private',
      normalizedDisplayName: 'private',
      mimeType: 'image/jpeg',
      format: 'jpeg',
      byteSize: 1,
      originalObjectKey: `users/${f.ownerId}/private`,
      isPrivate: true,
      deletedAt: new Date(),
    },
  });
  await prisma.eagleAsset.update({
    where: { id: f.material.id },
    data: { deletedAt: new Date() },
  });
  const upload = await prisma.uploadSession.create({
    data: {
      uploaderId: f.ownerId,
      eagleAssetId: f.material.id,
      originalName: 'original.jpg',
      mimeType: 'image/jpeg',
      size: 1,
      objectKey: `users/${f.ownerId}/upload`,
      multipartUploadId: 'test-only',
      status: 'COMPLETED',
    },
  });
  await prisma.eagleUploadSessionState.create({
    data: {
      ownerId: f.ownerId,
      uploadSessionId: upload.id,
      assetId: f.material.id,
      replacementAssetId: f.material.id,
    },
  });
  const capture = await prisma.eagleBrowserCapture.create({
    data: {
      ownerId: f.ownerId,
      uploadSessionId: upload.id,
      assetId: f.material.id,
      clientCaptureId: randomUUID(),
      displayName: 'test',
      pageTitle: 'test',
      pageUrl: 'https://example.invalid',
      capturedAt: new Date(),
      extensionVersion: 'test',
    },
  });
  await prisma.eagleAssetProcessingJob.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      kind: 'PURGE_ASSET',
      lane: 'MAINTENANCE',
      assetRevision: 1,
      status: 'COMPLETED',
    },
  });
  assert.equal((await f.materials.emptyTrashBatch(f.ownerId)).affectedAssetCount, 1);
  assert.equal(
    (await prisma.eagleAsset.findUnique({ where: { id: privateAsset.id } })).purgeAfter,
    null,
  );
  await assert.rejects(f.materials.setTrash(f.ownerId, [f.material.id], true), NotFoundException);
  const pending = await prisma.eagleAssetProcessingJob.findFirst({
    // The fixture contains an obsolete revision too; the real scheduler only
    // leases the current media version, independently of the database plan.
    where: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      assetId: f.material.id,
      assetRevision: f.material.mediaRevision,
      kind: 'PURGE_ASSET',
    },
  });
  assert.equal(pending.status, 'PENDING');
  const job = await prisma.eagleAssetProcessingJob.update({
    where: { id: pending.id },
    data: { status: 'PROCESSING', leaseVersion: { increment: 1 } },
  });
  await prisma.$executeRawUnsafe(
    'CREATE TABLE "PurgeFailureFixture" ("assetId" TEXT REFERENCES "EagleAsset"(id) ON DELETE RESTRICT)',
  );
  try {
    await prisma.$executeRaw`INSERT INTO "PurgeFailureFixture" VALUES (${f.material.id})`;
    await assert.rejects(prisma.$transaction((tx) => prepareAssetPurge(tx, job)));
    assert.ok(await prisma.eagleAsset.findUnique({ where: { id: f.material.id } }));
    assert.equal(await prisma.eagleObjectDeletion.count({ where: { ownerId: f.ownerId } }), 0);
    assert.equal(
      (await prisma.uploadSession.findUnique({ where: { id: upload.id } })).eagleAssetId,
      f.material.id,
    );
  } finally {
    await prisma.$executeRawUnsafe('DROP TABLE "PurgeFailureFixture"');
  }
  await prisma.$transaction((tx) => prepareAssetPurge(tx, job));
  assert.equal(await prisma.eagleAsset.findUnique({ where: { id: f.material.id } }), null);
  assert.equal(
    (await prisma.uploadSession.findUnique({ where: { id: upload.id } })).eagleAssetId,
    null,
  );
  assert.equal(
    (await prisma.eagleBrowserCapture.findUnique({ where: { id: capture.id } })).assetId,
    null,
  );
  const state = await prisma.eagleUploadSessionState.findUnique({
    where: { uploadSessionId: upload.id },
  });
  assert.equal(state.assetId, null);
  assert.equal(state.replacementAssetId, null);
  // Other owners' outboxes are not present in this isolated fixture, and no real S3 is used.
  const deletion = await prisma.eagleObjectDeletion.findFirst({ where: { ownerId: f.ownerId } });
  assert.ok(deletion.objectKeys.includes(f.material.originalObjectKey));
  await drainObjectDeletion(prisma, {
    deleteObjects: async () => {
      throw new Error('test storage offline');
    },
    deletePrefix: async () => {},
  });
  assert.equal(
    (await prisma.eagleObjectDeletion.findUnique({ where: { id: deletion.id } })).status,
    'PENDING',
  );
  await prisma.eagleObjectDeletion.update({
    where: { id: deletion.id },
    data: { availableAt: new Date(0) },
  });
  const removed = [];
  await drainObjectDeletion(prisma, {
    deleteObjects: async (keys) => {
      removed.push(...keys);
    },
    deletePrefix: async () => {},
  });
  assert.ok(removed.includes(f.material.originalObjectKey));
  assert.equal(await prisma.eagleObjectDeletion.findUnique({ where: { id: deletion.id } }), null);
});

test('editing a primary tag group preserves independent secondary memberships', async () => {
  const f = await fixtures();
  const groups = await Promise.all(
    ['primary', 'secondary', 'destination'].map((name) =>
      prisma.eagleManualTagGroup.create({
        data: { ownerId: f.ownerId, name, normalizedName: name },
      }),
    ),
  );
  const tag = await prisma.eagleManualTag.create({
    data: {
      ownerId: f.ownerId,
      name: 'multi-group',
      normalizedName: 'multi-group',
      groupId: groups[0].id,
    },
  });
  await prisma.eagleManualTagGroupMembership.createMany({
    data: groups.slice(0, 2).map((g) => ({ ownerId: f.ownerId, tagId: tag.id, groupId: g.id })),
  });
  await f.materials.updateManualTag(f.ownerId, tag.id, {
    rowVersion: tag.rowVersion,
    groupId: groups[2].id,
  });
  const memberships = await prisma.eagleManualTagGroupMembership.findMany({
    where: { ownerId: f.ownerId, tagId: tag.id },
  });
  assert.deepEqual(memberships.map((x) => x.groupId).sort(), [groups[1].id, groups[2].id].sort());
});

test('original replacement invalidation fences stale workers and retires old palette and pyramid facts atomically', async () => {
  const { invalidateMediaRevision } =
    await import('../../apps/api/dist/eagle/invalidate-media-revision.js');
  const f = await fixtures();
  const color = await prisma.eagleAssetColorAnalysis.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      assetRevision: 1,
      processorVersion: 'test',
      status: 'COMPLETED',
      isCurrent: true,
    },
  });
  const job = await prisma.eagleAssetProcessingJob.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      assetRevision: 1,
      kind: 'GENERATE_EMBEDDING',
      status: 'PROCESSING',
    },
  });
  const prefix = `users/${f.ownerId}/assets/${f.material.id}/pyramids/1`;
  await prisma.eagleImagePyramid.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      revision: 1,
      processorVersion: 'test',
      status: 'READY',
      storagePrefix: prefix,
      width: 800,
      height: 600,
      maxLevel: 10,
    },
  });
  await prisma.$transaction(async (tx) => {
    await tx.eagleAsset.update({ where: { id: f.material.id }, data: { mediaRevision: 2 } });
    await invalidateMediaRevision(
      tx,
      { ownerId: f.ownerId, libraryMode: 'MATERIAL', assetId: f.material.id },
      2,
    );
  });
  assert.equal(
    (await prisma.eagleAssetColorAnalysis.findUnique({ where: { id: color.id } })).isCurrent,
    false,
  );
  assert.equal(
    (
      await prisma.eagleAssetProcessingJob.updateMany({
        where: { id: job.id, status: 'PROCESSING', leaseVersion: job.leaseVersion },
        data: { status: 'COMPLETED' },
      })
    ).count,
    0,
  );
  const outbox = await prisma.eagleObjectDeletion.findFirst({ where: { ownerId: f.ownerId } });
  assert.deepEqual(outbox.prefixes, [prefix + '/']);
});

test('dependent jobs converge from pending to failed instead of remaining permanently queued', async () => {
  const { propagateFailedDependencies } = await import('../../apps/worker/dist/job-recovery.js');
  const f = await fixtures();
  const parent = await prisma.eagleAssetProcessingJob.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      libraryMode: 'MATERIAL',
      assetRevision: 1,
      kind: 'GENERATE_RENDITIONS',
      status: 'FAILED',
    },
  });
  const child = await prisma.eagleAssetProcessingJob.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      libraryMode: 'MATERIAL',
      assetRevision: 1,
      kind: 'EXTRACT_COLOR_PALETTE',
      dependsOnJobId: parent.id,
    },
  });
  const grandchild = await prisma.eagleAssetProcessingJob.create({
    data: {
      ownerId: f.ownerId,
      assetId: f.material.id,
      libraryMode: 'MATERIAL',
      assetRevision: 1,
      kind: 'GENERATE_EMBEDDING',
      dependsOnJobId: child.id,
    },
  });
  await propagateFailedDependencies(prisma);
  for (const id of [child.id, grandchild.id]) {
    const job = await prisma.eagleAssetProcessingJob.findUnique({ where: { id } });
    assert.equal(job.status, 'FAILED');
    assert.equal(job.lastError, 'DEPENDENCY_FAILED');
  }
});

test('logout revokes the entire refresh family including a concurrently rotated token and its access JWT', async () => {
  const { SessionTokenService } = await import('../../apps/api/dist/auth/session-token.service.js');
  const { JwtService } = requireApi('@nestjs/jwt');
  const f = await fixtures();
  const user = await prisma.user.findUnique({ where: { id: f.ownerId } });
  const service = new SessionTokenService(
    prisma,
    new JwtService({ secret: 'isolated-session-test-secret', signOptions: { expiresIn: 600 } }),
    { getOrThrow: () => 600 },
  );
  const original = await service.createSession(user);
  const results = await Promise.allSettled([
    service.refreshSession(original.refreshToken),
    service.revoke(original.refreshToken),
  ]);
  assert.equal(results[1].status, 'fulfilled');
  const tokens = await prisma.refreshToken.findMany({ where: { userId: f.ownerId } });
  assert.ok(tokens.every((token) => token.revokedAt !== null));
  await assert.rejects(service.verifyAccessToken(original.accessToken));
  if (results[0].status === 'fulfilled') {
    await assert.rejects(service.refreshSession(results[0].value.refreshToken));
    await assert.rejects(service.verifyAccessToken(results[0].value.accessToken));
  }
  const other = await service.createSession(user);
  assert.equal((await service.verifyAccessToken(other.accessToken)).sub, f.ownerId);
});

test('search keyset continues after the anchor is deleted and newer photos are imported', async () => {
  const { EagleImageSearchService } =
    await import('../../apps/api/dist/eagle/eagle-image-search.service.js');
  const f = await fixtures();
  await prisma.eagleAsset.update({
    where: { id: f.material.id },
    data: { libraryAddedAt: new Date('2026-01-03') },
  });
  const clones = [];
  for (const day of [2, 1]) {
    const { aspectRatio: _computed, ...data } = f.material;
    void _computed;
    clones.push(
      await prisma.eagleAsset.create({
        data: {
          ...data,
          id: randomUUID(),
          libraryAddedAt: new Date(`2026-01-0${day}`),
          originalObjectKey: `users/${f.ownerId}/assets/${randomUUID()}/original.jpg`,
        },
      }),
    );
  }
  const search = new EagleImageSearchService(
    prisma,
    {
      embedText: async () => {
        throw new Error('offline test');
      },
    },
    'MATERIAL',
  );
  const service = new EagleService(prisma, search, 'MATERIAL');
  const first = await service.listAssets(f.ownerId, { limit: 1, search: 'sample' });
  assert.equal(first.items[0].id, f.material.id);
  assert.ok(first.nextCursor);
  await prisma.eagleAsset.update({ where: { id: f.material.id }, data: { deletedAt: new Date() } });
  const { aspectRatio: _computed, ...data } = f.material;
  void _computed;
  await prisma.eagleAsset.create({
    data: {
      ...data,
      id: randomUUID(),
      libraryAddedAt: new Date('2026-01-04'),
      originalObjectKey: `users/${f.ownerId}/assets/${randomUUID()}/original.jpg`,
    },
  });
  const second = await service.listAssets(f.ownerId, {
    limit: 1,
    search: 'sample',
    cursor: first.nextCursor,
  });
  assert.equal(second.items[0].id, clones[0].id);
  const third = await service.listAssets(f.ownerId, {
    limit: 1,
    search: 'sample',
    cursor: second.nextCursor,
  });
  assert.equal(third.items[0].id, clones[1].id);
  assert.equal(third.nextCursor, null);
});

test('reconcile reuses pruned durable outputs and repairs completed jobs with missing facts', async () => {
  const { EagleProcessingService } =
    await import('../../apps/api/dist/eagle/eagle-processing.service.js');
  const f = await fixtures();
  await prisma.eagleAssetRendition.createMany({
    data: ['PREVIEW', 'THUMBNAIL'].map((kind) => ({
      ownerId: f.ownerId,
      assetId: f.material.id,
      kind,
      variant: kind === 'THUMBNAIL' ? '512' : 'default',
      revision: f.material.mediaRevision,
      storageKey: `users/${f.ownerId}/assets/${randomUUID()}/preview.webp`,
      mimeType: 'image/webp',
      byteSize: 1,
      width: 1,
      height: 1,
      status: 'READY',
    })),
  });
  const service = new EagleProcessingService(prisma, 'MATERIAL');
  await service.reconcile(f.ownerId);
  assert.equal(
    await prisma.eagleAssetProcessingJob.count({
      where: { assetId: f.material.id, kind: 'GENERATE_RENDITIONS' },
    }),
    0,
  );
  const color = await prisma.eagleAssetProcessingJob.findFirstOrThrow({
    where: { assetId: f.material.id, kind: 'EXTRACT_COLOR_PALETTE' },
  });
  assert.equal(color.dependsOnJobId, null);
  await prisma.eagleAssetProcessingJob.update({
    where: { id: color.id },
    data: { status: 'COMPLETED' },
  });
  await service.reconcile(f.ownerId);
  assert.equal(
    (await prisma.eagleAssetProcessingJob.findUniqueOrThrow({ where: { id: color.id } })).status,
    'PENDING',
  );
  await prisma.eagleAsset.update({ where: { id: f.material.id }, data: { deletedAt: new Date() } });
  await prisma.eagleAssetProcessingJob.update({
    where: { id: color.id },
    data: { status: 'COMPLETED', lastError: 'ASSET_TRASHED' },
  });
  await f.materials.setTrash(f.ownerId, [f.material.id], true);
  assert.equal(
    (await prisma.eagleAssetProcessingJob.findUniqueOrThrow({ where: { id: color.id } })).status,
    'PENDING',
  );
});

test('account username updates persist immediately in PostgreSQL', async () => {
  const { PasswordService } = await import('../../apps/api/dist/auth/password.service.js');
  const f = await fixtures();
  const passwords = new PasswordService(prisma);
  const updated = await passwords.updateUsername(f.ownerId, '设计部-张三');
  assert.equal(updated.username, '设计部-张三');
  assert.equal(
    (await prisma.user.findUniqueOrThrow({ where: { id: f.ownerId } })).username,
    '设计部-张三',
  );
});

test('concurrent semantic builders reclaim stale leases and cannot publish through an old lease', async () => {
  const { claimNextTagBuild, holdTagBuildLease } =
    await import('../../apps/worker/dist/tag-build-lease.js');
  const f = await fixtures();
  const tag = await f.materials.createManualTag(f.ownerId, { name: 'lease-test' });
  const space = await prisma.eagleEmbeddingSpace.create({
    data: {
      id: randomUUID(),
      model: 'isolated-model',
      revision: 'test-revision',
      dimensions: 1024,
      instructionVersion: 'test',
      preprocessingVersion: 'test',
      normalized: true,
      isCurrent: false,
    },
  });
  const build = await prisma.eagleTagSemanticBuild.create({
    data: { ownerId: f.ownerId, libraryMode: 'MATERIAL', tagId: tag.id },
  });
  const now = new Date(Date.now() + 1000);
  const claims = await Promise.all([
    claimNextTagBuild(prisma, now),
    claimNextTagBuild(prisma, now),
  ]);
  const active = claims.filter(Boolean);
  assert.equal(active.length, 1);
  assert.equal(active[0].id, build.id);
  assert.equal(await claimNextTagBuild(prisma, new Date(now.getTime() + 60_000)), null);
  const snapshot = await prisma.eagleTagPrototypeSnapshot.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      tagId: tag.id,
      spaceId: space.id,
      version: 1,
      generationId: randomUUID(),
      sourceAssetCount: 0,
      sourceSetDigest: 'test',
      algorithm: 'test',
      algorithmVersion: 'test',
      algorithmParams: {},
    },
  });
  await prisma.eagleTagSemanticBuild.update({
    where: { id: build.id },
    data: { candidateSnapshotId: snapshot.id },
  });
  const reclaimed = await claimNextTagBuild(prisma, new Date(now.getTime() + 11 * 60_000));
  assert.equal(reclaimed.leaseVersion, active[0].leaseVersion + 1);
  assert.equal(reclaimed.candidateSnapshotId, null);
  assert.equal(
    (await prisma.eagleTagPrototypeSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } }))
      .status,
    'FAILED',
  );
  await assert.rejects(
    prisma.$transaction(async (tx) => {
      await tx.eagleAsset.update({ where: { id: f.material.id }, data: { rating: 5 } });
      await holdTagBuildLease(tx, active[0]);
    }),
    /TAG_BUILD_LEASE_LOST/,
  );
  assert.equal(
    (await prisma.eagleAsset.findUniqueOrThrow({ where: { id: f.material.id } })).rating,
    null,
  );
  await prisma.$transaction((tx) => holdTagBuildLease(tx, reclaimed));
  await prisma.eagleTagSemanticBuild.update({
    where: { id: build.id },
    data: { status: 'PROCESSING', attempts: 12, lockedAt: new Date(0) },
  });
  assert.equal(await claimNextTagBuild(prisma, now), null);
  assert.equal(
    (await prisma.eagleTagSemanticBuild.findUniqueOrThrow({ where: { id: build.id } })).status,
    'FAILED',
  );
});

test('locked privacy hides private-only tag and group names while keeping unused tags', async () => {
  const { EaglePrivacyService } =
    await import('../../apps/api/dist/eagle/eagle-privacy.service.js');
  const f = await fixtures();
  const service = f.materials;
  const asset = f.material;
  const mode = 'MATERIAL';
  const tag = await service.createManualTag(f.ownerId, { name: 'private-only label' });
  const unused = await service.createManualTag(f.ownerId, { name: 'unused label' });
  const group = await prisma.eagleManualTagGroup.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: mode,
      name: 'private group',
      normalizedName: 'private group',
    },
  });
  await prisma.eagleManualTagGroupMembership.create({
    data: { ownerId: f.ownerId, libraryMode: mode, tagId: tag.id, groupId: group.id },
  });
  await service.replaceAssetTags(f.ownerId, asset.id, [tag.id]);
  const privacy = new EaglePrivacyService(prisma, mode);
  await privacy.updateSettings(f.ownerId, {
    tagIds: [tag.id],
    expectedTagIds: (await privacy.getSettings(f.ownerId)).tagIds,
  });
  const locked = await service.listManualTags(f.ownerId, false);
  assert.ok(!locked.some((t) => t.id === tag.id));
  assert.ok(locked.some((t) => t.id === unused.id));
  assert.ok(!(await service.listManualTagGroups(f.ownerId, false)).some((g) => g.id === group.id));
  assert.ok((await service.listManualTags(f.ownerId, true)).some((t) => t.id === tag.id));
  assert.ok((await service.listManualTagGroups(f.ownerId, true)).some((g) => g.id === group.id));
});

test('replaying an old refresh token commits family revocation and rejects its new access JWT', async () => {
  const { SessionTokenService } = await import('../../apps/api/dist/auth/session-token.service.js');
  const { JwtService } = requireApi('@nestjs/jwt');
  const f = await fixtures();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: f.ownerId } });
  const service = new SessionTokenService(
    prisma,
    new JwtService({ secret: 'isolated-replay-test-secret', signOptions: { expiresIn: 600 } }),
    { getOrThrow: () => 600 },
  );
  const first = await service.createSession(user);
  const otherDevice = await service.createSession(user);
  const rotated = await service.refreshSession(first.refreshToken);
  await assert.rejects(() => service.refreshSession(first.refreshToken));
  await assert.rejects(() => service.verifyAccessToken(rotated.accessToken));
  await assert.rejects(() => service.refreshSession(rotated.refreshToken));
  assert.equal((await service.verifyAccessToken(otherDevice.accessToken)).sub, f.ownerId);
});

test('public chronological search has a covering owner-mode-visibility index', async () => {
  const indexes =
    await prisma.$queryRaw`SELECT indexdef FROM pg_indexes WHERE tablename='EagleAsset' AND indexname='EagleAsset_owner_mode_privacy_chronological_idx'`;
  assert.equal(indexes.length, 1);
  assert.match(
    indexes[0].indexdef,
    /\("ownerId", "libraryMode", "isPrivate", "deletedAt", "chronologicalAt", id\)/,
  );
});

test('password reset and disabling revoke refresh sessions in PostgreSQL', async () => {
  const { PasswordService } = await import('../../apps/api/dist/auth/password.service.js');
  const f = await fixtures();
  const passwords = new PasswordService(prisma);
  await passwords.resetPassword(f.ownerId, 'isolated-new-password');
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: f.ownerId } })).authVersion, 1);
  await passwords.setDisabled(f.ownerId, true);
  assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: f.ownerId } })).disabledAt);
});

test('Live Photo pairs enforce scope, privacy, uniqueness, revision and component lifecycle', async () => {
  const f = await fixtures();
  const foreign = await fixtures();
  const identifier = randomUUID();
  await prisma.eagleAsset.update({
    where: { id: f.material.id },
    data: { livePhotoIdentifier: identifier, livePhotoRole: 'STILL' },
  });
  const movie = async (ownerId, libraryMode) => {
    const id = randomUUID();
    return prisma.eagleAsset.create({
      data: {
        id,
        ownerId,
        libraryMode,
        originalName: 'live.mov',
        displayName: 'live',
        normalizedDisplayName: 'live',
        mimeType: 'video/quicktime',
        format: 'mov',
        mediaRevision: 1,
        byteSize: 1,
        originalObjectKey: `users/${ownerId}/assets/${id}/original.mov`,
        lifecycleStatus: 'READY',
        livePhotoIdentifier: identifier,
        livePhotoRole: 'MOTION',
        renditions: {
          create: {
            kind: 'PREVIEW',
            variant: 'default',
            revision: 1,
            storageKey: `users/${ownerId}/assets/${id}/preview.mp4`,
            mimeType: 'video/mp4',
            byteSize: 1,
            status: 'READY',
          },
        },
      },
    });
  };
  await movie(foreign.ownerId, 'MATERIAL');
  const read = () => f.materials.getAsset(f.ownerId, f.material.id);
  assert.equal((await read()).livePhotoMotion, undefined);
  const motion = await movie(f.ownerId, 'MATERIAL');
  assert.equal((await read()).livePhotoMotion.assetId, motion.id);
  await prisma.eagleAsset.update({ where: { id: motion.id }, data: { isPrivate: true } });
  assert.equal((await read()).livePhotoMotion, undefined);
  await prisma.eagleAsset.update({
    where: { id: motion.id },
    data: { isPrivate: false, mediaRevision: 2 },
  });
  assert.equal((await read()).livePhotoMotion, undefined);
  await prisma.eagleAsset.update({ where: { id: motion.id }, data: { mediaRevision: 1 } });
  const duplicate = await movie(f.ownerId, 'MATERIAL');
  assert.equal((await read()).livePhotoMotion, undefined);
  await prisma.eagleAsset.delete({ where: { id: duplicate.id } });
  assert.equal(
    (await f.materials.setTrash(f.ownerId, [f.material.id], false)).affectedAssetCount,
    2,
  );
  assert.equal(
    (await f.materials.setTrash(f.ownerId, [f.material.id], true)).affectedAssetCount,
    2,
  );
  assert.equal((await read()).livePhotoMotion.assetId, motion.id);
  assert.equal((await f.materials.setTrash(f.ownerId, [motion.id], false)).affectedAssetCount, 1);
  assert.equal((await read()).deletedAt, null);
  assert.equal((await read()).livePhotoMotion, undefined);
  // Only the still image is active: its motion component is in the trash, and the movie that
  // carries the same identifier belongs to another owner and never counts here.
  assert.equal((await f.materials.listAssets(f.ownerId, { limit: 50 })).items.length, 1);
});

test('asset location seeks a bounded neighborhood and rejects foreign, private and trash targets', async () => {
  const f = await fixtures();
  const foreign = await fixtures();
  const target = f.material;
  const service = f.materials;
  const base = new Date('2023-03-01T12:00:00Z');
  await prisma.eagleAsset.update({
    where: { id: target.id },
    data: { chronologicalAt: base, libraryAddedAt: base },
  });
  await prisma.eagleAsset.createMany({
    data: Array.from({ length: 90 }, (_, index) => {
      const id = randomUUID();
      const date = new Date(base.getTime() + (index < 80 ? index + 1 : -(index + 1)) * 1000);
      return {
        id,
        ownerId: f.ownerId,
        libraryMode: 'MATERIAL',
        originalName: 'nearby.jpg',
        displayName: 'nearby',
        normalizedDisplayName: 'nearby',
        mimeType: 'image/jpeg',
        format: 'jpeg',
        byteSize: 1,
        originalObjectKey: `users/${f.ownerId}/assets/${id}/original.jpg`,
        chronologicalAt: date,
        libraryAddedAt: date,
      };
    }),
  });
  const location = await service.locateAsset(f.ownerId, target.id);
  assert.equal(location.assetId, target.id);
  const nearby = await service.listAssets(f.ownerId, { limit: 60, cursor: location.cursor });
  assert.equal(
    nearby.items.findIndex((row) => row.id === target.id),
    20,
  );
  assert.equal(nearby.items.length, 31);
  await assert.rejects(() => service.locateAsset(foreign.ownerId, target.id), NotFoundException);
  await prisma.eagleAsset.update({ where: { id: target.id }, data: { isPrivate: true } });
  await assert.rejects(() => service.locateAsset(f.ownerId, target.id), NotFoundException);
  assert.equal((await service.locateAsset(f.ownerId, target.id, true)).assetId, target.id);
  await prisma.eagleAsset.update({
    where: { id: target.id },
    data: { isPrivate: false, deletedAt: new Date() },
  });
  await assert.rejects(() => service.locateAsset(f.ownerId, target.id), NotFoundException);
});

test('metadata batches apply tags, annotations and privacy with bounded set statements', async () => {
  const { PrismaSekerEagleIngestionAdapter } =
    await import('../../apps/api/dist/eagle/adapters/prisma/seker-eagle-ingestion.adapter.js');
  const f = await fixtures();
  const second = await prisma.eagleAsset.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      originalName: 'second.jpg',
      displayName: 'second',
      normalizedDisplayName: 'second',
      mimeType: 'image/jpeg',
      format: 'jpeg',
      byteSize: 1,
      originalObjectKey: `users/${f.ownerId}/assets/${randomUUID()}/original.jpg`,
      lifecycleStatus: 'READY',
    },
  });
  const tag = await prisma.eagleManualTag.create({
    data: {
      ownerId: f.ownerId,
      libraryMode: 'MATERIAL',
      name: '私密导入标签',
      normalizedName: '私密导入标签',
      marksAssetsPrivate: true,
    },
  });
  const tagInput = {
    name: tag.name,
    normalizedName: tag.normalizedName,
    color: null,
    isStarred: false,
    groups: [],
  };
  const adapter = new PrismaSekerEagleIngestionAdapter();
  const firstCommand = {
    sourceKey: `eagle-app:${randomUUID()}`,
    ownerId: f.ownerId,
    assetId: f.material.id,
    displayName: '批量一',
    rating: 5,
    libraryAddedAt: new Date('2020-01-02T00:00:00Z'),
    description: '新描述',
    sourceUrl: 'https://example.invalid/a',
    tags: [tagInput],
  };
  const secondCommand = {
    sourceKey: `eagle-app:${randomUUID()}`,
    ownerId: f.ownerId,
    assetId: second.id,
    displayName: '批量二',
    rating: null,
    libraryAddedAt: null,
    description: null,
    sourceUrl: null,
    tags: [tagInput],
  };
  await prisma.$transaction((tx) => adapter.applyMetadataBatch([firstCommand, secondCommand], tx));

  const firstAsset = await prisma.eagleAsset.findUniqueOrThrow({ where: { id: f.material.id } });
  assert.equal(firstAsset.displayName, '批量一');
  assert.equal(firstAsset.normalizedDisplayName, '批量一');
  assert.equal(firstAsset.rating, 5);
  assert.equal(firstAsset.isPrivate, true);
  const annotation = await prisma.eagleAssetAnnotation.findFirstOrThrow({
    where: { ownerId: f.ownerId, libraryMode: 'MATERIAL', assetId: f.material.id },
  });
  assert.equal(annotation.description, '新描述');
  assert.equal(annotation.sourceUrl, 'https://example.invalid/a');
  assert.equal(
    await prisma.eagleAssetManualTag.count({
      where: { ownerId: f.ownerId, libraryMode: 'MATERIAL', tagId: tag.id },
    }),
    2,
  );
  assert.equal(
    await prisma.eagleAssetManualTagIngestion.count({
      where: { ownerId: f.ownerId, libraryMode: 'MATERIAL', tagId: tag.id },
    }),
    2,
  );

  await prisma.$transaction((tx) =>
    adapter.applyMetadataBatch([{ ...secondCommand, displayName: '批量二改', tags: [] }], tx),
  );
  assert.equal(
    await prisma.eagleAssetManualTag.count({
      where: { ownerId: f.ownerId, libraryMode: 'MATERIAL', assetId: second.id, tagId: tag.id },
    }),
    0,
  );
  assert.equal(
    await prisma.eagleAssetManualTagIngestion.count({
      where: { ownerId: f.ownerId, libraryMode: 'MATERIAL', assetId: second.id, tagId: tag.id },
    }),
    0,
  );
  assert.equal(
    await prisma.eagleAssetManualTag.count({
      where: { ownerId: f.ownerId, libraryMode: 'MATERIAL', assetId: f.material.id, tagId: tag.id },
    }),
    1,
  );
  assert.equal(
    (await prisma.eagleAsset.findUniqueOrThrow({ where: { id: second.id } })).isPrivate,
    false,
  );
});
