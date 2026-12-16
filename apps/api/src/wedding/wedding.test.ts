import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { inboxEnvironment } from './sync';
import assert from 'node:assert/strict';
import { parseAnswers, type FilePart } from './archive';
import { applyProposal, validateTree, read, providerSchema, type InterviewNode } from './domain';
import { scopedContext } from './workflow';
import { modelCall } from './providers';
import { z } from 'zod';

const photo = (index: number): FilePart => ({
  id: String(index),
  image: true,
  offset: 0,
  path: '照片/05.03_0' + index + '.jpg',
  allowed: false,
  size: 1,
  preview: null,
});
test('keeps private, unspecified and pending cards out of text and image input', () => {
  const files = [1, 2, 3, 4].map(photo);
  const answers = parseAnswers(
    [
      '# Story to Space · 新人问卷',
      '## 第 01 章',
      '### 01.02\u3000出生日期',
      '- **年月**\u3000SECRET',
      '## 第 05 章',
      '### 05.03\u3000故事',
      ...files.flatMap(({ path }, i) => [
        '- **素材' + (i + 1) + ' · 名称**\u3000' + (i === 0 ? '允许' : 'SECRET'),
        '- [素材' + (i + 1) + ' · 附件 ' + (i + 1) + '](' + path + ')',
        ...(i === 3
          ? []
          : [
              '- **素材' +
                (i + 1) +
                ' · 分享权限**\u3000' +
                ['可以作为设计灵感', '仅供策划师了解', '暂时没想好'][i],
            ]),
      ]),
      '## 第 06 章',
      '### 06.03\u3000回避',
      '- **备注**\u3000SECRET',
      '## 第 07 章',
      '### 07.01\u3000其他（仅供策划师）',
      '- **说明**\u3000SECRET',
    ].join('\n'),
    files,
  );
  assert.deepEqual(
    files.map((f) => f.allowed),
    [true, false, false, false],
  );
  assert.deepEqual(
    answers.filter((a) => a.allowed).map((a) => a.text),
    ['允许', ''],
  );
  assert.throws(() => parseAnswers('# Story to Space · 新人问卷\n', [photo(1)]));
});
const make = (id: string, parentId: string | null): InterviewNode => ({
  title: id,
  id,
  parentId,
  type: parentId ? 'question' : 'root',
  content: '正文',
  purpose: '',
  condition: '',
  inference: '',
  gap: '',
  stopCondition: '',
  origin: 'agent',
  evidenceIds: [],
  order: 0,
  priority: 'normal',
});
test('rejects cycles, multiple roots, cross-project citations and malformed provider settings', () => {
  const root = make('root', null);
  assert.throws(() => validateTree([root, make('a', 'b'), make('b', 'a')], []));
  assert.throws(() => validateTree([root, make('x', null)], []));
  assert.throws(() => validateTree([{ ...root, evidenceIds: ['another'] }], []));
  assert.throws(() =>
    read(providerSchema, {
      id: 'a',
      kind: 'codex',
      name: 'c',
      model: '--evil',
      vision: true,
      ownerId: 'x',
    }),
  );
});
test('a model edit cannot duplicate existing follow-ups or replace an adjacent branch', () => {
  const tree = [make('r', null), make('q', 'r'), make('f', 'q'), make('sibling', 'r')];
  const suggestion = {
    mode: 'edit',
    reply: 'ok',
    order: -1,
    nodes: [{ ...tree[1]!, title: '新问法' }, tree[2]],
  };
  const updated = applyProposal(tree, 'q', suggestion, []);
  assert.equal(updated.length, 4);
  assert.equal(updated.find((n) => n.id === 'q')!.title, '新问法');
  assert.equal(updated.filter((n) => n.parentId === 'q').length, 1);
  assert.throws(() => applyProposal(tree, 'sibling', suggestion, []));
  assert.throws(() =>
    applyProposal(
      tree,
      'q',
      { ...suggestion, mode: 'append', nodes: [tree[1], make('new', 'sibling')] },
      [],
    ),
  );
  const ctx = scopedContext({ tree, evidence: [] }, 'q');
  assert.deepEqual(
    ctx.path.map((n) => n.id),
    ['r'],
  );
  assert.deepEqual(
    ctx.branch.map((n) => n.id),
    ['q', 'f'],
  );
});
test('each model turn rechecks permission, and untrusted responses must match the schema', async () => {
  let sent = 0;
  const provider = { id: 'codex', kind: 'codex' as const, model: '', name: 'Codex', vision: true };
  const adapter = {
    invoke: () => {
      sent++;
      return Promise.resolve({ bad: true });
    },
  };
  const schema = z.strictObject({ text: z.string() });
  await assert.rejects(
    modelCall(provider, adapter, () => Promise.reject(new Error('removed')))(schema, 'test', {}),
  );
  assert.equal(sent, 0);
  await assert.rejects(modelCall(provider, adapter, () => Promise.resolve())(schema, 'test', {}));
  assert.equal(sent, 1);
});

test('the dedicated cf login is isolated from developer tokens and database secrets', () => {
  const home = mkdtempSync(join(tmpdir(), 'wedding-cf-'));
  try {
    const base = {
      HOME: home,
      PATH: '/usr/bin',
      WEDDING_CF_ACCOUNT_ID: 'account',
      DATABASE_URL: 'private',
      CLOUDFLARE_API_TOKEN: 'unrelated',
    };
    const oauth = {
      ...base,
      WEDDING_CF_AUTH: 'oauth',
      WEDDING_CONTAINER: '1',
      WEDDING_CF_TOKEN: 'other',
    };
    assert.equal(inboxEnvironment(base), undefined);
    assert.equal(inboxEnvironment(oauth), undefined);
    const dir = join(home, '.config/cloudflare/config');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'default.json'), '{}');
    assert.equal(inboxEnvironment({ ...oauth, WEDDING_CONTAINER: '0' }), undefined);
    assert.deepEqual(inboxEnvironment(oauth), {
      HOME: home,
      PATH: '/usr/bin',
      CLOUDFLARE_ACCOUNT_ID: 'account',
    });
    assert.deepEqual(inboxEnvironment({ ...base, WEDDING_CF_TOKEN: 'dedicated' }), {
      HOME: home,
      PATH: '/usr/bin',
      CLOUDFLARE_ACCOUNT_ID: 'account',
      CLOUDFLARE_API_TOKEN: 'dedicated',
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
