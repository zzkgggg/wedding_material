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

import { classify, restrict } from './policy';
import { rules, chapters, score } from './knowledge';
import { prepare, groupRoutes } from './interview-v2';
import type { Answer, Draft } from './domain';

test('V2 separates planner use from unspecified, refused, and public permissions on historical snapshots', () => {
  const field = (label: string, text: string): Answer => ({
    q: '05.03',
    title: '物件',
    chapter: '05',
    label,
    text,
    allowed: false,
  });
  const rows = [
    '仅供策划师了解',
    '仅供策划师了解（未授权）',
    '暂时没想好',
    '我想保密',
    '可以作为设计灵感',
    '可以考虑在婚礼展示',
  ].map((s, i) => field('素材' + (i + 1) + ' · 分享权限', s));
  const all = {
    group: '',
    revision: '',
    surveyId: '',
    ai: true,
    common: true,
    design: true,
    display: true,
  };
  const views = classify([
    ...rows,
    field('素材7 · 附件', ''),
    { ...field('回避', '家人'), q: '06.03' },
  ]).map((g) => restrict(all, g));
  assert.deepEqual(
    views.map((x) => x.ai),
    [true, false, false, false, true, true, false, true],
  );
  assert.deepEqual(
    views.map((x) => x.display),
    Array(8).fill(false),
  );
  assert.deepEqual(
    views.map((x) => x.common),
    [false, false, false, false, true, true, false, false],
  );
  assert.equal(views[0]!.design, false);
});
test('automatic analysis separates non-public material from an explicit refusal, including photos', () => {
  const rows = [
    '散步',
    '不希望公开呈现，可以交给 AI 分析',
    '不要在婚礼上展示',
    '请勿交给 AI 分析',
    '不允许公开，也不同意 AI 分析',
    '我想保密',
  ].map((text, i) => ({
    q: '02.0' + i,
    chapter: '02',
    title: '故事',
    label: '回答',
    text,
    allowed: true,
  }));
  const groups = classify([...rows, { ...rows[1]!, label: '附件', text: '', fileId: 'image' }]);
  assert.deepEqual(
    groups.map((g) => (g.denied ? 'excluded' : g.privateOnly ? 'internal' : 'common')),
    ['common', 'internal', 'internal', 'excluded', 'excluded', 'excluded'],
  );
  assert.equal(groups[1]!.answers[1]!.fileId, 'image');
});
test('V2 template covers PRD and scores ordinary leads independently of mandatory confirmations', () => {
  assert.equal(new Set(rules.map((r) => r.id)).size, 30);
  assert.equal(
    chapters.reduce((sum, c) => sum + c.minutes, 0),
    90,
  );
  assert.deepEqual(
    [
      [5, 5, 5, 4, 5],
      [5, 4, 5, 4, 5],
      [5, 5, 4, 4, 5],
    ].map(score),
    [97, 93, 92],
  );
});
test('planner-only context is isolated and missing discovery references are assessed separately', async () => {
  const src = { label: '题目', q: '03.02', surveyId: 'a', revision: '1', kind: 'fact' as const };
  const uses = {
    surveyId: 'a',
    revision: '1',
    group: 'x',
    ai: true,
    common: true,
    display: false,
    design: false,
  };
  const root = {
    id: 'r',
    type: 'root' as const,
    parentId: null,
    title: '访谈',
    content: '',
    order: 0,
    origin: 'agent' as const,
    condition: '',
    purpose: '',
    stopCondition: '',
    evidenceIds: [],
    inference: '',
    gap: '',
    priority: 'normal' as const,
  };
  const input: Draft = {
    tree: [root],
    evidence: [
      { ...src, id: 'A1', uses, text: '旧书店' },
      { ...src, id: 'A2', uses: { ...uses, common: false }, text: 'PRIVATE' },
    ],
  };
  const f = {
    subject: 'A',
    text: '独立记录',
    inference: '',
    gap: '',
    depth: 2,
    evidenceIds: ['A1'],
  };
  const c = {
    ratings: [5, 5, 4, 4, 5],
    targets: ['D1'],
    title: '故事',
    decision: 'ask',
    gain: '意义',
    reason: '待了解',
  };
  const point = {
    title: '书店',
    content: '记得哪个画面？',
    purpose: '',
    condition: '',
    stopCondition: '已有画面',
    priority: 'high',
    evidenceIds: ['A1'],
    gap: '',
    inference: '',
  };
  const responses: unknown[] = [
    { notes: [{ ...f, text: 'PRIVATE', evidenceIds: ['A2'] }], avoid: [] },
    { items: [f, f] },
    ...Array.from({ length: 4 }, () => ({ items: [] })),
    { sections: [{ title: '关键事实', text: '书店', findingIds: ['F2'] }] },
    { items: [{ ...c, findingIds: ['F2'] }] },
    { F3: { ...c, decision: 'skip' } },
    { C1: { position: 1, transition: '' } },
    {
      P0: {
        question: point,
        followups: [
          { ...point, parent: 0, condition: '提起书店' },
          { ...point, parent: 1, condition: '提起旧书' },
        ],
      },
    },
    { warnings: [], unsafe: false },
  ];
  const requests: string[] = [];
  const call = modelCall(
    { id: 'codex', kind: 'codex', vision: true, name: 'Codex', model: '' },
    {
      invoke: async (x) => {
        requests.push(x.prompt);
        return responses.shift();
      },
    },
    async () => {},
  );
  const { draft } = await prepare(input, call, async () => {});
  assert.equal(responses.length, 0);
  assert.equal(draft.tree[4]?.parentId, draft.tree[3]?.id);
  assert.ok(requests[0]!.includes('PRIVATE'));
  assert.ok(
    !JSON.stringify([...requests.slice(1), draft.tree, draft.preparation.report]).includes(
      'PRIVATE',
    ),
  );
  assert.equal(draft.preparation.candidates[1]?.decision, 'skip');
  assert.equal(draft.preparation.links[0]?.score, 92);
});

test('route positions cover sparse candidate IDs exactly once, merge related stories and retain priority after JSONB key sorting', () => {
  const pending = [{ id: 'C17' }, { id: 'C2' }, { id: 'C48' }];
  const routes = groupRoutes(pending, {
    C2: { position: 2, transition: 'later' },
    C17: { position: 2, transition: 'first in group' },
    C48: { position: 1, transition: 'first' },
  });
  assert.deepEqual(routes, [
    { candidates: ['C48'], transition: 'first' },
    { candidates: ['C17', 'C2'], transition: 'first in group' },
  ]);
  assert.throws(() => groupRoutes(pending, { C17: { position: 1, transition: '' } }));
});
