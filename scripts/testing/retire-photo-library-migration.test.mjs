/**
 * The photo library was retired by one guarded migration. On a database that still holds photo
 * rows it must keep the photo-only tables and only remove what the shared tables carried; on a
 * fresh install nothing photo-specific may remain, and the shared tables must stay writable.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { PHOTO_ONLY_TABLES } from '../cleanup/remove-photo-data.mjs';
import {
  HANDED_OVER_PHOTO,
  PHOTO,
  TRASHED_PHOTO,
  createRetiredPhotoLibraryDatabase,
  photoSchemaState,
  writeNotifiedSharedTable,
} from './retired-photo-library-fixture.mjs';

const kept = (state) => state.map((row) => row.name);
const connect = async (t, databaseUrl) => {
  const prisma = new PrismaClient({ adapter: createPrismaAdapter(databaseUrl) });
  t.after(() => prisma.$disconnect());
  return prisma;
};

test('the migration keeps photo tables that still hold data and strips only the shared asset table', async (t) => {
  const db = await createRetiredPhotoLibraryDatabase();
  t.after(() => db.stop());
  const prisma = await connect(t, db.databaseUrl);
  const state = kept(await photoSchemaState(prisma));
  // Every photo-only table survived with its rows.
  for (const table of PHOTO_ONLY_TABLES) assert.ok(state.includes(`table:${table}`), table);
  const photoAssets =
    await prisma.$queryRaw`SELECT id FROM "EagleAsset" WHERE "libraryMode" = 'PHOTO' ORDER BY id`;
  assert.deepEqual(
    photoAssets.map((row) => row.id),
    [HANDED_OVER_PHOTO, PHOTO, TRASHED_PHOTO].sort(),
  );
  // The shared asset table no longer writes into tables the next cleanup will drop.
  assert.ok(!state.includes('trigger:EagleAsset.photo_location_revision'));
  assert.ok(!state.includes('trigger:EagleAsset.photo_map_dirty'));
  assert.ok(!state.some((name) => name.startsWith('index:')));
  assert.ok(!state.includes('function:invalidate_photo_location_revision'));
  // Whatever the kept tables still depend on stays with them.
  assert.ok(state.includes('trigger:EaglePhotoMetadata.photo_map_dirty'));
  assert.ok(state.includes('trigger:EaglePhotoAgentEvent.photo_agent_event_append_only'));
  for (const fn of [
    'mark_photo_map_dirty',
    'assign_photo_agent_number',
    'prevent_photo_agent_event_mutation',
  ])
    assert.ok(state.includes(`function:${fn}`), fn);
  // No function that outlives the photo tables may still read one.
  assert.ok(!state.some((name) => name.startsWith('function-reads-photo-table:')), state.join());
  await writeNotifiedSharedTable(prisma);
  // A trigger that read a photo table unquoted would have seen none and dropped everything.
  const metadata = await prisma.$queryRaw`SELECT count(*)::int AS n FROM "EaglePhotoMetadata"`;
  assert.equal(metadata[0].n, 2);
});

test('a fresh installation keeps no photo-only object and its shared tables stay writable', async (t) => {
  const db = await createRetiredPhotoLibraryDatabase({ empty: true });
  t.after(() => db.stop());
  const prisma = await connect(t, db.databaseUrl);
  assert.deepEqual(kept(await photoSchemaState(prisma)), []);
  // The change-notification trigger builds its query when it runs: the first real write is
  // where a function that still read a dropped photo table used to fail.
  await writeNotifiedSharedTable(prisma);
  const [row] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM "EagleManualTag"`;
  assert.equal(row.n, 0);
});
