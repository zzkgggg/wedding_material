import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { LIBRARY_MODES } from '@sekereagle/library-core';
import { libraryIsRunningSql, taskPolicySnapshotSql } from './task-policy-snapshot';

test('the policy snapshot covers every mode the enum carries and retires all but the running ones', () => {
  const snapshot = taskPolicySnapshotSql();
  // Rows come from the type, not from a list in code: a mode that is only being cleaned up
  // still gets its purges and nothing else.
  assert.match(snapshot.sql, /enum_range\(NULL::"LibraryMode"\)/);
  assert.match(
    snapshot.sql,
    /NOT \(modes\.mode=ANY\([$?]\d*::"LibraryMode"\[\]\)\) AS "purgeOnly"/,
  );
  assert.deepEqual(snapshot.values.filter(Array.isArray), [[...LIBRARY_MODES]]);
});

test('queues selected without the snapshot share the one list of running modes', () => {
  const running = libraryIsRunningSql(Prisma.sql`b`);
  assert.match(running.sql, /^b\."libraryMode"=ANY\([$?]\d*::"LibraryMode"\[\]\)$/);
  assert.deepEqual(running.values, [[...LIBRARY_MODES]]);
});
