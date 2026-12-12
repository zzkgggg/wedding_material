#!/usr/bin/env node
/**
 * Removes the data of the retired photo library (libraryMode = PHOTO).
 *
 * Dry run by default: the tool only reads and prints what would be removed.
 * Applying needs `--apply` plus two environment variables:
 *   SEKEREAGLE_REMOVE_PHOTO_DATA=DELETE-PHOTO-LIBRARY
 *   SEKEREAGLE_BACKUP_REFERENCE=<where the database dump and the object backup are>
 * The target is checked with the same rule as `npm run db:guard` before anything else.
 *
 * Photo assets leave through the normal purge path. They are trashed, scheduled with the
 * statement the clear-trash command uses, and the running worker deletes their objects with
 * its usual receipts and retries. This tool never talks to object storage itself.
 *
 * Material rows are never deleted. The one exception is by design: the bookkeeping of the
 * removed cross-mode "send to" filed some rows under the material mode; they snapshot the
 * photo source and are listed separately in the dry run.
 *
 * Every step checks the current state first, so an interrupted run is resumed by running
 * the same command again. The last steps wait until no photo asset is left: run with
 * `--wait` to poll for the worker, or run again once it has drained the purge queue.
 */
import { createRequire } from 'node:module';
import console from 'node:console';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export const PHOTO_ONLY_TABLES = [
  'EaglePhotoMetadata',
  'EaglePhotoPerson',
  'EaglePhotoFace',
  'EaglePhotoGroup',
  'EaglePhotoGroupMember',
  'EaglePhotoPersonSeparation',
  'EaglePhotoAgentPreference',
  'EaglePhotoAgentTask',
  'EaglePhotoAgentEvent',
  'EaglePhotoAgentSuggestion',
  'EaglePhotoLocation',
  'EaglePhotoMapState',
  'EaglePhotoMapSnapshot',
  'EaglePhotoMapPoint',
  'EaglePhotoMapCell',
  'EagleLibraryTransfer',
  'EagleAssetTransferFacts',
];
/**
 * Bookkeeping of the removed cross-mode "send to". A copy's transfer facts were filed under the
 * copy's own mode, so "send to material" legitimately left material rows there. They are a
 * snapshot of the photo source made for the retired feature, not data of the material asset,
 * and go with it. The other photo tables cannot hold material rows: the database constrains
 * them to the photo mode.
 */
const TRANSFER_TABLES = new Set(['EagleLibraryTransfer', 'EagleAssetTransferFacts']);
const PHOTO_ONLY_FUNCTIONS = [
  'mark_photo_map_dirty',
  'assign_photo_agent_number',
  'prevent_photo_agent_event_mutation',
  'invalidate_photo_location_revision',
];
const PHOTO_ASSET_TRIGGERS = ['photo_location_revision', 'photo_map_dirty'];
const PHOTO_ASSET_INDEXES = [
  'EagleAsset_photo_active_order_idx',
  'EagleAsset_photo_public_active_order_idx',
];
export const CONFIRMATION = 'DELETE-PHOTO-LIBRARY';
/** Rows locked and changed by one statement; a large library is removed in many batches. */
const BATCH = 500;
const identifier = (name) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier: ${name}`);
  return `"${name}"`;
};

/** Loads the built application modules the tool reuses; `appRoot` is the repository or image root. */
export async function loadRuntime(
  appRoot = process.env.SEKEREAGLE_APP_ROOT ??
    resolve(dirname(fileURLToPath(import.meta.url)), '../..'),
) {
  const require = createRequire(pathToFileURL(resolve(appRoot, 'package.json')).href);
  const load = (specifier) => import(pathToFileURL(require.resolve(specifier)).href);
  const [{ PrismaClient, Prisma }, persistence, config, core, purge] = await Promise.all([
    load('@prisma/client'),
    load('@sekereagle/library-persistence'),
    load('@sekereagle/config'),
    load('@sekereagle/library-core'),
    import(pathToFileURL(resolve(appRoot, 'apps/api/dist/eagle/eagle-trash-purge.js')).href),
  ]);
  const prisma = new PrismaClient({ adapter: persistence.createPrismaAdapter() });
  return {
    prisma,
    Prisma,
    purgeBatchSql: purge.purgeBatchSql,
    assertOwnedObjectKey: core.assertOwnedObjectKey,
    assertSafeRuntimeTarget: config.assertSafeRuntimeTarget,
    describeRuntimeTarget: config.describeRuntimeTarget,
    close: () => prisma.$disconnect(),
  };
}

async function existingPhotoTables(prisma) {
  return (
    await prisma.$queryRaw`
      SELECT c.relname::text AS name, EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = 'libraryMode' AND NOT a.attisdropped
      ) AS "hasMode"
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY(${PHOTO_ONLY_TABLES}::text[])
      ORDER BY c.relname`
  ).map((row) => ({ name: row.name, hasMode: row.hasMode }));
}

/** Read-only summary of everything that belongs to the photo library. */
export async function readInventory(prisma) {
  const modeTables = (
    await prisma.$queryRaw`SELECT table_name::text AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'libraryMode' ORDER BY 1`
  ).map((row) => row.name);
  const photoTables = await existingPhotoTables(prisma);
  const photoOnly = new Set(photoTables.map((table) => table.name));
  const count = async (sql) => Number((await prisma.$queryRawUnsafe(sql))[0].n);
  const shared = [];
  for (const table of modeTables.filter((name) => !photoOnly.has(name)))
    shared.push({
      table,
      photoRows: await count(
        `SELECT count(*) AS n FROM ${identifier(table)} WHERE "libraryMode" = 'PHOTO'`,
      ),
    });
  const photo = [];
  for (const { name, hasMode } of photoTables)
    photo.push({
      table: name,
      rows: await count(`SELECT count(*) AS n FROM ${identifier(name)}`),
      materialRows: hasMode
        ? await count(
            `SELECT count(*) AS n FROM ${identifier(name)} WHERE "libraryMode" = 'MATERIAL'`,
          )
        : 0,
    });
  const [assets] = await prisma.$queryRaw`
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE "deletedAt" IS NOT NULL)::int AS trashed,
      count(*) FILTER (WHERE "purgeAfter" IS NOT NULL)::int AS scheduled,
      count(*) FILTER (WHERE "storageTransferredOut")::int AS "transferredOut"
    FROM "EagleAsset" WHERE "libraryMode" = 'PHOTO'`;
  const [objects] = await prisma.$queryRaw`
    SELECT (SELECT count(*)::int FROM "EagleAsset"
        WHERE "libraryMode" = 'PHOTO' AND NOT "storageTransferredOut") AS originals,
      (SELECT count(*)::int FROM "EagleAssetRendition" WHERE "libraryMode" = 'PHOTO') AS renditions,
      (SELECT count(*)::int FROM "EagleImagePyramid" WHERE "libraryMode" = 'PHOTO') AS pyramids`;
  const transfers = photoOnly.has('EagleLibraryTransfer')
    ? await prisma.$queryRaw`SELECT status, count(*)::int AS count FROM "EagleLibraryTransfer" GROUP BY 1 ORDER BY 1`
    : [];
  const [other] = await prisma.$queryRaw`
    SELECT (SELECT count(*)::int FROM "EagleAssetOperation" WHERE kind = 'SEND') AS "sendOperations",
      (SELECT count(*)::int FROM "EagleObjectDeletion" WHERE "libraryMode" = 'PHOTO') AS "deletionReceipts"`;
  return {
    assets,
    objects,
    shared: shared.filter((row) => row.photoRows > 0),
    photoTables: photo,
    transferRowsFiledUnderMaterial: photo.reduce(
      (sum, table) => sum + (TRANSFER_TABLES.has(table.table) ? table.materialRows : 0),
      0,
    ),
    transfers,
    ...other,
  };
}

/**
 * A photo-only table that holds material rows is not photo data: refuse to continue.
 * The transfer bookkeeping is exempt, see `TRANSFER_TABLES`.
 */
export function assertPhotoTablesArePhotoOnly(inventory) {
  const mixed = inventory.photoTables.filter(
    (table) => table.materialRows > 0 && !TRANSFER_TABLES.has(table.table),
  );
  if (mixed.length)
    throw new Error(
      `Photo-only tables hold material rows and are left untouched: ${mixed
        .map((table) => `${table.table} (${table.materialRows})`)
        .join(', ')}`,
    );
}

/**
 * Temporary copies of unfinished cross-mode transfers are no longer cleaned by anyone.
 * Registers them as object-deletion receipts, exactly as the retired maintenance sweep did.
 */
export async function registerAbandonedTransferCopies(prisma, Prisma, assertOwnedObjectKey) {
  return prisma.$transaction(async (tx) => {
    // Only plans the retired sweep never touched: one receipt is enough now that no
    // transfer executor can start another copy.
    const plans = await tx.$queryRaw`
      SELECT id, "ownerId", "targetMode", plan FROM "EagleLibraryTransfer"
      WHERE status IN ('PENDING', 'ABANDONED') AND "cleanupAttempts" = 0
      ORDER BY "updatedAt", id LIMIT 100 FOR UPDATE SKIP LOCKED`;
    let registered = 0;
    for (const plan of plans) {
      const items = plan.plan;
      if (!Array.isArray(items) || !items.length || items.length > 200)
        throw new Error('Invalid transfer cleanup plan');
      const prefixes = [];
      const objectKeys = items.flatMap((item) => {
        // Handoff owns no temporary copies: abandoned plans leave all source bytes intact.
        if (item.storageAction === 'HANDOFF') return [];
        if (item.storageAction !== undefined) throw new Error('Invalid transfer storage action');
        if (item.pyramid) {
          const prefix = item.pyramid.targetPrefix;
          assertOwnedObjectKey(plan.ownerId, prefix);
          if (
            !prefix.startsWith(`users/${plan.ownerId}/assets/${item.targetId}/`) ||
            !prefix.endsWith('/')
          )
            throw new Error('Invalid transfer cleanup prefix');
          prefixes.push(prefix);
        }
        const keys = [
          item.targetKey,
          ...(item.renditions ?? []).map((rendition) => rendition.targetKey),
        ];
        if (keys.length > 17) throw new Error('Invalid transfer cleanup plan');
        for (const key of keys) {
          assertOwnedObjectKey(plan.ownerId, key);
          if (!key.startsWith(`users/${plan.ownerId}/assets/${item.targetId}/`))
            throw new Error('Invalid transfer cleanup key');
        }
        return keys;
      });
      await tx.$executeRaw`
        UPDATE "EagleLibraryTransfer" SET status = 'ABANDONED', "updatedAt" = now(), "cleanupAttempts" = "cleanupAttempts" + 1
        WHERE id = ${plan.id}`;
      if (objectKeys.length || prefixes.length) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "EagleObjectDeletion" (id,"ownerId","libraryMode","objectKeys","prefixes","updatedAt")
          VALUES (gen_random_uuid()::text, ${plan.ownerId}, ${plan.targetMode}::"LibraryMode",
            ${objectKeys}::text[], ${prefixes}::text[], now())`);
        registered++;
      }
    }
    return { plans: plans.length, registered };
  });
}

/**
 * Trashes every photo asset and schedules its purge; the worker performs the deletion.
 * `delayMs` is how long a purge waits before the worker may run it.
 */
export async function schedulePhotoPurge(prisma, purgeBatchSql, { delayMs = 1000 } = {}) {
  let trashed = 0;
  for (;;) {
    const trashedNow = await prisma.$queryRaw`
      WITH batch AS (
        SELECT id FROM "EagleAsset"
        WHERE "libraryMode" = 'PHOTO' AND "deletedAt" IS NULL
        ORDER BY id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
      )
      UPDATE "EagleAsset" AS asset SET "deletedAt" = now(), "rowVersion" = asset."rowVersion" + 1, "updatedAt" = now()
      FROM batch WHERE asset.id = batch.id RETURNING asset.id`;
    trashed += trashedNow.length;
    if (trashedNow.length < BATCH) break;
  }
  let scheduled = 0;
  for (;;) {
    const owners = await prisma.$queryRaw`
      SELECT "ownerId" FROM "EagleAsset"
      WHERE "libraryMode" = 'PHOTO' AND "purgeAfter" IS NULL AND "deletedAt" IS NOT NULL
      GROUP BY 1`;
    let progressed = false;
    for (const { ownerId } of owners) {
      for (;;) {
        // A statement locks at most BATCH asset rows, whatever the library size.
        const [row] = await prisma.$transaction((tx) =>
          tx.$queryRaw(
            purgeBatchSql({
              ownerId,
              libraryMode: 'PHOTO',
              includePrivate: true,
              purgeAfter: new Date(Date.now() + delayMs),
              limit: BATCH,
            }),
          ),
        );
        if (!row?.affectedAssetCount) break;
        scheduled += row.affectedAssetCount;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  // An asset scheduled earlier whose purge job is gone, or was written for an older media
  // revision, would wait forever. The same statement schedules it again for its current revision.
  let recovered = 0;
  for (let round = 0; ; round++) {
    const stuck = await prisma.$queryRaw`
      SELECT asset.id, asset."ownerId" AS "ownerId" FROM "EagleAsset" asset
      WHERE asset."libraryMode" = 'PHOTO' AND asset."deletedAt" IS NOT NULL AND asset."purgeAfter" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "EagleMediaJob" job
          WHERE job."assetId" = asset.id AND job."ownerId" = asset."ownerId"
            AND job."libraryMode" = asset."libraryMode" AND job.kind = 'PURGE_ASSET'
            AND job."assetRevision" = asset."mediaRevision" AND job.status IN ('PENDING', 'PROCESSING', 'FAILED'))
      ORDER BY asset.id LIMIT ${BATCH}`;
    if (!stuck.length) break;
    if (round >= 20)
      throw new Error(`${stuck.length} photo assets could not be scheduled for purge`);
    for (const [ownerId, assets] of Map.groupBy(stuck, (row) => row.ownerId)) {
      const [row] = await prisma.$transaction((tx) =>
        tx.$queryRaw(
          purgeBatchSql({
            ownerId,
            libraryMode: 'PHOTO',
            includePrivate: true,
            purgeAfter: new Date(Date.now() + delayMs),
            limit: BATCH,
            assetIds: assets.map((asset) => asset.id),
          }),
        ),
      );
      recovered += row?.affectedAssetCount ?? 0;
    }
  }
  return { trashed, scheduled, recovered };
}

/** Deletes the photo rows left in tables the material library shares. Returns what remains. */
export async function deleteRemainingPhotoRows(prisma) {
  let deleted = 0;
  for (let pass = 0; pass < 10; pass++) {
    const tables = (
      await prisma.$queryRaw`
        SELECT c.relname::text AS name FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'libraryMode' AND NOT a.attisdropped
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT (c.relname = ANY(${PHOTO_ONLY_TABLES}::text[]))`
    ).map((row) => row.name);
    let progressed = false;
    for (const table of tables) {
      // A pending receipt is the worker's instruction to delete objects: deleting it would
      // leak the files. The worker removes receipts itself once the objects are gone.
      if (table === 'EagleObjectDeletion') continue;
      for (;;) {
        // Rows another transaction holds are skipped and met again on a later pass.
        const removed = await prisma.$queryRawUnsafe(`
          WITH batch AS (
            SELECT ctid FROM ${identifier(table)} WHERE "libraryMode" = 'PHOTO'
            LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
          )
          DELETE FROM ${identifier(table)} AS row USING batch WHERE row.ctid = batch.ctid RETURNING 1`);
        if (!removed.length) break;
        deleted += removed.length;
        progressed = true;
      }
    }
    for (;;) {
      // "Send to material" operations belong to the removed feature, whichever mode stored them.
      const removed = await prisma.$queryRaw`
        WITH batch AS (
          SELECT ctid FROM "EagleAssetOperation" WHERE kind = 'SEND' LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
        )
        DELETE FROM "EagleAssetOperation" AS row USING batch WHERE row.ctid = batch.ctid RETURNING 1`;
      if (!removed.length) break;
      deleted += removed.length;
      progressed = true;
    }
    if (!progressed) break;
  }
  const remaining = (await readInventory(prisma)).shared;
  return { deleted, remaining };
}

/**
 * Functions whose body still reads a photo-only table; they fail on every call once it is gone.
 * The photo-only functions are left out: they go together with the tables they read.
 */
export async function functionsReadingPhotoTables(prisma) {
  return (
    await prisma.$queryRaw`
    SELECT p.proname::text AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND NOT (p.proname = ANY(${PHOTO_ONLY_FUNCTIONS}::text[]))
      AND p.prosrc ~ '"EaglePhoto[A-Za-z]+"|"EagleLibraryTransfer"|"EagleAssetTransferFacts"'`
  ).map((row) => row.name);
}

/** Removes the photo-only schema objects. Idempotent: each statement tolerates a missing object. */
export async function dropPhotoSchema(prisma) {
  // The retirement migration rewrote the change-notification trigger. If any other function
  // still reads a photo-only table, dropping the tables would break every write that calls it.
  const readers = await functionsReadingPhotoTables(prisma);
  if (readers.length)
    throw new Error(
      `Functions still read a photo-only table and would fail once it is dropped: ${readers.join(', ')}`,
    );
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'");
    for (const trigger of PHOTO_ASSET_TRIGGERS)
      await tx.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${identifier(trigger)} ON "EagleAsset"`);
    for (const index of PHOTO_ASSET_INDEXES)
      await tx.$executeRawUnsafe(`DROP INDEX IF EXISTS ${identifier(index)}`);
    // Dropping a table also drops the triggers that call these functions.
    for (const table of PHOTO_ONLY_TABLES)
      await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS ${identifier(table)} CASCADE`);
    for (const fn of PHOTO_ONLY_FUNCTIONS)
      await tx.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${identifier(fn)}()`);
  });
}

/** What still has to be drained by the worker before rows may be deleted. */
export async function pendingWorkerWork(prisma) {
  const [row] = await prisma.$queryRaw`
    SELECT (SELECT count(*)::int FROM "EagleAsset" WHERE "libraryMode" = 'PHOTO') AS assets,
      (SELECT count(*)::int FROM "EagleObjectDeletion" WHERE "libraryMode" = 'PHOTO') AS receipts`;
  return row;
}

/** The end state: no photo row, table, trigger, function or index is left. */
export async function verifyRemoved(prisma) {
  const inventory = await readInventory(prisma);
  const leftovers = await prisma.$queryRaw`
    SELECT c.relname::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY(${PHOTO_ONLY_TABLES}::text[])
    UNION ALL
    SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND t.tgname = ANY(${PHOTO_ASSET_TRIGGERS}::text[]) AND c.relname = 'EagleAsset'
    UNION ALL
    SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = ANY(${PHOTO_ONLY_FUNCTIONS}::text[])
    UNION ALL
    SELECT indexname FROM pg_indexes WHERE indexname = ANY(${PHOTO_ASSET_INDEXES}::text[])`;
  const problems = [
    ...inventory.shared.map((row) => `${row.table}: ${row.photoRows} photo rows`),
    ...leftovers.map((row) => Object.values(row)[0]),
    ...(await functionsReadingPhotoTables(prisma)).map(
      (name) => `function ${name} still reads a photo-only table`,
    ),
  ];
  if (inventory.assets.total || inventory.sendOperations)
    problems.unshift('photo assets or send operations remain');
  return { ok: problems.length === 0, problems, inventory };
}

export function formatInventory(inventory) {
  const lines = [
    `photo assets: ${inventory.assets.total}` +
      ` (already in trash ${inventory.assets.trashed}, scheduled ${inventory.assets.scheduled}, storage handed over ${inventory.assets.transferredOut})`,
    `objects to delete through the worker: ${inventory.objects.originals} originals, ${inventory.objects.renditions} renditions, ${inventory.objects.pyramids} pyramid directories`,
    `pending object-deletion receipts: ${inventory.deletionReceipts}`,
    `leftover "send to material" operations: ${inventory.sendOperations}`,
    `shared tables with photo rows: ${inventory.shared.map((row) => `${row.table}=${row.photoRows}`).join(', ') || 'none'}`,
    `photo-only tables: ${inventory.photoTables.map((table) => `${table.table}=${table.rows}`).join(', ') || 'none'}`,
    `transfer plans: ${inventory.transfers.map((row) => `${row.status}=${row.count}`).join(', ') || 'none'}`,
    `transfer bookkeeping filed under the material mode: ${inventory.transferRowsFiledUnderMaterial}` +
      ' (snapshots of photo sources made by the removed "send to"; removed with the photo library)',
  ];
  return lines.join('\n');
}

/**
 * Runs the removal to the extent the current state allows.
 * Returns `waitingForWorker` when assets are scheduled but the worker has not purged them yet.
 */
export async function applyPhotoRemoval({
  prisma,
  Prisma,
  purgeBatchSql,
  assertOwnedObjectKey,
  wait = false,
  timeoutMs = 60 * 60 * 1000,
  expectAssets,
  purgeDelayMs = 1000,
  log = () => {},
}) {
  const before = await readInventory(prisma);
  assertPhotoTablesArePhotoOnly(before);
  if (expectAssets !== undefined && before.assets.total !== expectAssets)
    throw new Error(
      `The database holds ${before.assets.total} photo assets, not the ${expectAssets} you confirmed from the dry run. Nothing was changed.`,
    );
  if (before.assets.total === 0 && !before.shared.length && !before.photoTables.length)
    return { alreadyDone: true, result: await verifyRemoved(prisma) };
  const transfers = before.photoTables.some((table) => table.table === 'EagleLibraryTransfer')
    ? await registerAbandonedTransferCopies(prisma, Prisma, assertOwnedObjectKey)
    : { plans: 0, registered: 0 };
  log(
    `transfer plans reviewed: ${transfers.plans}, object-deletion receipts registered: ${transfers.registered}`,
  );
  const purge = await schedulePhotoPurge(prisma, purgeBatchSql, { delayMs: purgeDelayMs });
  log(
    `photo assets trashed: ${purge.trashed}, purges scheduled: ${purge.scheduled}, scheduled again after a lost purge: ${purge.recovered}`,
  );
  const waiting = (work) => ({
    waitingForWorker: true,
    remainingAssets: work.assets,
    remainingReceipts: work.receipts,
    note: 'Purges are queued. Run again with --apply --wait once the worker has drained them.',
  });
  if (wait) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const work = await pendingWorkerWork(prisma);
      if (!work.assets && !work.receipts) break;
      if (Date.now() > deadline) return waiting(work);
      log(
        `waiting for the worker: ${work.assets} photo assets and ${work.receipts} object-deletion receipts left`,
      );
      await delay(2000);
    }
  } else {
    const work = await pendingWorkerWork(prisma);
    if (work.assets || work.receipts) return waiting(work);
  }
  // The worker has deleted the objects: no photo asset and no receipt is left, so the
  // remaining rows can go.
  const rows = await deleteRemainingPhotoRows(prisma);
  log(`rows deleted from shared tables and send operations: ${rows.deleted}`);
  if (rows.remaining.length)
    throw new Error(
      `Photo rows are still locked by other transactions; run again later: ${rows.remaining
        .map((row) => `${row.table}=${row.photoRows}`)
        .join(', ')}`,
    );
  await dropPhotoSchema(prisma);
  const result = await verifyRemoved(prisma);
  if (!result.ok) throw new Error(`Photo data is not fully removed: ${result.problems.join('; ')}`);
  return { done: true, result };
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};

async function main() {
  const applying = flag('--apply');
  if (applying) {
    if (process.env.SEKEREAGLE_REMOVE_PHOTO_DATA !== CONFIRMATION)
      throw new Error(`Refusing to apply: set SEKEREAGLE_REMOVE_PHOTO_DATA=${CONFIRMATION}.`);
    const backup = process.env.SEKEREAGLE_BACKUP_REFERENCE?.trim();
    if (!backup)
      throw new Error(
        'Refusing to apply: this cannot be undone. Take a database dump and an object backup first and set SEKEREAGLE_BACKUP_REFERENCE to where they are.',
      );
    console.log(`backup referenced by the operator: ${backup}`);
  }
  const expect = value('--expect-assets');
  if (expect !== undefined && !/^\d+$/.test(expect))
    throw new Error('--expect-assets needs the photo asset count printed by the dry run');
  const timeout = value('--timeout-minutes');
  if (timeout !== undefined && !/^\d+$/.test(timeout))
    throw new Error('--timeout-minutes must be a whole number');
  const runtime = await loadRuntime();
  try {
    const target = {
      databaseUrl: process.env.DATABASE_URL ?? '',
      s3Endpoint: process.env.S3_ENDPOINT ?? '',
      s3Bucket: process.env.S3_BUCKET ?? '',
    };
    runtime.assertSafeRuntimeTarget(target);
    console.log(`target: ${runtime.describeRuntimeTarget(target)}`);
    console.log(
      `\nPhoto library data in this database:\n${formatInventory(await readInventory(runtime.prisma))}\n`,
    );
    if (!applying) {
      console.log(
        'Dry run: nothing was changed. To remove it, take a database dump and an object backup, then run with --apply --expect-assets <photo asset count> after setting\n' +
          `  SEKEREAGLE_REMOVE_PHOTO_DATA=${CONFIRMATION}\n  SEKEREAGLE_BACKUP_REFERENCE=<backup location>`,
      );
      return;
    }
    const outcome = await applyPhotoRemoval({
      ...runtime,
      wait: flag('--wait'),
      timeoutMs: Number(timeout ?? 60) * 60 * 1000,
      expectAssets: expect === undefined ? undefined : Number(expect),
      log: (message) => console.log(message),
    });
    if (outcome.alreadyDone) console.log('The photo library is already removed; nothing to do.');
    else if (outcome.waitingForWorker)
      console.log(
        `${outcome.note} (${outcome.remainingAssets} photo assets, ${outcome.remainingReceipts} object-deletion receipts left)`,
      );
    else
      console.log(
        'The photo library is removed. No photo row, object reference or schema object is left.',
      );
  } finally {
    await runtime.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(`remove-photo-data: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
