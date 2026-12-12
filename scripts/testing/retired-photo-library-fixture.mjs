/**
 * A throwaway database that still holds photo-library data, the state of a real installation
 * between the deploy and the cleanup: every migration is applied, the last one finds photo rows
 * and therefore keeps the photo-only tables.
 *
 * The rows are synthetic and fixed. Owner A has a material library and a photo library,
 * owner B only a material library; both material libraries must survive a cleanup untouched.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PHOTO_ONLY_TABLES } from '../cleanup/remove-photo-data.mjs';

export const RETIRE_MIGRATION = '20261211200000_retire_photo_library';
export const OWNER = '10000000-0000-4000-8000-000000000001';
export const OTHER_OWNER = '20000000-0000-4000-8000-000000000002';
export const MATERIAL = '10000000-0000-4000-8000-000000000011';
export const OTHER_MATERIAL = '20000000-0000-4000-8000-000000000021';
export const PHOTO = '10000000-0000-4000-8000-000000000031';
export const TRASHED_PHOTO = '10000000-0000-4000-8000-000000000032';
export const HANDED_OVER_PHOTO = '10000000-0000-4000-8000-000000000033';
export const TRANSFER_TARGET = '10000000-0000-4000-8000-000000000041';
export const PHOTO_KEYS = [
  `users/${OWNER}/assets/${PHOTO}/original`,
  `users/${OWNER}/assets/${PHOTO}/renditions/0/attempts/a1/256.webp`,
  `users/${OWNER}/assets/${TRASHED_PHOTO}/original`,
  `users/${OWNER}/assets/${TRASHED_PHOTO}/renditions/0/attempts/a1/512.webp`,
];
/** Pyramid directories are stored without the trailing slash; deletion prefixes add it. */
export const PHOTO_PYRAMID_DIRECTORIES = [
  `users/${OWNER}/assets/${PHOTO}/pyramids/0/attempts/a1`,
  `users/${OWNER}/assets/${TRASHED_PHOTO}/pyramids/0/attempts/a1`,
];
export const TRANSFER_KEYS = [
  `users/${OWNER}/assets/${TRANSFER_TARGET}/transfer/r1`,
  `users/${OWNER}/assets/${TRANSFER_TARGET}/transfer/r2`,
];
export const TRANSFER_PREFIX = `users/${OWNER}/assets/${TRANSFER_TARGET}/pyramids/0/attempts/x/`;
export const MATERIAL_KEYS = [
  `users/${OWNER}/assets/${MATERIAL}/original`,
  `users/${OWNER}/assets/${MATERIAL}/renditions/0/attempts/a1/256.webp`,
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.status !== 0)
    throw new Error(`${command} failed: ${result.stderr ?? ''}${result.stdout ?? ''}`);
  return result.stdout?.trim() ?? '';
}

function seedSql() {
  // The last four columns are the lifecycle: deletedAt, purgeAfter, storageTransferredOut,
  // transferredAt. Storage handed over to another asset requires the first two and the last.
  const asset = (id, owner, mode, key, lifecycle = 'NULL,NULL,false,NULL') => `
    ('${id}','${owner}','${mode}','x.jpg','x','x','image/jpeg','jpg',10,'${key}','READY',0,1,now(),${lifecycle})`;
  return `
    INSERT INTO "User" (id,email,"passwordHash","updatedAt") VALUES
      ('${OWNER}','photo-owner@example.invalid','x',now()),
      ('${OTHER_OWNER}','material-only@example.invalid','x',now());
    INSERT INTO "EagleAsset" (id,"ownerId","libraryMode","originalName","displayName","normalizedDisplayName",
      "mimeType",format,"byteSize","originalObjectKey","lifecycleStatus","mediaRevision","rowVersion","updatedAt","deletedAt","purgeAfter","storageTransferredOut","transferredAt") VALUES
      ${asset(MATERIAL, OWNER, 'MATERIAL', `users/${OWNER}/assets/${MATERIAL}/original`)},
      ${asset(OTHER_MATERIAL, OTHER_OWNER, 'MATERIAL', `users/${OTHER_OWNER}/assets/${OTHER_MATERIAL}/original`)},
      ${asset(PHOTO, OWNER, 'PHOTO', PHOTO_KEYS[0])},
      ${asset(TRASHED_PHOTO, OWNER, 'PHOTO', PHOTO_KEYS[2], 'now(),NULL,false,NULL')},
      ${asset(HANDED_OVER_PHOTO, OWNER, 'PHOTO', `users/${OWNER}/assets/${HANDED_OVER_PHOTO}/original`, 'now(),now(),true,now()')};

    INSERT INTO "EagleAssetRendition" (id,"ownerId","libraryMode","assetId",kind,revision,"storageKey","mimeType","byteSize","updatedAt") VALUES
      ('r-m','${OWNER}','MATERIAL','${MATERIAL}','THUMBNAIL',0,'${MATERIAL_KEYS[1]}','image/webp',1,now()),
      ('r-p1','${OWNER}','PHOTO','${PHOTO}','THUMBNAIL',0,'${PHOTO_KEYS[1]}','image/webp',1,now()),
      ('r-p2','${OWNER}','PHOTO','${TRASHED_PHOTO}','PREVIEW',0,'${PHOTO_KEYS[3]}','image/webp',1,now());
    INSERT INTO "EagleImagePyramid" (id,"ownerId","libraryMode","assetId",revision,"processorVersion","storagePrefix",width,height,"maxLevel","updatedAt") VALUES
      ('y-m','${OWNER}','MATERIAL','${MATERIAL}',0,'v','users/${OWNER}/assets/${MATERIAL}/pyramids/0/attempts/a1',100,100,1,now()),
      ('y-p1','${OWNER}','PHOTO','${PHOTO}',0,'v','${PHOTO_PYRAMID_DIRECTORIES[0]}',100,100,1,now()),
      ('y-p2','${OWNER}','PHOTO','${TRASHED_PHOTO}',0,'v','${PHOTO_PYRAMID_DIRECTORIES[1]}',100,100,1,now());
    INSERT INTO "EagleAssetAnnotation" ("ownerId","libraryMode","assetId",description,"sourceUrl","updatedAt") VALUES
      ('${OWNER}','MATERIAL','${MATERIAL}','kept',NULL,now()),
      ('${OWNER}','PHOTO','${PHOTO}','gone',NULL,now());
    INSERT INTO "EagleManualTag" (id,"ownerId","libraryMode",name,"normalizedName","updatedAt") VALUES
      ('tag-m','${OWNER}','MATERIAL','素材','素材',now()),
      ('tag-p','${OWNER}','PHOTO','旅拍','旅拍',now());
    INSERT INTO "EagleAssetManualTag" ("ownerId","libraryMode","assetId","tagId") VALUES
      ('${OWNER}','MATERIAL','${MATERIAL}','tag-m'),
      ('${OWNER}','PHOTO','${PHOTO}','tag-p');
    INSERT INTO "EagleSmartFolder" (id,"ownerId","libraryMode",name,"normalizedName","queryJson","updatedAt") VALUES
      ('sf-m','${OWNER}','MATERIAL','素材夹','素材夹','{}',now()),
      ('sf-p','${OWNER}','PHOTO','照片夹','照片夹','{}',now());
    INSERT INTO "EagleMediaJob" (id,"ownerId","libraryMode","assetId",kind,lane,"assetRevision","processorVersion",status,"updatedAt") VALUES
      ('j-m','${OWNER}','MATERIAL','${MATERIAL}','GENERATE_THUMBNAIL','BACKGROUND',0,'v','COMPLETED',now()),
      ('j-p-thumb','${OWNER}','PHOTO','${PHOTO}','GENERATE_THUMBNAIL','BACKGROUND',0,'v','PENDING',now()),
      ('j-p-face','${OWNER}','PHOTO','${PHOTO}','ANALYZE_PHOTO_FACES','INTERACTIVE',0,'v','PENDING',now());
    INSERT INTO "EaglePrivacyPreference" ("ownerId","libraryMode","updatedAt") VALUES ('${OWNER}','PHOTO',now());
    INSERT INTO "EagleTaskPolicy" ("ownerId","libraryMode",family,"updatedAt") VALUES ('${OWNER}','PHOTO','FACES',now());
    INSERT INTO "EagleProcessingSetting" ("ownerId","libraryMode","updatedAt") VALUES ('${OWNER}','PHOTO',now());
    INSERT INTO "UploadSession" (id,"originalName","mimeType",size,"objectKey","multipartUploadId","uploaderId","libraryMode","eagleAssetId","updatedAt") VALUES
      ('u-p','p.jpg','image/jpeg',10,'${PHOTO_KEYS[0]}','mu','${OWNER}','PHOTO','${PHOTO}',now());
    INSERT INTO "EagleAssetOperation" (id,"ownerId","libraryMode",kind,"inputIds","authVersion","updatedAt") VALUES
      ('op-photo','${OWNER}','PHOTO','TRASH',ARRAY['${PHOTO}'],0,now()),
      ('op-send','${OWNER}','MATERIAL','SEND',ARRAY['${TRASHED_PHOTO}'],0,now()),
      ('op-material','${OWNER}','MATERIAL','TRASH',ARRAY['${MATERIAL}'],0,now());
    INSERT INTO "EagleAssetOperationItem" (id,"operationId","ownerId","libraryMode",ordinal,"assetIds",snapshots,weight,"updatedAt") VALUES
      ('oi-photo','op-photo','${OWNER}','PHOTO',0,ARRAY['${PHOTO}'],'[]',1,now()),
      ('oi-send','op-send','${OWNER}','MATERIAL',0,ARRAY['${TRASHED_PHOTO}'],'[]',1,now()),
      ('oi-material','op-material','${OWNER}','MATERIAL',0,ARRAY['${MATERIAL}'],'[]',1,now());

    INSERT INTO "EaglePhotoMetadata" ("assetId","ownerId","assetRevision","processorVersion") VALUES
      ('${PHOTO}','${OWNER}',0,'v'), ('${TRASHED_PHOTO}','${OWNER}',0,'v');
    INSERT INTO "EaglePhotoPerson" (id,"ownerId","modelVersion",name,"updatedAt") VALUES
      ('person-1','${OWNER}','v','Mom',now());
    INSERT INTO "EaglePhotoFace" (id,"ownerId","assetId","assetRevision","modelVersion","personId",confidence) VALUES
      ('face-1','${OWNER}','${PHOTO}',0,'v','person-1',0.9);
    INSERT INTO "EaglePhotoGroup" (id,"ownerId",kind,"sourceKey","bestAssetId") VALUES
      ('group-1','${OWNER}','BURST','k','${PHOTO}');
    INSERT INTO "EaglePhotoGroupMember" ("ownerId","groupId","assetId") VALUES ('${OWNER}','group-1','${PHOTO}');
    INSERT INTO "EaglePhotoAgentTask" (id,"ownerId",kind,scope) VALUES ('task-1','${OWNER}','CITY','{}');
    INSERT INTO "EaglePhotoAgentEvent" (id,"ownerId","taskId",actor,action,details) VALUES
      ('event-1','${OWNER}','task-1','AGENT','PROPOSED','{}');
    INSERT INTO "EaglePhotoAgentSuggestion" (id,"ownerId","taskId","assetId","assetRevision","assetRowVersion",kind,value,evidence,rationale) VALUES
      ('sug-1','${OWNER}','task-1','${PHOTO}',0,1,'CITY','{}','[]','because');
    -- EaglePhotoMapState for the owner was written by the photo triggers on the asset inserts.
    -- The retired "send to material" filed a copy's facts under the copy's own mode: the second
    -- row is a material row in a photo-named table and must not stop the cleanup.
    INSERT INTO "EagleAssetTransferFacts" ("ownerId","libraryMode","assetId","assetRevision","schemaVersion") VALUES
      ('${OWNER}','PHOTO','${HANDED_OVER_PHOTO}',0,1),
      ('${OWNER}','MATERIAL','${MATERIAL}',0,1);
    INSERT INTO "EagleLibraryTransfer" (id,"ownerId","sourceMode","targetMode","sourceIds",plan,status,"updatedAt") VALUES
      ('transfer-1','${OWNER}','PHOTO','MATERIAL',ARRAY['${TRASHED_PHOTO}'],
        '[{"storageAction":"HANDOFF","targetKey":"users/${OWNER}/assets/${TRANSFER_TARGET}/original","targetId":"${TRANSFER_TARGET}"},
          {"targetKey":"${TRANSFER_KEYS[0]}","targetId":"${TRANSFER_TARGET}",
           "renditions":[{"targetKey":"${TRANSFER_KEYS[1]}"}],
           "pyramid":{"targetPrefix":"${TRANSFER_PREFIX}"}}]',
        'PENDING',now());
  `;
}

/**
 * Digests every material row of every shared table that carries a library mode. Left out:
 * photo-only tables (dropped by the cleanup), object-deletion receipts (work orders the cleanup
 * hands to the worker, not user data) and the operations of the removed "send to material"
 * feature (stored under the material mode and removed on purpose; asserted separately).
 */
export async function materialDigest(prisma) {
  const tables = (
    await prisma.$queryRaw`SELECT table_name::text AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'libraryMode' ORDER BY 1`
  )
    .map((row) => row.name)
    .filter((name) => !PHOTO_ONLY_TABLES.includes(name) && name !== 'EagleObjectDeletion');
  const parts = [];
  for (const table of tables) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) throw new Error(`Unexpected table name ${table}`);
    const notSend =
      table === 'EagleAssetOperation'
        ? ` AND t.kind <> 'SEND'`
        : table === 'EagleAssetOperationItem'
          ? ` AND NOT EXISTS (SELECT 1 FROM "EagleAssetOperation" o WHERE o.id = t."operationId" AND o.kind = 'SEND')`
          : '';
    const [row] = await prisma.$queryRawUnsafe(
      `SELECT coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), 'empty') AS digest
       FROM "${table}" t WHERE t."libraryMode" = 'MATERIAL'${notSend}`,
    );
    parts.push(`${table}=${row.digest}`);
  }
  const [users] =
    await prisma.$queryRaw`SELECT md5(string_agg(u::text, '|' ORDER BY u.id)) AS digest FROM "User" u`;
  parts.push(`User=${users.digest}`);
  return parts.join('\n');
}

export async function photoSchemaState(prisma) {
  return prisma.$queryRaw`
    SELECT 'table:' || c.relname::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND (c.relname LIKE 'EaglePhoto%' OR c.relname IN ('EagleLibraryTransfer', 'EagleAssetTransferFacts'))
    UNION ALL
    SELECT 'trigger:' || c.relname || '.' || t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND t.tgname ~ 'photo'
    UNION ALL
    SELECT 'function:' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN
      ('invalidate_photo_location_revision', 'mark_photo_map_dirty', 'assign_photo_agent_number', 'prevent_photo_agent_event_mutation')
    UNION ALL
    -- A function that still reads a photo-only table fails on every call once the table is gone.
    -- The photo-only functions are left out: they are dropped together with those tables.
    SELECT 'function-reads-photo-table:' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname NOT IN
      ('invalidate_photo_location_revision', 'mark_photo_map_dirty', 'assign_photo_agent_number', 'prevent_photo_agent_event_mutation')
      AND p.prosrc ~ '"EaglePhoto[A-Za-z]+"|"EagleLibraryTransfer"|"EagleAssetTransferFacts"'
    UNION ALL
    SELECT 'index:' || indexname FROM pg_indexes WHERE indexname LIKE 'EagleAsset_photo_%'
    ORDER BY 1`;
}

/**
 * Runs the change-notification trigger on a shared table for insert, update and delete.
 * The trigger function builds its query when it runs, so only a real write proves that
 * it no longer reads a table that has been dropped. Leaves no row behind.
 */
export async function writeNotifiedSharedTable(prisma) {
  await prisma.$executeRaw`
    INSERT INTO "User" (id,email,"passwordHash","updatedAt") VALUES
      (${OWNER},'photo-owner@example.invalid','x',now()) ON CONFLICT (id) DO NOTHING`;
  const tag = `tag-write-probe-${randomUUID()}`;
  await prisma.$executeRaw`
    INSERT INTO "EagleManualTag" (id,"ownerId","libraryMode",name,"normalizedName","updatedAt")
    VALUES (${tag},${OWNER},'MATERIAL','写入探针','写入探针',now())`;
  await prisma.$executeRaw`
    UPDATE "EagleManualTag" SET name = name || '!' WHERE id = ${tag}`;
  await prisma.$executeRaw`DELETE FROM "EagleManualTag" WHERE id = ${tag}`;
}

export async function createRetiredPhotoLibraryDatabase({ empty = false } = {}) {
  const name = `sekereagle-retired-photo-test-${randomUUID()}`;
  const temp = mkdtempSync(join(tmpdir(), 'sekereagle-retired-photo-'));
  let started = false;
  try {
    run('docker', [
      'run',
      '--detach',
      '--rm',
      '--name',
      name,
      '--publish',
      '127.0.0.1::5432',
      '--tmpfs',
      '/var/lib/postgresql/data:rw',
      '--env',
      'POSTGRES_HOST_AUTH_METHOD=trust',
      '--env',
      'POSTGRES_USER=sekereagle_test',
      '--env',
      'POSTGRES_DB=sekereagle_test',
      'pgvector/pgvector:0.8.6-pg16',
    ]);
    started = true;
    const port = run('docker', ['port', name, '5432']).split(':').at(-1);
    const databaseUrl = `postgresql://sekereagle_test@127.0.0.1:${port}/sekereagle_test`;
    for (let attempt = 0; ; attempt++) {
      const ready = spawnSync(
        'docker',
        [
          'exec',
          name,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'sekereagle_test',
          '-d',
          'sekereagle_test',
        ],
        { encoding: 'utf8' },
      );
      if (ready.status === 0) break;
      if (attempt === 99) throw new Error('Test database did not become ready');
    }
    const schema = join(temp, 'schema.prisma');
    cpSync('apps/api/prisma/schema.prisma', schema);
    const migrations = join(temp, 'migrations');
    mkdirSync(migrations);
    const copyMigrations = (includeRetire) => {
      for (const entry of readdirSync('apps/api/prisma/migrations'))
        if (
          entry === 'migration_lock.toml' ||
          entry < RETIRE_MIGRATION ||
          (includeRetire && entry === RETIRE_MIGRATION)
        )
          cpSync(join('apps/api/prisma/migrations', entry), join(migrations, entry), {
            recursive: true,
          });
    };
    const migrate = () =>
      run(
        process.execPath,
        ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', schema],
        { env: { ...process.env, DATABASE_URL: databaseUrl } },
      );
    // The state before the deploy: old schema, photo data present.
    copyMigrations(false);
    migrate();
    const base = new URL(databaseUrl);
    const sql = (query) =>
      run(
        'docker',
        [
          'exec',
          '-i',
          name,
          'psql',
          '-U',
          'sekereagle_test',
          '-d',
          'sekereagle_test',
          '-X',
          '-A',
          '-t',
          '-v',
          'ON_ERROR_STOP=1',
        ],
        { input: query },
      );
    // `empty` is a fresh installation: nothing to seed, so the last migration drops the tables.
    if (!empty) sql(seedSql());
    // The deploy: the last migration runs against a database that still holds photo rows.
    copyMigrations(true);
    migrate();
    return { name, databaseUrl: base.href, sql, stop };
  } catch (error) {
    if (started) run('docker', ['stop', name], { stdio: 'ignore' });
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  function stop() {
    run('docker', ['stop', name]);
    rmSync(temp, { recursive: true, force: true });
  }
}
