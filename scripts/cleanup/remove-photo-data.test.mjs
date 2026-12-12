/**
 * The cleanup is the only way photo data leaves a deployed installation, and it cannot be
 * undone. This runs it against a throwaway database that still holds photo rows, drives the
 * real worker purge code with a recording object storage, and checks the material library
 * of both owners is byte-identical before and after.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { purgeBatchSql } from '../../apps/api/dist/eagle/eagle-trash-purge.js';
import { assertOwnedObjectKey } from '../../packages/library-core/dist/index.js';
import {
  CONFIRMATION,
  applyPhotoRemoval,
  assertPhotoTablesArePhotoOnly,
  formatInventory,
  pendingWorkerWork,
  readInventory,
  verifyRemoved,
} from './remove-photo-data.mjs';
import {
  HANDED_OVER_PHOTO,
  MATERIAL,
  MATERIAL_KEYS,
  OTHER_MATERIAL,
  OWNER,
  PHOTO,
  PHOTO_KEYS,
  PHOTO_PYRAMID_DIRECTORIES,
  TRASHED_PHOTO,
  TRANSFER_KEYS,
  TRANSFER_PREFIX,
  createRetiredPhotoLibraryDatabase,
  materialDigest,
  photoSchemaState,
  writeNotifiedSharedTable,
} from '../testing/retired-photo-library-fixture.mjs';

const require = createRequire(import.meta.url);
const { drainObjectDeletion, prepareAssetPurge } = require('../../apps/worker/dist/asset-purge.js');
// The worker's own selection and claim, not a stand-in: the cleanup hands the deletion to the
// running worker, so a purge it would not pick up is a cleanup that never finishes.
const {
  createScheduledMediaSelector,
  selectScheduledMediaCandidates,
} = require('../../apps/worker/dist/scheduled-media-candidates.js');
const { claimNextMediaJob } = require('../../apps/worker/dist/job-claim.js');
const { buildMediaWakeQuery } = require('../../apps/worker/dist/job-wakeup-query.js');
const { claimNextScheduledTagBuild } = require('../../apps/worker/dist/tag-build-lease.js');
const { runSmartFolderBuildStep } = require('../../apps/worker/dist/smart-folder-build.js');
const sorted = (values) => [...values].sort();

test('the photo library is removed through the normal purge path and the material library is untouched', async (t) => {
  const db = await createRetiredPhotoLibraryDatabase();
  t.after(() => db.stop());
  const prisma = new PrismaClient({ adapter: createPrismaAdapter(db.databaseUrl) });
  t.after(() => prisma.$disconnect());
  const runtime = {
    prisma,
    Prisma: (await import('@prisma/client')).Prisma,
    purgeBatchSql,
    assertOwnedObjectKey,
  };
  const materialBefore = await materialDigest(prisma);
  // Set after the write probe: a real write advances the owner's library read state.
  let materialSettled;

  await t.test('the dry run reports the photo data and changes nothing', async () => {
    const inventory = await readInventory(prisma);
    assert.equal(inventory.assets.total, 3);
    assert.equal(inventory.assets.trashed, 2);
    assert.equal(inventory.assets.transferredOut, 1);
    // Storage handed over to another asset is not this library's to delete.
    assert.equal(inventory.objects.originals, 2);
    assert.equal(inventory.objects.renditions, 2);
    assert.equal(inventory.objects.pyramids, 2);
    assert.equal(inventory.sendOperations, 1);
    assert.deepEqual(inventory.transfers, [{ status: 'PENDING', count: 1 }]);
    assert.ok(
      inventory.photoTables.filter((table) => table.rows > 0).length >= 10,
      'photo-only tables are listed with their rows',
    );
    // Only the transfer bookkeeping may carry material rows; the database keeps the other
    // photo tables to the photo mode.
    assert.ok(
      inventory.photoTables
        .filter(
          (table) => !['EagleLibraryTransfer', 'EagleAssetTransferFacts'].includes(table.table),
        )
        .every((table) => table.materialRows === 0),
    );
    assert.equal(inventory.transferRowsFiledUnderMaterial, 1);
    assert.match(formatInventory(inventory), /photo assets: 3/u);
    assert.match(formatInventory(inventory), /filed under the material mode: 1/u);
    assert.equal(await materialDigest(prisma), materialBefore);
  });

  await t.test(
    'apply refuses an unconfirmed count and a photo table that holds material rows',
    async () => {
      await assert.rejects(
        applyPhotoRemoval({ ...runtime, expectAssets: 2 }),
        /holds 3 photo assets, not the 2 you confirmed/u,
      );
      assert.throws(
        () =>
          assertPhotoTablesArePhotoOnly({
            photoTables: [{ table: 'EaglePhotoFace', materialRows: 1 }],
          }),
        /material rows and are left untouched: EaglePhotoFace \(1\)/u,
      );
      // The transfer bookkeeping is the one place such rows are expected.
      assert.doesNotThrow(() =>
        assertPhotoTablesArePhotoOnly({
          photoTables: [
            { table: 'EagleAssetTransferFacts', materialRows: 1 },
            { table: 'EagleLibraryTransfer', materialRows: 0 },
          ],
        }),
      );
      assert.equal((await pendingWorkerWork(prisma)).assets, 3);
      assert.equal(await materialDigest(prisma), materialBefore);
    },
  );

  await t.test(
    'while photo rows wait for the cleanup, the worker offers that library nothing but purges',
    async () => {
      // Work queued before the library was retired: a purge, ordinary photo work and the two
      // builds the worker selects outside the media queue. The purge is what `--wait` relies on.
      try {
        await prisma.$executeRaw`
          INSERT INTO "EagleMediaJob" (id,"ownerId","libraryMode","assetId",kind,lane,"assetRevision","processorVersion",status,"updatedAt") VALUES
            ('j-p-purge',${OWNER},'PHOTO',${PHOTO},'PURGE_ASSET','MAINTENANCE',0,'v','PENDING',now()),
            ('j-m-preview',${OWNER},'MATERIAL',${MATERIAL},'GENERATE_PREVIEW','INTERACTIVE',0,'v','PENDING',now())`;
        await prisma.$executeRaw`
          INSERT INTO "EagleTagSemanticBuild" (id,"ownerId","libraryMode","tagId","createdAt","updatedAt") VALUES ('tb-p-probe',${OWNER},'PHOTO','tag-p',now(),now())`;
        await prisma.$executeRaw`
          INSERT INTO "EagleSmartFolderSemanticSnapshot" (id,"ownerId","libraryMode","folderId","intentKey",text,breadth,threshold,"spaceId","createdAt","updatedAt")
          VALUES ('snap-p-probe',${OWNER},'PHOTO','sf-p','probe','probe','BALANCED',0.5,'probe-space',now(),now())`;
        // Outside the night window the schedule alone would keep the two builds waiting, and
        // hide a worker that still picks them up.
        await prisma.$executeRaw`UPDATE "EagleProcessingSetting" SET mode = 'ALWAYS', "updatedAt" = now()
          WHERE "ownerId" = ${OWNER} AND "libraryMode" = 'PHOTO'`;
        const offered = (lane, kind) =>
          selectScheduledMediaCandidates(prisma, { where: { lane, kind }, take: 50 }, true, false, {
            resource: 'LOCAL',
          }).then((rows) => sorted(rows.map((row) => row.id)));
        assert.deepEqual(await offered('MAINTENANCE', 'PURGE_ASSET'), ['j-p-purge']);
        // The material library keeps all of its work; the photo thumbnail and face jobs are not offered.
        assert.deepEqual(await offered('BACKGROUND'), []);
        assert.deepEqual(await offered('INTERACTIVE'), ['j-m-preview']);
        const wake = await prisma.$queryRaw(buildMediaWakeQuery());
        assert.deepEqual(sorted(wake.map((row) => `${row.libraryMode} ${row.kind}`)), [
          'MATERIAL GENERATE_PREVIEW',
          'PHOTO PURGE_ASSET',
        ]);
        assert.equal(await claimNextScheduledTagBuild(prisma), null);
        let modelRequests = 0;
        await runSmartFolderBuildStep(
          prisma,
          'probe-space',
          async () => {
            modelRequests++;
            throw new Error('the probe must not reach the model');
          },
          true,
        );
        assert.equal(modelRequests, 0);
        assert.deepEqual(
          await prisma.$queryRaw`SELECT status, "leaseToken" FROM "EagleSmartFolderSemanticSnapshot" WHERE id = 'snap-p-probe'`,
          [{ status: 'PENDING', leaseToken: null }],
        );
      } finally {
        await prisma.$executeRaw`UPDATE "EagleProcessingSetting" SET mode = 'NIGHT', "updatedAt" = now()
          WHERE "ownerId" = ${OWNER} AND "libraryMode" = 'PHOTO'`;
        await prisma.$executeRaw`DELETE FROM "EagleSmartFolderSemanticSnapshot" WHERE id = 'snap-p-probe'`;
        await prisma.$executeRaw`DELETE FROM "EagleTagSemanticBuild" WHERE id = 'tb-p-probe'`;
        await prisma.$executeRaw`DELETE FROM "EagleMediaJob" WHERE id IN ('j-p-purge', 'j-m-preview')`;
      }
      assert.equal(await materialDigest(prisma), materialBefore);
    },
  );

  await t.test(
    'apply trashes and schedules every photo asset and then waits for the worker',
    async () => {
      const logs = [];
      const outcome = await applyPhotoRemoval({
        ...runtime,
        expectAssets: 3,
        purgeDelayMs: 0,
        log: (message) => logs.push(message),
      });
      assert.equal(outcome.waitingForWorker, true);
      assert.equal(outcome.remainingAssets, 3);
      const assets =
        await prisma.$queryRaw`SELECT "deletedAt" IS NOT NULL AS trashed, "purgeAfter" IS NOT NULL AS scheduled
        FROM "EagleAsset" WHERE "libraryMode" = 'PHOTO'`;
      assert.equal(assets.length, 3);
      assert.ok(assets.every((asset) => asset.trashed && asset.scheduled));
      const purges =
        await prisma.$queryRaw`SELECT "assetId", status FROM "EagleMediaJob" WHERE kind = 'PURGE_ASSET' ORDER BY "assetId"`;
      assert.deepEqual(
        purges.map((job) => [job.assetId, job.status]),
        sorted([PHOTO, TRASHED_PHOTO, HANDED_OVER_PHOTO]).map((id) => [id, 'PENDING']),
      );
      // Two were scheduled by the clear-trash statement; the handed-over asset had lost its purge
      // and was scheduled again for its current revision instead of waiting forever.
      assert.match(logs.join('\n'), /purges scheduled: 2, scheduled again after a lost purge: 1/u);
      // Trashing retired the other pending photo work, including the legacy face job.
      const others =
        await prisma.$queryRaw`SELECT id, status, "lastError" FROM "EagleMediaJob" WHERE "libraryMode" = 'PHOTO' AND kind <> 'PURGE_ASSET' ORDER BY id`;
      assert.deepEqual(
        others.map((job) => [job.id, job.status, job.lastError]),
        [
          ['j-p-face', 'COMPLETED', 'ASSET_TRASHED'],
          ['j-p-thumb', 'COMPLETED', 'ASSET_TRASHED'],
        ],
      );
      // The unfinished transfer's temporary copies became a receipt; the plan keeps its tombstone.
      const receipts =
        await prisma.$queryRaw`SELECT "ownerId", "libraryMode", "objectKeys", prefixes FROM "EagleObjectDeletion"`;
      assert.deepEqual(receipts, [
        {
          ownerId: OWNER,
          libraryMode: 'MATERIAL',
          objectKeys: TRANSFER_KEYS,
          prefixes: [TRANSFER_PREFIX],
        },
      ]);
      const plans =
        await prisma.$queryRaw`SELECT status, "cleanupAttempts" FROM "EagleLibraryTransfer"`;
      assert.deepEqual(plans, [{ status: 'ABANDONED', cleanupAttempts: 1 }]);
      assert.deepEqual(await pendingWorkerWork(prisma), { assets: 3, receipts: 0 });
      assert.equal(await materialDigest(prisma), materialBefore);
    },
  );

  await t.test(
    'the worker purge removes the photo assets and their objects, nothing else',
    async () => {
      const deletedKeys = [];
      const deletedPrefixes = [];
      const storage = {
        deleteObjects: async (keys) => {
          deletedKeys.push(...keys);
        },
        deletePrefix: async (_ownerId, prefix) => {
          deletedPrefixes.push(prefix);
        },
      };
      // The same calls the worker makes: discover and claim through its selector, purge in one
      // transaction, then drain receipts.
      const selector = createScheduledMediaSelector(prisma, () => false, 'LOCAL');
      const claim = () =>
        claimNextMediaJob(prisma, {
          selectCandidates: (input) => selector(input),
          canClaimBackground: async () => true,
          onLeaseExhausted: async () => {
            throw new Error('Unexpected exhausted lease');
          },
        });
      for (let job = await claim(); job; job = await claim())
        await prisma.$transaction(async (tx) => {
          await prepareAssetPurge(tx, job);
          await tx.$executeRaw`UPDATE "EagleMediaJob" SET status = 'COMPLETED', "completedAt" = now(), "lockedAt" = NULL WHERE id = ${job.id}`;
        });
      while (await drainObjectDeletion(prisma, storage));
      // Receipts drain concurrently, so only the set of deleted objects is fixed.
      assert.deepEqual(sorted(deletedKeys), sorted([...PHOTO_KEYS, ...TRANSFER_KEYS]));
      assert.deepEqual(
        sorted(deletedPrefixes),
        sorted([...PHOTO_PYRAMID_DIRECTORIES.map((directory) => `${directory}/`), TRANSFER_PREFIX]),
      );
      assert.ok(!deletedKeys.some((key) => MATERIAL_KEYS.includes(key)));
      assert.deepEqual(await pendingWorkerWork(prisma), { assets: 0, receipts: 0 });
      assert.equal(
        (
          await prisma.$queryRaw`SELECT count(*)::int AS n FROM "EagleAsset" WHERE "libraryMode" = 'PHOTO'`
        )[0].n,
        0,
      );
      assert.equal(await materialDigest(prisma), materialBefore);
      // The purged assets took their jobs with them; nothing was scheduled for a material asset.
      assert.equal(
        (
          await prisma.$queryRaw`SELECT count(*)::int AS n FROM "EagleMediaJob" WHERE kind = 'PURGE_ASSET'`
        )[0].n,
        0,
      );
      assert.deepEqual(
        (await prisma.$queryRaw`SELECT id, status FROM "EagleMediaJob" ORDER BY id`).map((job) => [
          job.id,
          job.status,
        ]),
        [['j-m', 'COMPLETED']],
      );
    },
  );

  await t.test(
    'the final pass refuses to drop the tables while a function still reads one',
    async () => {
      // A leftover function would fail on every call once the table it reads is gone, and the
      // change-notification trigger is called by every write to the shared tables.
      await prisma.$executeRawUnsafe(`CREATE FUNCTION legacy_photo_reader() RETURNS trigger LANGUAGE plpgsql AS
        'BEGIN IF EXISTS (SELECT 1 FROM "EaglePhotoMetadata") THEN RAISE EXCEPTION ''unread''; END IF; RETURN NULL; END'`);
      try {
        await assert.rejects(
          applyPhotoRemoval({ ...runtime, expectAssets: 0 }),
          /Functions still read a photo-only table and would fail once it is dropped: legacy_photo_reader/u,
        );
        // Nothing was dropped: the photo-only tables are still there for the next run.
        const tables = await prisma.$queryRaw`
          SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'EaglePhotoMetadata'`;
        assert.equal(tables[0].n, 1);
      } finally {
        await prisma.$executeRawUnsafe('DROP FUNCTION legacy_photo_reader()');
      }
    },
  );

  await t.test(
    'the final pass deletes the remaining photo rows, the send operations and the photo schema',
    async () => {
      const outcome = await applyPhotoRemoval({ ...runtime, expectAssets: 0 });
      assert.equal(outcome.done, true);
      assert.equal(outcome.result.ok, true);
      assert.deepEqual(await photoSchemaState(prisma), []);
      assert.equal((await readInventory(prisma)).assets.total, 0);
      assert.equal((await verifyRemoved(prisma)).ok, true);
      // The photo operation and the removed feature's send operation are gone; a material one stays.
      const operations = await prisma.$queryRaw`SELECT id FROM "EagleAssetOperation" ORDER BY id`;
      assert.deepEqual(operations, [{ id: 'op-material' }]);
      const assets = await prisma.$queryRaw`SELECT id FROM "EagleAsset" ORDER BY id`;
      assert.deepEqual(
        assets.map((row) => row.id),
        sorted([MATERIAL, OTHER_MATERIAL]),
      );
      assert.equal(await materialDigest(prisma), materialBefore);
      // The library keeps working: the change-notification trigger no longer reads a dropped
      // table. The write advances the owner's read state, so the digest is compared before it.
      await writeNotifiedSharedTable(prisma);
      const tags = await prisma.$queryRaw`SELECT id FROM "EagleManualTag" ORDER BY id`;
      assert.deepEqual(tags, [{ id: 'tag-m' }]);
      materialSettled = await materialDigest(prisma);
    },
  );

  await t.test('running it again changes nothing', async () => {
    const outcome = await applyPhotoRemoval({ ...runtime, expectAssets: 0 });
    assert.equal(outcome.alreadyDone, true);
    assert.equal(outcome.result.ok, true);
    assert.equal(await materialDigest(prisma), materialSettled);
  });

  await t.test(
    'the command line refuses to apply without both confirmations and only reads by default',
    async () => {
      const script = new URL('./remove-photo-data.mjs', import.meta.url).pathname;
      const env = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        DATABASE_URL: db.databaseUrl,
        S3_ENDPOINT: 'http://127.0.0.1:9000',
        S3_BUCKET: 'sekereagle-test',
      };
      const run = (extra, args = []) =>
        spawnSync(process.execPath, [script, ...args], {
          encoding: 'utf8',
          env: { ...env, ...extra },
        });
      const unconfirmed = run({}, ['--apply']);
      assert.notEqual(unconfirmed.status, 0);
      assert.match(
        unconfirmed.stderr,
        new RegExp(`set SEKEREAGLE_REMOVE_PHOTO_DATA=${CONFIRMATION}`, 'u'),
      );
      const unbacked = run({ SEKEREAGLE_REMOVE_PHOTO_DATA: CONFIRMATION }, ['--apply']);
      assert.notEqual(unbacked.status, 0);
      assert.match(unbacked.stderr, /cannot be undone/u);
      const dryRun = run({});
      assert.equal(dryRun.status, 0, dryRun.stderr);
      assert.match(dryRun.stdout, /photo assets: 0/u);
      assert.match(dryRun.stdout, /Dry run: nothing was changed/u);
      const wrongWord = run(
        { SEKEREAGLE_REMOVE_PHOTO_DATA: 'yes', SEKEREAGLE_BACKUP_REFERENCE: 'dump' },
        ['--apply'],
      );
      assert.notEqual(wrongWord.status, 0);
      assert.equal(await materialDigest(prisma), materialSettled);
    },
  );
});
