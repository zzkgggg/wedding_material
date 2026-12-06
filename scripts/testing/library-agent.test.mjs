import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { LibraryCommandRegistry } from '../../apps/api/dist/eagle/eagle-library-command.js';
import { LibraryAgentService } from '../../apps/api/dist/eagle/agent/library-agent.service.js';
import { LibraryAgentRequestKindRegistry } from '../../apps/api/dist/eagle/agent/library-agent-request-kind.js';
import { registerLibraryAgentCommands } from '../../apps/api/dist/eagle/agent/library-agent-commands.js';
import { observePrismaAdapter } from './database-query-probe.mjs';

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL ?? '',
  s3Endpoint: process.env.S3_ENDPOINT ?? '',
  s3Bucket: process.env.S3_BUCKET ?? '',
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');
const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
after(() => prisma.$disconnect());

/** A stand-in for a real feature: the only code a kind author writes. */
const ratingKind = {
  kind: 'set_rating',
  label: 'Set rating',
  validate(value) {
    if (
      !value ||
      typeof value !== 'object' ||
      !Number.isInteger(value.rating) ||
      value.rating < 1 ||
      value.rating > 5
    )
      throw new BadRequestException('评分必须是 1 到 5 的整数。');
  },
  async apply(tx, { asset, value }) {
    const before = await tx.eagleAsset.findUniqueOrThrow({
      where: { id: asset.id },
      select: { rating: true },
    });
    await tx.eagleAsset.update({ where: { id: asset.id }, data: { rating: value.rating } });
    return { rating: before.rating };
  },
  async undo(tx, { asset, record }) {
    await tx.eagleAsset.update({ where: { id: asset.id }, data: { rating: record.rating } });
  },
};
const noteOnlyKind = {
  kind: 'note_only',
  label: 'Leave a note',
  validate: () => undefined,
  apply: async () => null,
};

async function fixture(kinds = [ratingKind]) {
  const ownerId = randomUUID();
  await prisma.user.create({
    data: { id: ownerId, email: `${ownerId}@example.invalid`, passwordHash: 'test-only' },
  });
  const add = (libraryMode = 'MATERIAL') =>
    prisma.eagleAsset.create({
      data: {
        ownerId,
        libraryMode,
        originalName: 'sample.png',
        displayName: 'sample',
        normalizedDisplayName: 'sample',
        mimeType: 'image/png',
        format: 'png',
        byteSize: 1,
        originalObjectKey: `test/${randomUUID()}`,
        lifecycleStatus: 'READY',
      },
    });
  const registry = new LibraryAgentRequestKindRegistry();
  for (const kind of kinds) registry.register(kind);
  const service = new LibraryAgentService(prisma, registry);
  const commands = new LibraryCommandRegistry();
  registerLibraryAgentCommands(commands, service);
  return { ownerId, add, service, commands, registry };
}

const submit = (f, assetIds, value = { rating: 3 }, kind = 'set_rating', includePrivate = true) =>
  f.service.submitRequest(
    f.ownerId,
    { kind, title: 'Tidy up', items: assetIds.map((assetId) => ({ assetId, value })) },
    includePrivate,
  );
const asset = (id) => prisma.eagleAsset.findUniqueOrThrow({ where: { id } });
const itemsOf = async (f, requestId) => (await f.service.detail(f.ownerId, requestId, true)).items;
/** Newest first, which is how the history endpoint returns it. */
const eventsOf = async (f, requestId) =>
  (await f.service.history(f.ownerId, requestId, { limit: 200 }, true)).items;
/** Drive a command the way the operations process does: admission first, then execution. */
const run = async (f, type, payload, ownerId = f.ownerId, includePrivate = true) => {
  const definition = f.commands.get(type);
  const context = {
    ownerId,
    operationId: randomUUID(),
    libraryMode: 'MATERIAL',
    includePrivate,
    beforePublish: async () => undefined,
  };
  await definition.admit(context, payload, []);
  return definition.execute(context, payload, []);
};
const review = (requestId, itemIds, action = 'ACCEPT') => ({ requestId, itemIds, action });
const isNotFound = (error) => error instanceof NotFoundException;

test('submission freezes the targets and records one history row per item', async () => {
  const f = await fixture();
  const a = await f.add();
  const b = await f.add();
  const photo = await f.add('PHOTO');

  const first = await submit(f, [a.id, b.id]);
  assert.equal(first.number, 1);
  assert.equal(first.count, 2);
  const detail = await f.service.detail(f.ownerId, first.id, true);
  assert.equal(detail.status, 'OPEN');
  assert.equal(detail.kind, 'set_rating');
  assert.deepEqual(
    detail.items.map((item) => [item.number, item.assetId, item.assetRevision, item.status]),
    [
      [1, a.id, 0, 'PENDING'],
      [2, b.id, 0, 'PENDING'],
    ],
  );
  assert.equal(detail.items[0].asset.id, a.id);
  // One statement writes both rows, so no order is defined between them.
  assert.deepEqual(
    (await eventsOf(f, first.id)).map((event) => [event.action, event.actor, event.itemId]).sort(),
    [
      ['SUBMITTED', 'AGENT', detail.items[0].id],
      ['SUBMITTED', 'AGENT', detail.items[1].id],
    ].sort(),
  );

  // Numbers count up per owner and a request is reachable by its number.
  const second = await submit(f, [(await f.add()).id]);
  assert.equal(second.number, 2);
  assert.equal((await f.service.detailByNumber(f.ownerId, 1, true)).id, first.id);
  await assert.rejects(f.service.detailByNumber(f.ownerId, 99, true), isNotFound);

  // The framework never targets another library mode, a foreign asset or the same asset twice.
  await assert.rejects(submit(f, [photo.id]), /一个或多个素材不存在/);
  await assert.rejects(submit(f, [randomUUID()]), isNotFound);
  await assert.rejects(submit(f, [a.id, a.id]), (error) => error instanceof BadRequestException);
});

test('nothing crosses owners, and private assets stay invisible without the grant', async () => {
  const f = await fixture();
  const a = await f.add();
  const secret = await f.add();
  const request = await submit(f, [a.id]);
  const other = await fixture();
  const foreignView = new LibraryAgentService(prisma, other.registry);

  // Another owner sees the same 404 whether the request exists or not.
  for (const attempt of [
    () => foreignView.detail(other.ownerId, request.id, true),
    () => foreignView.history(other.ownerId, request.id, {}, true),
    () => foreignView.cancel(other.ownerId, request.id, true),
    () => foreignView.detailByNumber(other.ownerId, 1, true),
    () =>
      foreignView.submitRequest(
        other.ownerId,
        { kind: 'set_rating', title: 'Steal', items: [{ assetId: a.id, value: { rating: 5 } }] },
        true,
      ),
    () => foreignView.admitCommand(other.ownerId, true, review(request.id, [request.id])),
    () => foreignView.preview(other.ownerId, a.id, true),
  ])
    await assert.rejects(attempt(), isNotFound);
  assert.deepEqual((await foreignView.requests(other.ownerId, {}, true)).items, []);
  assert.equal((await itemsOf(f, request.id))[0].status, 'PENDING');
  assert.equal((await asset(a.id)).rating, null);

  // A caller without the private grant cannot target, list or approve a private asset.
  await prisma.eagleAsset.update({ where: { id: secret.id }, data: { isPrivate: true } });
  await assert.rejects(submit(f, [secret.id], undefined, 'set_rating', false), isNotFound);
  const hidden = await submit(f, [secret.id]);
  const itemId = (await itemsOf(f, hidden.id))[0].id;
  await assert.rejects(f.service.detail(f.ownerId, hidden.id, false), isNotFound);
  await assert.rejects(
    f.service.admitCommand(f.ownerId, false, review(hidden.id, [itemId])),
    isNotFound,
  );
  await assert.rejects(
    run(
      f,
      'LIBRARY_AGENT_REVIEW',
      { requestId: hidden.id, itemId, action: 'ACCEPT' },
      f.ownerId,
      false,
    ),
    isNotFound,
  );
  assert.deepEqual(
    (await f.service.requests(f.ownerId, {}, false)).items.map((row) => row.id),
    [request.id],
  );
  assert.equal((await asset(secret.id)).rating, null);
});

test('an asset revision holds at most one open item, and bad input writes nothing', async () => {
  const f = await fixture();
  const a = await f.add();
  await submit(f, [a.id]);
  await assert.rejects(submit(f, [a.id]), (error) => error instanceof ConflictException);

  await assert.rejects(
    f.service.submitRequest(
      f.ownerId,
      { kind: 'no_such_kind', title: 'x', items: [{ assetId: a.id, value: {} }] },
      true,
    ),
    /未知的申请类型/,
  );
  await assert.rejects(submit(f, [a.id], { rating: 9 }), /第 1 条：评分必须是 1 到 5 的整数/);
  assert.equal(await prisma.libraryAgentRequest.count({ where: { ownerId: f.ownerId } }), 1);
  assert.equal(await prisma.libraryAgentEvent.count({ where: { ownerId: f.ownerId } }), 1);
});

test('approval applies every item, is idempotent, and refuses a changed asset', async () => {
  const f = await fixture();
  const a = await f.add();
  const b = await f.add();
  const untouched = await f.add();
  const request = await submit(f, [a.id, b.id]);
  const [itemA, itemB] = await itemsOf(f, request.id);

  await run(f, 'LIBRARY_AGENT_REVIEW_BATCH', review(request.id, [itemA.id, itemB.id]));
  for (const id of [a.id, b.id]) {
    const changed = await asset(id);
    assert.equal(changed.rating, 3);
    assert.equal(changed.rowVersion, 2);
  }
  assert.deepEqual(
    (await itemsOf(f, request.id)).map((item) => [item.status, item.operation]),
    [
      ['ACCEPTED', { appliedRowVersion: 2, record: { rating: null } }],
      ['ACCEPTED', { appliedRowVersion: 2, record: { rating: null } }],
    ],
  );
  assert.equal(
    (await eventsOf(f, request.id)).filter((event) => event.action === 'EXECUTED').length,
    2,
  );
  assert.equal((await asset(untouched.id)).rating, null);

  // Approving again changes nothing and appends nothing.
  await run(f, 'LIBRARY_AGENT_REVIEW', {
    requestId: request.id,
    itemId: itemA.id,
    action: 'ACCEPT',
  });
  assert.equal((await asset(a.id)).rowVersion, 2);
  assert.equal((await eventsOf(f, request.id)).length, 4);
  // Rejecting an accepted item is refused and leaves a trace.
  await assert.rejects(
    run(f, 'LIBRARY_AGENT_REVIEW', { requestId: request.id, itemId: itemA.id, action: 'REJECT' }),
    /此条目已审核/,
  );
  assert.equal((await eventsOf(f, request.id))[0].action, 'REVIEW_FAILED');

  // A request frozen against the new revision fails once someone else changes the asset.
  const stale = await submit(f, [a.id], { rating: 5 });
  const staleItem = (await itemsOf(f, stale.id))[0];
  await prisma.eagleAsset.update({
    where: { id: a.id },
    data: { rowVersion: { increment: 1 } },
  });
  // The batch reports the failure; the reason is kept on the item and in the history.
  await assert.rejects(
    run(f, 'LIBRARY_AGENT_REVIEW_BATCH', review(stale.id, [staleItem.id])),
    (error) => error instanceof ConflictException,
  );
  const failed = (await itemsOf(f, stale.id))[0];
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.operation.error.includes('发生了变化'), true);
  assert.equal((await eventsOf(f, stale.id))[0].action, 'EXECUTION_FAILED');
  assert.equal((await asset(a.id)).rating, 3);
});

test('undo puts back what apply replaced, and refuses what it cannot reverse safely', async () => {
  const f = await fixture();
  const a = await f.add();
  await prisma.eagleAsset.update({ where: { id: a.id }, data: { rating: 4 } });
  const request = await submit(f, [a.id]);
  const [item] = await itemsOf(f, request.id);
  await run(f, 'LIBRARY_AGENT_REVIEW_BATCH', review(request.id, [item.id]));
  assert.equal((await asset(a.id)).rating, 3);
  assert.deepEqual((await itemsOf(f, request.id))[0].operation, {
    appliedRowVersion: 2,
    record: { rating: 4 },
  });

  await run(f, 'LIBRARY_AGENT_UNDO', { requestId: request.id, itemId: item.id });
  assert.equal((await asset(a.id)).rating, 4);
  assert.equal((await asset(a.id)).rowVersion, 3);
  assert.equal((await itemsOf(f, request.id))[0].status, 'UNDONE');
  assert.equal((await eventsOf(f, request.id))[0].action, 'UNDONE');
  await run(f, 'LIBRARY_AGENT_UNDO', { requestId: request.id, itemId: item.id });
  assert.equal((await eventsOf(f, request.id)).length, 3);
  assert.equal((await asset(a.id)).rowVersion, 3);

  // A kind without undo is refused before anything changes.
  const plain = await fixture([noteOnlyKind]);
  const target = await plain.add();
  const noted = await submit(plain, [target.id], {}, 'note_only');
  const notedItem = (await itemsOf(plain, noted.id))[0];
  await run(plain, 'LIBRARY_AGENT_REVIEW_BATCH', review(noted.id, [notedItem.id]));
  await assert.rejects(
    run(plain, 'LIBRARY_AGENT_UNDO', { requestId: noted.id, itemId: notedItem.id }),
    /不支持撤销/,
  );
  assert.equal((await itemsOf(plain, noted.id))[0].status, 'ACCEPTED');
  assert.equal((await eventsOf(plain, noted.id))[0].action, 'UNDO_FAILED');

  // Once the asset moved on, the recorded reversal is no longer safe.
  const moved = await f.add();
  const second = await submit(f, [moved.id]);
  const [secondItem] = await itemsOf(f, second.id);
  await run(f, 'LIBRARY_AGENT_REVIEW_BATCH', review(second.id, [secondItem.id]));
  await prisma.eagleAsset.update({
    where: { id: moved.id },
    data: { rowVersion: { increment: 1 }, rating: 1 },
  });
  await assert.rejects(
    run(f, 'LIBRARY_AGENT_UNDO', { requestId: second.id, itemId: secondItem.id }),
    /无法安全撤销/,
  );
  assert.equal((await asset(moved.id)).rating, 1);
  assert.equal((await itemsOf(f, second.id))[0].status, 'ACCEPTED');
});

test('rejecting and cancelling close items so the asset can be requested again', async () => {
  const f = await fixture();
  const a = await f.add();
  const b = await f.add();
  const c = await f.add();
  const request = await submit(f, [a.id, b.id]);
  const [itemA, itemB] = await itemsOf(f, request.id);
  await run(f, 'LIBRARY_AGENT_REVIEW_BATCH', review(request.id, [itemA.id], 'REJECT'));
  assert.equal((await itemsOf(f, request.id))[0].status, 'REJECTED');
  assert.equal((await asset(a.id)).rowVersion, 1);
  assert.equal((await eventsOf(f, request.id))[0].action, 'REJECTED');
  await run(f, 'LIBRARY_AGENT_REVIEW_BATCH', review(request.id, [itemA.id], 'REJECT'));

  assert.deepEqual(await f.service.cancel(f.ownerId, request.id, true), {
    id: request.id,
    status: 'CANCELLED',
  });
  assert.deepEqual(
    (await itemsOf(f, request.id)).map((item) => item.status),
    ['REJECTED', 'REJECTED'],
  );
  // The request event and the rejected item are written by one statement, so neither is "first".
  assert.deepEqual(
    (await eventsOf(f, request.id))
      .slice(0, 2)
      .map((event) => event.action)
      .sort(),
    ['CANCELLED', 'REJECTED'],
  );
  assert.equal(itemB.status, 'PENDING');
  // An open item from before the cancel cannot be approved afterwards.
  const later = await submit(f, [c.id]);
  const [laterItem] = await itemsOf(f, later.id);
  await f.service.cancel(f.ownerId, later.id, true);
  await assert.rejects(
    run(f, 'LIBRARY_AGENT_REVIEW', { requestId: later.id, itemId: laterItem.id, action: 'ACCEPT' }),
    /申请已取消/,
  );

  // Closed items no longer occupy their asset.
  const again = await submit(f, [a.id, b.id, c.id]);
  assert.equal(again.count, 3);
  const summary = (await f.service.requests(f.ownerId, {}, true)).items.find(
    (row) => row.id === again.id,
  );
  assert.equal(summary.pendingCount, 3);
  assert.equal(summary.assetCount, 3);
});

test('instructions save with a revision fence per owner', async () => {
  const f = await fixture();
  assert.deepEqual(await f.service.instructions(f.ownerId), {
    instructions: '',
    revision: 0,
    updatedAt: null,
  });
  const saved = await f.service.saveInstructions(f.ownerId, {
    instructions: 'Keep RAW pairs together',
    revision: 0,
  });
  assert.equal(saved.revision, 1);
  const next = await f.service.saveInstructions(f.ownerId, {
    instructions: 'Prefer tags over folders',
    revision: 1,
  });
  assert.equal(next.revision, 2);
  await assert.rejects(
    f.service.saveInstructions(f.ownerId, { instructions: 'stale', revision: 1 }),
    /已在其他页面修改/,
  );
  const other = await fixture();
  assert.equal((await other.service.instructions(other.ownerId)).revision, 0);
  assert.equal(await prisma.libraryAgentPreference.count({ where: { ownerId: f.ownerId } }), 1);
});

test('listing a page and submitting many items keep a constant statement count', async () => {
  const f = await fixture();
  let statements = 0;
  const measured = new PrismaClient({ adapter: observePrismaAdapter(() => statements++) });
  try {
    const service = new LibraryAgentService(measured, f.registry);
    const few = Array.from({ length: 2 }, () => ({ assetId: randomUUID() }));
    const many = Array.from({ length: 200 }, () => ({ assetId: randomUUID() }));
    await Promise.all(
      [...few, ...many].map((row) => f.add().then((created) => (row.assetId = created.id))),
    );
    statements = 0;
    await service.submitRequest(
      f.ownerId,
      {
        kind: 'set_rating',
        title: 'Two',
        items: few.map((row) => ({ assetId: row.assetId, value: { rating: 3 } })),
      },
      true,
    );
    const two = statements;
    statements = 0;
    await service.submitRequest(
      f.ownerId,
      {
        kind: 'set_rating',
        title: 'Two hundred',
        items: many.map((row) => ({ assetId: row.assetId, value: { rating: 3 } })),
      },
      true,
    );
    const twoHundred = statements;
    // Measured: begin, read the assets, owner number lock, owner number, request, items, history, commit.
    assert.equal(two, 8);
    assert.equal(twoHundred, two);
    statements = 0;
    const page = await service.requests(f.ownerId, { limit: 50 }, true);
    assert.equal(page.items.length, 2);
    // Measured: one page reads the requests, their items and one visibility lookup.
    assert.equal(statements, 3);
  } finally {
    await measured.$disconnect();
  }
});
