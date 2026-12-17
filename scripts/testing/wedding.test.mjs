import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Buffer } from 'node:buffer';
import { crc32 } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { createPrismaAdapter } from '../../packages/library-persistence/dist/index.js';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { WeddingController } from '../../apps/api/dist/wedding/wedding.controller.js';
import { workflow } from '../../apps/api/dist/wedding/workflow.js';
import { Offline } from '../../apps/api/dist/wedding/providers.js';
import { syncInbox } from '../../apps/api/dist/wedding/sync.js';
import { checkRun, claim } from '../../apps/api/dist/wedding-worker.js';
import { material, ensureActor, saveVersion } from '../../apps/api/dist/wedding/domain.js';

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL,
  s3Endpoint: process.env.S3_ENDPOINT,
  s3Bucket: process.env.S3_BUCKET,
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');

function packet() {
  const data = Buffer.from(
    '# Story to Space · 新人问卷\n\n提交时间（北京时间）\u30002026-12-15 12:13:14\n## 第 01 章\u3000婚礼\n### 01.01\u3000姓名\n- **中文名**\u3000测试\n### 01.02\u3000日期\n- **生日**\u3000RESTRICTED\n',
  );
  const name = Buffer.from('测试.md');
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(2048, 6);
  head.writeUInt32LE(crc32(data), 14);
  head.writeUInt32LE(data.length, 18);
  head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  head.copy(central, 6, 4);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(head.length + name.length + data.length, 16);
  return Buffer.concat([head, name, data, central, name, end]);
}
test('wedding intake batches the metadata diff, fences publication and preserves snapshots', async () => {
  const db = new PrismaClient({
    adapter: createPrismaAdapter(),
    log: [{ emit: 'event', level: 'query' }],
  });
  let queries = [];
  db.$on('query', (e) => queries.push(e.query));
  const id = randomUUID();
  const actor = { kind: 'browser', role: 'ADMIN', sub: id, libraryOwnerId: id, authVersion: 0 };
  const data = packet();
  let downloads = 0,
    puts = 0;
  const storage = {
    async putStream(key, body) {
      puts++;
      for await (const chunk of body) assert.ok(chunk.length);
    },
  };
  const api = new WeddingController(db, storage);
  const files = Array.from({ length: 5 }, (_, i) => ({
    key: 'survey_list/test' + i + '.zip',
    etag: 'v1',
    size: data.length,
    custom_metadata: { id: randomUUID().replaceAll('-', '') },
  }));
  let corruptKey;
  const inbox = {
    list: async (after) => (after ? [] : files),
    async download(o, path) {
      downloads++;
      const bytes = Buffer.from(data);
      if (o.key === corruptKey) bytes[52] ^= 1;
      await writeFile(path, bytes);
    },
  };
  try {
    await db.user.create({
      data: { id, role: 'ADMIN', email: id + '@example.test', passwordHash: 'fixture' },
    });
    const other = randomUUID();
    await assert.rejects(ensureActor(db, id, other, 0));
    const run = await api.sync(actor, {});
    assert.equal((await api.sync(actor, {})).id, run.id);
    const synced = await claim(db, 'sync', false);
    assert.equal(synced.id, run.id);
    assert.equal(await claim(db, 'sync', false), undefined);
    await assert.rejects(checkRun(db, { ...synced, lease: other }));
    let transactions = 0;
    const counted = new Proxy(db, {
      get(target, key) {
        if (key === '$transaction')
          return (...args) => {
            transactions++;
            return target.$transaction(...args);
          };
        return target[key];
      },
    });
    const sync = () =>
      syncInbox(
        counted,
        storage,
        synced,
        (tx) => checkRun(tx, synced),
        async () => {},
        inbox,
      );
    queries = [];
    assert.equal((await sync()).added, 5);
    assert.equal(puts, 5);
    assert.equal(downloads, 5);
    const initial = queries.length;
    assert.equal(transactions, 5);
    queries = [];
    assert.equal((await sync()).skipped, 5);
    assert.equal(queries.length, 1);
    assert.equal(downloads, 5);
    assert.equal(puts, 5);
    process.stdout.write(
      'Wedding batch 5: ' +
        initial +
        ' Prisma query events, ' +
        transactions +
        ' transactions, 5 GET, 5 PUT; unchanged: 1 SQL, 0 GET, 0 PUT\n',
    );
    const rows = await api.surveys(actor, {});
    assert.equal(rows.length, 5);
    await assert.rejects(api.detail({ ...actor, libraryOwnerId: other }, rows[0].id), {
      status: 404,
    });
    await assert.rejects(
      async () => api.create(actor, { name: 'bad', ids: [rows[0].id], ownerId: other }),
      { status: 400 },
    );
    const project = await api.create(actor, {
      name: '一对',
      ids: rows.slice(0, 2).map((s) => s.id),
    });
    const m = await material(db, id, project.id);
    assert.equal(m.evidence.length, 2);
    assert.ok(!JSON.stringify(m.evidence).includes('RESTRICTED'));
    const root = {
      type: 'root',
      id: 'r',
      parentId: null,
      title: '故事',
      content: '',
      purpose: '',
      condition: '',
      stopCondition: '',
      inference: '',
      gap: '',
      priority: 'high',
      origin: 'agent',
      order: 0,
      evidenceIds: ['A1'],
    };
    // Disconnect after the first layer. Recovery must reuse the saved node IDs
    // and never send the private answer on any provider call.
    const provider = { id: 'codex', name: 'Codex', model: '', kind: 'codex', vision: true };
    const base = {
      ...synced,
      projectId: project.id,
      basis: project.basis,
      provider,
      kind: 'GENERATE',
    };
    const requests = [];
    const adapter = {
      async invoke(input) {
        requests.push(input);
        if (requests.length === 2) throw new Offline();
        return {
          P0: [
            {
              title: '话题',
              content: '待确认',
              purpose: '',
              condition: '',
              stopCondition: '',
              inference: '',
              gap: '',
              priority: 'normal',
              evidenceIds: ['A1'],
            },
          ],
        };
      },
    };
    const resume = async () => {
      const saved = await db.weddingRun.findUniqueOrThrow({
        where: { id: synced.id },
        select: { checkpoint: true },
      });
      return workflow(
        db,
        storage,
        { ...base, ...saved },
        adapter,
        () => checkRun(db, base),
        async (stage, checkpoint) => {
          await db.weddingRun.update({
            where: { id: synced.id, lease: synced.lease },
            data: { stage, checkpoint },
          });
        },
      );
    };
    await assert.rejects(resume(), Offline);
    const interrupted = await db.weddingRun.findUniqueOrThrow({ where: { id: synced.id } });
    assert.equal(interrupted.checkpoint.tree.length, 2);
    const { draft } = await resume();
    assert.equal(requests.length, 5);
    assert.equal(draft.tree[1].id, interrupted.checkpoint.tree[1].id);
    assert.deepEqual(
      draft.tree.map((n) => n.type),
      ['root', 'topic', 'story', 'question', 'followup'],
    );
    assert.ok(!JSON.stringify([requests, draft, interrupted.checkpoint]).includes('RESTRICTED'));
    const save = () =>
      db.$transaction((tx) =>
        saveVersion(
          tx,
          { ...synced, projectId: project.id, basis: project.basis },
          { tree: [root], evidence: m.evidence },
        ),
      );
    await save();
    await assert.rejects(save(), { status: 409 });
    const suggestion = await db.weddingRun.create({
      data: {
        ownerId: id,
        actorId: id,
        authVersion: 0,
        projectId: project.id,
        basis: project.basis,
        baseVersion: 1,
        kind: 'DISCUSS',
        nodeId: root.id,
        provider,
        state: 'DONE',
        result: {
          mode: 'edit',
          reply: '改写',
          order: -1,
          nodes: [{ ...root, title: '建议' }],
        },
      },
    });
    await api.edit(actor, root.id, {
      projectId: project.id,
      version: 1,
      title: '手动修订',
      content: '',
      purpose: '',
      condition: '',
      stopCondition: '',
    });
    await assert.rejects(api.apply(actor, suggestion.id), { status: 409 });
    assert.equal((await api.outline(actor, project.id)).outline.tree[0].title, '手动修订');
    const stranger = { ...actor, libraryOwnerId: other };
    const note = await api.addNote({ ...actor, username: 'planner' }, project.id, {
      anchor: 'r',
      projectId: project.id,
      version: 2,
      body: 'INTERNAL NOTE',
    });
    await assert.rejects(api.notes(stranger, project.id), { status: 404 });
    await assert.rejects(api.updateNote(stranger, note.id, { revision: 1, resolved: true }), {
      status: 404,
    });
    await api.updateNote(actor, note.id, { revision: 1, resolved: true });
    await assert.rejects(api.updateNote(actor, note.id, { revision: 1, body: 'stale' }), {
      status: 409,
    });
    const info = await api.inputs(actor, project.id);
    assert.equal(info.facts, 4);
    assert.equal(info.internal, 2);
    const entries = info.options.map((o) => ({
      ...o.consent,
      ai: true,
      common: true,
      design: true,
      display: true,
    }));
    assert.ok(info.options.every((o) => !o.consent.display && !o.consent.design));
    const mat = await material(db, id, project.id, true);
    assert.ok(!JSON.stringify(mat.evidence).includes('INTERNAL NOTE'));
    assert.ok(
      mat.evidence
        .filter((e) => e.text === 'RESTRICTED')
        .every((e) => !e.uses.common && !e.uses.display),
    );
    const job = await api.generate(actor, project.id, {
      version: 2,
      workflow: 'interview-v2',
      confirmedBasis: info.project.basis,
      provider,
    });
    assert.equal(job.workflow, 'interview-v2');
    await api.authorize(actor, project.id, {
      entries: entries.map((e) => ({ ...e, ai: false, common: false })),
      basis: info.project.basis,
    });
    const limited = await api.inputs(actor, project.id);
    assert.equal(limited.facts, 0);
    const unchanged = await api.authorize(actor, project.id, {
      entries,
      basis: limited.project.basis,
    });
    assert.equal(unchanged.facts, 0);
    assert.equal((await api.status(actor, job.id)).state, 'FAILED');
    await assert.rejects(api.retry(actor, job.id), { status: 409 });
    await db.weddingAnnotation.deleteMany({ where: { projectId: project.id } });

    const changed = files[0];
    changed.etag = 'v2';
    assert.equal((await sync()).changed, 1);
    assert.equal(downloads, 6);
    assert.equal(await db.weddingSnapshot.count({ where: { survey: { ownerId: id } } }), 6);
    // A damaged ZIP does not publish a partial revision or prevent the next valid file.
    corruptKey = files[1].key;
    files[1].etag = files[2].etag = 'v3';
    const partial = await sync();
    assert.equal(partial.changed, 1);
    assert.equal(partial.failures.length, 1);
    assert.equal(partial.failures[0].key, corruptKey);
    const retryKey = corruptKey;
    corruptKey = undefined;
    const retry = await syncInbox(
      counted,
      storage,
      { ...synced, message: retryKey },
      (tx) => checkRun(tx, synced),
      async () => {},
      inbox,
    );
    assert.deepEqual(retry, { added: 0, changed: 1, skipped: 0, failures: [] });
    assert.equal(downloads, 9);
    assert.equal(puts, 8);
    // Never silently move a different person's answers into an existing project.
    files[0].custom_metadata.id = randomUUID().replaceAll('-', '');
    const conflict = await sync();
    assert.equal(conflict.failures.length, 1);
    assert.equal(downloads, 9);
    await db.weddingRun.update({ where: { id: run.id }, data: { expiresAt: new Date(0) } });
    const next = await claim(db, 'sync', false);
    assert.notEqual(next.lease, synced.lease);
    await assert.rejects(checkRun(db, synced));
  } finally {
    await db.weddingRun.deleteMany({ where: { ownerId: id } });
    await db.weddingOutline.deleteMany({ where: { project: { ownerId: id } } });
    await db.weddingSnapshot.deleteMany({ where: { survey: { ownerId: id } } });
    await db.weddingQuestionnaire.deleteMany({ where: { ownerId: id } });
    await db.weddingProject.deleteMany({ where: { ownerId: id } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});
