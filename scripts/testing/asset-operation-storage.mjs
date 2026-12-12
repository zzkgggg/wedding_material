import { requireApi } from './api-dependencies.mjs';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import console from 'node:console';
// Real local PostgreSQL + S3 exercise; runner must supply an isolated, guarded test target.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { S3Client, CreateBucketCommand, PutObjectCommand } from '@aws-sdk/client-s3';
const { ConfigService } = requireApi('@nestjs/config');
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { ObjectStorageService } from '../../apps/api/dist/storage/object-storage.service.js';
import { EagleAssetOperationService } from '../../apps/api/dist/eagle/eagle-asset-operations.service.js';
import { EagleService } from '../../apps/api/dist/eagle/eagle.service.js';
assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL,
  s3Endpoint: process.env.S3_ENDPOINT,
  s3Bucket: process.env.S3_BUCKET,
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.S3_ENDPOINT).hostname));
const config = new ConfigService({
  ...process.env,
  S3_REGION: 'us-east-1',
  S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
  S3_MAX_SOCKETS: 8,
  S3_CONNECTION_TIMEOUT_MS: 3000,
  S3_REQUEST_TIMEOUT_MS: 30000,
  S3_SOCKET_TIMEOUT_MS: 30000,
});
const storage = new ObjectStorageService(config);
const s3 = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  },
});
const db = new PrismaClient({ adapter: createPrismaAdapter() });
const bucket = process.env.S3_BUCKET;
const ownerId = randomUUID();
let worker;
let workerErrors = '';
try {
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch((error) => {
    if (error.name !== 'BucketAlreadyOwnedByYou') throw error;
  });
  await db.user.create({
    data: { id: ownerId, email: `${ownerId}@example.invalid`, passwordHash: 'synthetic-only' },
  });
  const fixtures = [];
  for (let i = 0; i < 8; i++) {
    const id = randomUUID();
    const originalObjectKey = `users/${ownerId}/assets/${id}/original.jpg`;
    const row = await db.eagleAsset.create({
      data: {
        id,
        ownerId,
        libraryMode: 'MATERIAL',
        originalName: 'synthetic.jpg',
        displayName: 'Synthetic',
        normalizedDisplayName: 'synthetic',
        mimeType: 'image/jpeg',
        format: 'jpeg',
        byteSize: 512 * 1024,
        originalObjectKey,
        lifecycleStatus: 'READY',
      },
    });
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: originalObjectKey,
        Body: Buffer.alloc(512 * 1024, i + 1),
      }),
    );
    for (const [kind, variant, size] of [
      ['PREVIEW', 'default', 65536],
      ['THUMBNAIL', '256', 8192],
      ['THUMBNAIL', '512', 16384],
    ]) {
      const key = `users/${ownerId}/assets/${id}/${kind}-${variant}.webp`;
      await db.eagleAssetRendition.create({
        data: {
          ownerId,
          libraryMode: 'MATERIAL',
          assetId: id,
          kind,
          variant,
          revision: row.mediaRevision,
          storageKey: key,
          mimeType: 'image/webp',
          byteSize: size,
          status: 'READY',
        },
      });
      await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.alloc(size, i + 3) }),
      );
    }
    fixtures.push(row);
  }
  const start = performance.now();
  const service = new EagleAssetOperationService(
    db,
    new EagleService(db, undefined, 'MATERIAL'),
    'MATERIAL',
  );
  const principal = {
    sub: ownerId,
    kind: 'browser',
    authVersion: 0,
    canViewPrivate: false,
    privacyVisibleUntil: null,
  };
  // Trashing and restoring all real assets uses one batch each and preserves real bytes.
  const assetIds = fixtures.map((row) => row.id);
  for (const kind of ['TRASH', 'RESTORE']) {
    const command = await service.enqueue(principal, {
      operationId: randomUUID(),
      kind,
      assetIds,
    });
    await service.tick();
    assert.equal((await service.list(ownerId)).find((row) => row.id === command.id).completed, 8);
    if (kind === 'TRASH')
      assert.equal(await db.eagleAsset.count({ where: { ownerId, deletedAt: { not: null } } }), 8);
  }
  const retrash = await service.enqueue(principal, {
    operationId: randomUUID(),
    kind: 'TRASH',
    assetIds,
  });
  await service.tick();
  assert.equal((await service.list(ownerId)).find((row) => row.id === retrash.id).completed, 8);
  const empty = await service.enqueue(principal, {
    operationId: randomUUID(),
    kind: 'EMPTY_TRASH',
    assetIds: [],
  });
  // Clearing a cutoff checkpoints each bounded step; a later empty step confirms completion.
  const clearDeadline = performance.now() + 30000;
  let clearProgress;
  do {
    await service.tick();
    clearProgress = (await service.list(ownerId)).find((row) => row.id === empty.id);
    assert.equal(clearProgress.failed, 0, 'real-storage clear must not fail');
    if (clearProgress.completed !== 1) {
      assert.ok(performance.now() < clearDeadline, 'real-storage clear must drain its cutoff');
      await delay(10);
    }
  } while (clearProgress.completed !== 1);
  assert.equal(clearProgress.completed, 1);
  // Exercise the actual worker's wake path, not a test loop that calls drain
  // repeatedly and could conceal a missing production self-wakeup.
  const cleanupKeys = Array.from(
    { length: 477 },
    (_, index) => `users/${ownerId}/cleanup-${index}`,
  );
  await Promise.all(
    cleanupKeys.map((Key) =>
      s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body: Buffer.from('synthetic') })),
    ),
  );
  await db.eagleObjectDeletion.createMany({
    data: cleanupKeys.map((key) => ({
      ownerId,
      libraryMode: 'MATERIAL',
      objectKeys: [key],
      prefixes: [],
    })),
  });
  const delayedKey = `users/${ownerId}/cleanup-delayed`;
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: delayedKey, Body: Buffer.from('synthetic') }),
  );
  const delayedUntil = new Date(Date.now() + 2500);
  await db.eagleObjectDeletion.create({
    data: {
      ownerId,
      libraryMode: 'MATERIAL',
      objectKeys: [delayedKey],
      prefixes: [],
      availableAt: delayedUntil,
    },
  });
  const cleanupStart = performance.now();
  worker = spawn(process.execPath, ['apps/worker/dist/main.js'], {
    env: {
      ...process.env,
      EAGLE_PROCESSING_JOB_KINDS: 'PURGE_ASSET',
      EAGLE_BACKGROUND_PROCESSING_ENABLED: 'false',
      MLX_EMBEDDING_URL: 'http://127.0.0.1:1',
      MLX_EMBEDDING_TOKEN: 'synthetic-only',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  worker.stdout.resume();
  worker.stderr.on('data', (bytes) => {
    workerErrors = (workerErrors + bytes.toString()).slice(-2000);
  });
  const deadline = Date.now() + 20000;
  while (
    (await db.eagleObjectDeletion.count({ where: { ownerId } })) ||
    (await db.eagleAsset.count({ where: { ownerId, libraryMode: 'MATERIAL' } }))
  ) {
    if (Date.now() > deadline || worker.exitCode !== null)
      throw Error(`Local cleanup did not drain: ${workerErrors}`);
    await delay(50);
  }
  const cleanupMilliseconds = performance.now() - cleanupStart;
  assert.ok(new Date() >= delayedUntil, 'A future cleanup receipt must not run early');
  await assert.rejects(
    storage.headObject(delayedKey),
    (error) => error.$metadata?.httpStatusCode === 404,
  );
  for (const key of cleanupKeys)
    await assert.rejects(
      storage.headObject(key),
      (error) => error.$metadata?.httpStatusCode === 404,
    );
  // Emptied trash removed every real asset object, including its renditions.
  const renditions = await db.eagleAssetRendition.findMany({ where: { ownerId } });
  for (const key of [
    ...fixtures.map((row) => row.originalObjectKey),
    ...renditions.map((row) => row.storageKey),
  ])
    await assert.rejects(
      storage.headObject(key),
      (error) => error.$metadata?.httpStatusCode === 404,
    );
  console.log(
    JSON.stringify({
      test: 'real-local-storage',
      trashedAndEmptied: fixtures.length,
      checkedObjects: 32,
      cleanedReceipts: cleanupKeys.length,
      delayedReceipts: 1,
      purgedMaterialAssets: fixtures.length,
      cleanupMilliseconds,
      milliseconds: performance.now() - start,
    }),
  );
} finally {
  if (worker && worker.exitCode === null) {
    const exited = once(worker, 'exit');
    worker.kill('SIGTERM');
    await exited;
  }
  storage.onModuleDestroy();
  s3.destroy();
  await db.$disconnect();
}
