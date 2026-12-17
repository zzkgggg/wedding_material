import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { WeddingRun } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { ObjectStorageService } from '../storage/object-storage.service';
import {
  applyProposal,
  material,
  point,
  proposalSchema,
  providerSchema,
  subtree,
  validateTree,
  type Draft,
  type Evidence,
  type InterviewNode,
} from './domain';
import { modelCall, ModelError, Offline, type WeddingModelProvider } from './providers';
import { prepare, revise } from './interview-v2';
import { renderPreview } from './sync';

export class PictureError extends Error {}
const observations = z.strictObject({
  images: z.array(z.strictObject({ id: z.string(), observation: z.string().min(1) })),
});

const sources = (e: Evidence[]) =>
  e.map(({ id, label, kind, text }) => ({ id, label, kind, text }));
const steps = [
  [
    'topic',
    '建立主干',
    '按材料归纳相识、共同经历、关系、审美及婚礼期待等实际相关主题。合并相近主题，按讲述顺序排列。',
  ],
  [
    'story',
    '定位故事与缺口',
    '每个主题提取具体故事或待了解的信息点。写清已知信息、待核实的差异和缺口。',
  ],
  [
    'question',
    '设计主问题',
    '为每个故事设计自然、简短且开放的主问题。在 content 写可以直接问新人的完整问句，避免重复询问已知事实。',
  ],
  ['followup', '生成条件追问', '为每个主问题设计条件追问，明确触发和停止条件，避免诱导或越界。'],
] as const;
function chunks<T>(list: T[], size: (x: T) => number, budget: number) {
  const groups: T[][] = [];
  let used = 0;
  for (const item of list) {
    const n = size(item);
    if (!groups.length || used + n > budget) {
      groups.push([]);
      used = 0;
    }
    groups.at(-1)!.push(item);
    used += n;
  }
  return groups;
}
export async function previewBytes(
  db: PrismaService,
  storage: ObjectStorageService,
  run: WeddingRun,
  e: Evidence,
) {
  const f = await db.weddingAttachment.findFirst({
    where: {
      id: e.fileId!,
      image: true,
      ...(run.workflow === 'interview-v2' && e.uses?.ai ? {} : { allowed: true }),
      snapshotId: e.revision,
      snapshot: {
        survey: { ownerId: run.ownerId, projectId: run.projectId, revision: e.revision },
      },
    },
    include: { snapshot: { select: { archive: true } } },
  });
  if (!f) throw new PictureError(e.label);
  if (f.preview) {
    const obj = await storage.getObject(f.preview);
    return Buffer.from(await obj.Body!.transformToByteArray()).toString('base64');
  }
  const dir = await mkdtemp(join(tmpdir(), 'yiwan-photo-'));
  try {
    const file = join(dir, 'source.' + f.path.split('.').pop());
    const object = await storage.getObject(f.snapshot.archive, {
      range: `bytes=${f.offset}-${f.offset + f.size - 1}`,
    });
    if (!(object.Body instanceof Readable)) throw new PictureError(e.label);
    await pipeline(object.Body, createWriteStream(file));
    const buf = await renderPreview(file, dir);
    const preview = f.snapshot.archive.replace(/survey.zip$/, f.id + '.jpg');
    await storage.putObject(preview, buf, 'image/jpeg');
    await db.weddingAttachment.update({ where: { id: f.id }, data: { preview } });
    return buf.toString('base64');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export function scopedContext(draft: Draft, nodeId: string) {
  const { tree, evidence } = draft;
  const node = tree.find((n) => n.id === nodeId)!;
  const path: InterviewNode[] = [];
  let parent = node.parentId;
  while (parent) {
    const n = tree.find((item) => item.id === parent)!;
    path.unshift(n);
    parent = n.parentId;
  }
  const branch = subtree(tree, nodeId);
  const siblings = tree
    .filter((n) => n.parentId === node.parentId && n.id !== nodeId)
    .map((n) => n.title);
  const refs = new Set([...path, ...branch].flatMap((n) => n.evidenceIds));
  return { path, branch, siblings, evidence: sources(evidence.filter((e) => refs.has(e.id))) };
}
export async function workflow(
  db: PrismaService,
  storage: ObjectStorageService,
  run: WeddingRun,
  adapter: WeddingModelProvider,
  verify: () => Promise<void>,
  save: (stage: string, draft: Draft) => Promise<void>,
) {
  const provider = providerSchema.parse(run.provider);
  const call = modelCall(provider, adapter, verify);
  if (run.kind === 'DISCUSS' || run.kind === 'REVISE') {
    const snapshot = await db.weddingOutline.findUniqueOrThrow({
      where: { projectId_version: { projectId: run.projectId!, version: run.baseVersion } },
    });
    const draft = snapshot as unknown as Draft;
    if (run.kind === 'REVISE') return revise(draft, run.nodeId!, run.message!, call);
    const history = await db.weddingRun.findMany({
      where: {
        projectId: run.projectId,
        ownerId: run.ownerId,
        basis: run.basis,
        nodeId: run.nodeId,
        state: 'DONE',
        kind: 'DISCUSS',
      },
      select: { message: true, result: true },
      orderBy: { createdAt: 'asc' },
    });
    const context = scopedContext(draft, run.nodeId!);
    const proposal = await call(
      proposalSchema,
      '就选中节点讨论。只回答时 mode=discuss，nodes=[]。改写 edit，追加追问 append，重做子树 replace。修改时 nodes[0] 必须为修改后选中节点，保留原 id、parentId、type；后续节点仅为新增子孙，按 parentId 连接，临时 id 唯一。order 为此节点在兄弟中的新位置，从0开始，不调整则 -1。引用仅限 evidence 内的 id。',
      {
        ...context,
        selectedId: run.nodeId,
        history: history.map((h) => ({
          user: h.message,
          reply: (h.result as { reply: string }).reply,
        })),
        request: run.message,
      },
    );
    if (proposal.mode === 'edit') proposal.nodes = proposal.nodes.slice(0, 1);
    if (proposal.mode === 'append') {
      const existing = new Set(context.branch.map((n) => n.id));
      proposal.nodes = proposal.nodes.filter((n, i) => !i || !existing.has(n.id));
    }
    if (proposal.mode !== 'discuss') {
      if (
        proposal.nodes.some((n) =>
          n.evidenceIds.some((id) => !context.evidence.some((e) => e.id === id)),
        )
      )
        throw new ModelError();
      applyProposal(draft.tree, run.nodeId!, proposal, draft.evidence);
    }
    return { proposal };
  }
  const { project, evidence, images } = await material(
    db,
    run.ownerId,
    run.projectId!,
    run.workflow === 'interview-v2',
  );
  if (run.basis !== project.basis || (images.length && !provider.vision)) throw new ModelError();
  const previous = run.checkpoint as unknown as Partial<Draft>;
  const draft: Draft = {
    ...previous,
    tree: previous.tree ?? [],
    evidence: previous.evidence ?? evidence,
    done: previous.done ?? [],
  };
  const done = new Set(draft.done);
  async function checkpoint(stage: string, key?: string) {
    if (key) done.add(key);
    draft.done = [...done];
    await save(stage, draft);
  }
  const tree = draft.tree;
  if (!tree.length) {
    tree.push({
      id: randomUUID(),
      parentId: null,
      order: 0,
      type: 'root',
      title: '婚礼访谈',
      content: '从两个人的经历出发，了解彼此珍视的故事与期待。',
      inference: '',
      gap: '',
      purpose: '',
      condition: '',
      stopCondition: '',
      priority: 'high',
      origin: 'agent',
      evidenceIds: [],
    });
    await checkpoint('已核对问卷与授权');
  }
  async function inspect(batch: Evidence[]): Promise<void> {
    const data: string[] = [];
    for (const e of batch) {
      try {
        data.push(await previewBytes(db, storage, run, e));
      } catch {
        throw new PictureError(e.label);
      }
    }
    try {
      const res = await call(
        observations,
        '按输入顺序逐张描述画面可见事实、色彩、环境。不要识别人脸、猜测身份或关系。每张返回一条，照抄给出的 id。',
        sources(batch),
        data,
      );
      if (
        res.images.length !== batch.length ||
        batch.some((e) => !res.images.some((i) => i.id === e.id))
      )
        throw new ModelError();
      for (const e of batch)
        draft.evidence.push({ ...e, text: res.images.find((i) => i.id === e.id)!.observation });
    } catch (e) {
      if (e instanceof Offline || !(e instanceof ModelError)) throw e;
      if (batch.length < 2) throw new PictureError(batch[0]!.label);
      const mid = Math.ceil(batch.length / 2);
      await inspect(batch.slice(0, mid));
      await inspect(batch.slice(mid));
      return;
    }
    await checkpoint(`分析图片 · ${draft.evidence.length - evidence.length}/${images.length}`);
  }
  const seen = new Set(draft.evidence.map((e) => e.id));
  for (const batch of chunks(
    images.filter((e) => !seen.has(e.id) && !e.uses?.common),
    () => 1,
    Number(process.env.WEDDING_IMAGE_BATCH || 4),
  ))
    await inspect(batch);
  for (const batch of chunks(
    images.filter((e) => !seen.has(e.id) && e.uses?.common),
    () => 1,
    Number(process.env.WEDDING_IMAGE_BATCH || 4),
  ))
    await inspect(batch);
  if (run.workflow === 'interview-v2') return prepare(draft, call, save);
  // Split model contexts internally. Each lower layer follows only the parent references.
  const budget = Number(process.env.WEDDING_CONTEXT_CHARS || 40000);
  const root = tree[0]!;
  for (const [i, [type, stage, instruction]] of steps.entries()) {
    const parentType = i === 0 ? 'root' : steps[i - 1]![0];
    const parents = tree.filter((n) => n.type === parentType);
    const fields = new Map(draft.evidence.map((e) => [e.id, e]));
    const refs = (n: InterviewNode) => n.evidenceIds.map((id) => fields.get(id)!);
    const batches =
      type === 'topic'
        ? chunks(draft.evidence, (e) => e.text.length + e.label.length + 80, budget).map((es) => ({
            parents: [root],
            es,
          }))
        : chunks(
            parents,
            (n) => JSON.stringify(n).length + JSON.stringify(sources(refs(n))).length,
            budget,
          ).map((ps) => ({ parents: ps, es: [...new Set(ps.flatMap(refs))] }));
    for (const [j, batch] of batches.entries()) {
      const key = type + j;
      if (done.has(key)) continue;
      await checkpoint(stage + ' · ' + (j + 1) + '/' + batches.length);
      const parents = batch.parents;
      const aliases = parents.map((n, index) => ({ ...n, id: 'P' + index, parentId: null }));
      const childSchema = point.extend({
        evidenceIds: z.array(z.enum(batch.es.map((e) => e.id))).min(1),
      });
      const groups = z.strictObject(
        Object.fromEntries(aliases.map((n) => [n.id, z.array(childSchema).min(1)])),
      );
      const context = {
        parents: aliases,
        evidence: sources(batch.es),
        existing: tree.filter((n) => n.type === type).map((n) => n.title),
      };
      const res = await call(
        groups,
        instruction +
          ' 对每个父节点，以 P0、P1 等 id 为键返回该层子节点数组。姓名仅用于区分来源，不能按姓名猜测性别或关系，也不要将姓名单列主题。每条内容保持简短。每个节点必须引用相关 evidence 的 id，避免重复，按自然顺序输出。无内容字段填空字符串，标题简洁。',
        context,
      );
      const seenChildren = new Set<string>();
      for (const [idx, source] of parents.entries())
        for (const child of res['P' + idx]!.map((data) => ({ ...data, parentId: source.id }))) {
          const parent = parents.find((p) => p.id === child.parentId);
          if (
            !parent ||
            !child.evidenceIds.length ||
            child.evidenceIds.some((id) => !batch.es.some((e) => e.id === id))
          )
            throw new ModelError();
          const same = tree.find(
            (n) =>
              n.type === type &&
              n.title.trim() === child.title.trim() &&
              n.content.trim() === child.content.trim() &&
              n.parentId === parent.id,
          );
          if (same) same.evidenceIds = [...new Set([...same.evidenceIds, ...child.evidenceIds])];
          else
            tree.push({
              ...child,
              type,
              id: randomUUID(),
              order: tree.filter((n) => n.parentId === parent.id).length,
              origin: 'agent',
            });
          seenChildren.add(parent.id);
        }
      if (parents.some((p) => !seenChildren.has(p.id))) throw new ModelError();
      validateTree(tree, draft.evidence);
      await checkpoint(stage + '完成', key);
    }
  }
  // Preserve the earliest narrative path when two branches contain the same question.
  const unique = new Map<string, InterviewNode>();
  const remove = new Set<string>();
  for (const n of tree.filter((n) => n.type === 'question' || n.type === 'followup')) {
    const key = n.type + ':' + (n.condition + n.content).replace(/[\p{P}\s]/gu, '');
    const prior = unique.get(key);
    if (
      !prior ||
      !n.content ||
      tree.filter((x) => x.parentId === n.parentId && !remove.has(x.id)).length === 1
    ) {
      unique.set(key, n);
      continue;
    }
    prior.evidenceIds = [...new Set([...prior.evidenceIds, ...n.evidenceIds])];
    for (const c of tree) if (c.parentId === n.id) c.parentId = prior.id;
    remove.add(n.id);
  }
  draft.tree = tree.filter((n) => !remove.has(n.id));
  const order = new Map<string | null, number>();
  for (const n of draft.tree) {
    n.order = order.get(n.parentId) ?? 0;
    order.set(n.parentId, n.order + 1);
  }
  validateTree(draft.tree, draft.evidence);
  await checkpoint('去重与排序完成');
  return { draft };
}
