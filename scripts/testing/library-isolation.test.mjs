import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { PrismaClient, Prisma } from '@prisma/client';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL ?? '',
  s3Endpoint: process.env.S3_ENDPOINT ?? '',
  s3Bucket: process.env.S3_BUCKET ?? '',
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');
const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
after(() => prisma.$disconnect());

async function isolated(run) {
  const rollback = new Error('rollback successful test transaction');
  try {
    await prisma.$transaction(async (tx) => {
      const ownerId = randomUUID();
      await tx.user.create({
        data: { id: ownerId, email: `${ownerId}@example.invalid`, passwordHash: 'test-only' },
      });
      await run(tx, ownerId);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

async function asset(tx, ownerId, mode = 'MATERIAL') {
  const id = randomUUID();
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "EagleAsset" (id, "ownerId", "libraryMode", "originalName", "displayName", "normalizedDisplayName", "mimeType", format, "byteSize", "originalObjectKey", "updatedAt")
    VALUES (${id}, ${ownerId}, ${mode}::"LibraryMode", 'sample.jpg', 'sample', 'sample', 'image/jpeg', 'jpeg', 1, ${`users/${ownerId}/assets/${id}/sample.jpg`}, now())
  `);
  return id;
}

test('database rejects changing the mode of an existing resource', () =>
  isolated(async (tx, ownerId) => {
    const material = await asset(tx, ownerId);
    await assert.rejects(
      () =>
        tx.$executeRaw(Prisma.sql`
    UPDATE "EagleAsset" SET "libraryMode" = 'PHOTO' WHERE id = ${material}
  `),
      /immutable/i,
    );
  }));

test('legacy writes without a mode remain material', () =>
  isolated(async (tx, ownerId) => {
    const row = await tx.eagleAsset.create({
      data: {
        ownerId,
        originalName: 'old.jpg',
        displayName: 'old',
        normalizedDisplayName: 'old',
        mimeType: 'image/jpeg',
        format: 'jpeg',
        byteSize: 1,
        originalObjectKey: `users/${ownerId}/assets/${randomUUID()}/old.jpg`,
      },
    });
    const [stored] = await tx.$queryRaw(
      Prisma.sql`SELECT "libraryMode" FROM "EagleAsset" WHERE id = ${row.id}`,
    );
    assert.equal(stored.libraryMode, 'MATERIAL');
  }));

test('every scoped table rejects membership changes through a database trigger', async () => {
  const [missing] = await prisma.$queryRaw(Prisma.sql`
    SELECT count(*)::integer AS count FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.column_name = 'libraryMode'
      AND NOT EXISTS (SELECT 1 FROM information_schema.triggers t WHERE t.event_object_schema = c.table_schema AND t.event_object_table = c.table_name AND t.trigger_name = 'library_mode_immutable')
  `);
  assert.equal(missing.count, 0);
});

test('custom SET NULL foreign keys clear only optional pointers, preserving owner and mode', async () => {
  const expected = {
    EagleExternalAsset_ownerId_libraryMode_assetId_fkey: ['assetId'],
    EagleImportRunItem_ownerId_libraryMode_assetId_fkey: ['assetId'],
    EagleImportRunItem_activeUploadSession_fkey: ['activeUploadSessionId'],
    EagleManualTagSemanticConfig_currentSnapshot_fkey: ['currentSnapshotId'],
    EagleAssetManualTag_acceptedSuggestion_fkey: ['acceptedSuggestionId'],
  };
  const rows = await prisma.$queryRaw`
    SELECT c.conname AS name, array_agg(a.attname::text ORDER BY u.ordinality) AS columns
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.confdelsetcols) WITH ORDINALITY AS u(attnum, ordinality)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
    WHERE c.conname = ANY(${Object.keys(expected)}::text[]) AND c.confdeltype = 'n'
    GROUP BY c.conname
  `;
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.name, row.columns])), expected);
});
