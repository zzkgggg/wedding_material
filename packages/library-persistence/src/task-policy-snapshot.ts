import { LIBRARY_MODES } from '@sekereagle/library-core';
import { Prisma } from '@prisma/client';
import { backgroundScheduleSql } from './background-schedule';

/** The libraries the product runs. Every other value of the mode enum belongs to a retired one. */
const runningModes = () => Prisma.sql`${[...LIBRARY_MODES]}::"LibraryMode"[]`;

/**
 * For queues selected straight from their own table, without the snapshot. A retired library's
 * rows stay untouched there until the cleanup removes them.
 */
export function libraryIsRunningSql(alias: Prisma.Sql) {
  return Prisma.sql`${alias}."libraryMode"=ANY(${runningModes()})`;
}

/** Statement-local facts: evaluate tiny policies per scope, never once per queued job. */
// A row exists for every value the mode enum still carries. `purgeOnly` marks a retired library:
// the worker does nothing for it except the purges that remove its data, so the operator's
// cleanup tool can hand its assets to the worker like the clear-trash command does.
export function taskPolicySnapshotSql() {
  return Prisma.sql`task_policy_snapshot AS MATERIALIZED (
    SELECT owner.id AS "ownerId", modes.mode AS "libraryMode",
      ${backgroundScheduleSql(Prisma.sql`owner.id`, Prisma.sql`modes.mode`)} AS "inSchedule",
      ARRAY(SELECT policy.family FROM "EagleTaskPolicy" policy WHERE policy."ownerId"=owner.id AND policy."libraryMode"=modes.mode AND policy.paused) AS paused,
      NOT (modes.mode=ANY(${runningModes()})) AS "purgeOnly"
    FROM "User" owner CROSS JOIN (SELECT unnest(enum_range(NULL::"LibraryMode")) AS mode) modes(mode)
  )`;
}
