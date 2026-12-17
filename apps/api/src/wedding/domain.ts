import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma, WeddingRun } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { classify, restrict, type Consent } from './policy';
import type { Preparation } from './interview-v2';
import { z } from 'zod';

export type Db = Prisma.TransactionClient;
export const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export const providerSchema = z
  .strictObject({
    id: z.string().regex(/^[\w-]+$/),
    name: z.string().trim().min(1),
    kind: z.enum(['codex', 'compatible']),
    model: z.string().regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9_./:-]*)?$/),
    vision: z.boolean(),
  })
  .refine((p) => p.kind === 'codex' || !!p.model);
export type Provider = z.infer<typeof providerSchema>;
export function profiles(data: unknown): Provider[] {
  const settings = z.array(providerSchema).parse(data);
  return settings.length
    ? settings
    : [{ id: 'codex', name: 'Codex', kind: 'codex', model: '', vision: true }];
}
export function read<T>(schema: z.ZodType<T>, body: unknown) {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException('参数不正确，请检查填写内容。');
  return r.data;
}
export type Answer = {
  q: string;
  chapter: string;
  title: string;
  label: string;
  text: string;
  fileId?: string;
  allowed: boolean;
};
export type Evidence = {
  id: string;
  revision: string;
  surveyId: string;
  q: string;
  label: string;
  text: string;
  uses?: Consent;
  kind: 'fact' | 'observation';
  fileId?: string;
};
export const point = z.strictObject({
  title: z.string().trim().min(1),
  content: z.string(),
  purpose: z.string(),
  condition: z.string(),
  stopCondition: z.string(),
  inference: z.string(),
  gap: z.string(),
  evidenceIds: z.array(z.string()),
  priority: z.enum(['high', 'normal', 'low']),
});
export const nodeSchema = point.extend({
  id: z.string().min(1),
  parentId: z.string().nullable(),
  type: z.enum(['root', 'topic', 'story', 'question', 'followup']),
  order: z.number().int().nonnegative(),
  origin: z.enum(['agent', 'human']),
});
export type InterviewNode = z.infer<typeof nodeSchema>;
export type Draft = {
  tree: InterviewNode[];
  evidence: Evidence[];
  done?: string[];
  preparation?: Preparation | null;
};
export function validateTree(nodes: unknown, evidence: Evidence[]) {
  const tree = read(z.array(nodeSchema), nodes);
  const byId = new Map(tree.map((n) => [n.id, n]));
  const sources = new Set(evidence.map((e) => e.id));
  const invalid = () => {
    throw new BadRequestException('访谈树结构或来源无效。');
  };
  if (byId.size !== tree.length || tree.filter((n) => n.parentId === null).length !== 1) invalid();
  const checked = new Set<string>();
  for (const n of tree) {
    if (
      (n.type === 'root') !== (n.parentId === null) ||
      n.evidenceIds.some((id) => !sources.has(id))
    )
      invalid();
    let p: InterviewNode | undefined = n;
    const seen = new Set<string>();
    while (p && !checked.has(p.id)) {
      if (seen.has(p.id)) invalid();
      seen.add(p.id);
      if (p.parentId === null) break;
      p = byId.get(p.parentId);
      if (!p) invalid();
    }
    for (const id of seen) checked.add(id);
  }
  return tree;
}
export function subtree(tree: InterviewNode[], id: string) {
  const ids = new Set([id]);
  const children = new Map<string, string[]>();
  for (const n of tree)
    if (n.parentId) {
      const group = children.get(n.parentId) ?? [];
      group.push(n.id);
      children.set(n.parentId, group);
    }
  for (const key of ids) for (const child of children.get(key) ?? []) ids.add(child);
  return tree.filter((n) => ids.has(n.id));
}
export const proposalSchema = z.strictObject({
  reply: z.string(),
  mode: z.enum(['discuss', 'edit', 'append', 'replace']),
  order: z.number().int(),
  nodes: z.array(nodeSchema),
});
export function applyProposal(
  tree: InterviewNode[],
  id: string,
  proposal: unknown,
  evidence: Evidence[],
) {
  const { mode, nodes, order } = read(proposalSchema, proposal);
  const current = tree.find((n) => n.id === id);
  if (!current || mode === 'discuss') throw new BadRequestException('没有可应用的建议。');
  const first = nodes[0];
  if (
    !first ||
    first.id !== id ||
    first.parentId !== current.parentId ||
    first.type !== current.type
  )
    throw new BadRequestException('建议超出当前分支。');
  if (new Set(nodes.map((n) => n.id)).size !== nodes.length)
    throw new BadRequestException('重复节点');
  const mapped = new Map(nodes.map((n) => [n.id, n.id === id ? id : randomUUID()]));
  const fresh = (mode === 'edit' ? [] : nodes.slice(1)).map((n) => ({
    ...n,
    origin: 'agent' as const,
    id: mapped.get(n.id)!,
    parentId: mapped.get(n.parentId ?? '') ?? '',
  }));
  const removed = new Set((mode === 'replace' ? subtree(tree, id) : [current]).map((n) => n.id));
  const result = [
    ...tree.filter((n) => !removed.has(n.id)),
    { ...first, origin: 'agent' as const },
    ...fresh,
  ];
  const siblings = result
    .filter((n) => n.parentId === current.parentId && n.id !== id)
    .sort((a, b) => a.order - b.order);
  siblings.splice(
    order < 0 ? current.order : order,
    0,
    result.find((n) => n.id === id)!,
  );
  siblings.forEach((n, i) => {
    n.order = i;
  });
  return validateTree(result, evidence);
}
export const surveySelect = {
  id: true,
  revision: true,
  name: true,
  submittedAt: true,
  seat: true,
  attachmentCount: true,
  projectId: true,
} as const;
export async function projectData(db: Db, ownerId: string, id: string) {
  const p = await db.weddingProject.findFirst({
    where: { ownerId, id },
    include: {
      surveys: {
        where: { ownerId },
        select: surveySelect,
        orderBy: [{ seat: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!p) throw new NotFoundException();
  const basis = createHash('sha256')
    .update(
      JSON.stringify(
        p.consentEpoch
          ? [p.consentEpoch, ...p.surveys.map((s) => s.revision)]
          : p.surveys.map((s) => s.revision),
      ),
    )
    .digest('hex');
  return { ...p, basis };
}
export async function material(db: Db, ownerId: string, projectId: string, v2 = false) {
  const project = await projectData(db, ownerId, projectId);
  const docs = await db.weddingSnapshot.findMany({
    where: { survey: { ownerId, projectId }, id: { in: project.surveys.map((s) => s.revision) } },
    include: { attachments: true },
    orderBy: { surveyId: 'asc' },
  });
  if (!docs.length || docs.length !== project.surveys.length)
    throw new ConflictException('问卷已变化，请刷新。');
  const evidence: Evidence[] = [];
  const images: Evidence[] = [];
  const excluded: string[] = [];
  const options = [];
  const saved = project.consents as unknown as Consent[];
  // Existing explicit restrictions remain a ceiling for the matching source revision.
  const both = project.surveys.every((s) => {
    const previous = saved.filter((c) => c.surveyId === s.id && c.revision === s.revision);
    return !previous.length || previous.some((c) => c.ai && c.common);
  });
  for (const survey of project.surveys) {
    const i = survey.seat;
    const s = docs.find((d) => d.surveyId === survey.id)!;
    const uses = new Map<Answer, Consent>();
    for (const g of classify(s.answers as Answer[])) {
      const c = restrict(
        saved.find(
          (x) => x.surveyId === survey.id && x.revision === s.id && x.group === g.group,
        ) ?? {
          surveyId: survey.id,
          revision: s.id,
          group: g.group,
          ai: true,
          common: true,
          design: false,
          display: false,
        },
        g,
      );
      options.push({
        consent: c,
        title: g.title,
        privateOnly: g.privateOnly,
        denied: g.denied,
      });
      for (const a of g.answers) uses.set(a, { ...c, common: c.common && both });
    }
    const files = new Map(s.attachments.map((f) => [f.id, f]));
    for (const [index, a] of (s.answers as Answer[]).entries()) {
      const f = a.fileId ? files.get(a.fileId) : undefined;
      const label = `${i === 0 ? 'A' : 'B'} · Q${a.q} ${a.title} / ${a.label}`;
      const rights = uses.get(a)!;
      if (v2 && a.label.endsWith('分享权限')) continue;
      if (
        v2
          ? !rights.ai || (a.fileId && !f?.image)
          : !a.allowed || (a.fileId && (!f?.allowed || !f.image))
      ) {
        excluded.push(label);
        continue;
      }
      const item: Evidence = {
        id: `${i === 0 ? 'A' : 'B'}${index + 1}`,
        ...(v2 ? { uses: rights } : {}),
        revision: s.id,
        surveyId: s.surveyId,
        q: a.q,
        label,
        text: a.text,
        kind: f ? 'observation' : 'fact',
      };
      if (f) images.push({ ...item, fileId: f.id });
      else evidence.push(item);
    }
  }
  return { project, evidence, images, excluded, options };
}
export async function ensureActor(db: Db, ownerId: string, actorId: string, authVersion: number) {
  const user = await db.user.findFirst({
    where: { id: actorId, disabledAt: null, authVersion },
    select: { role: true },
  });
  if (
    !user ||
    (user.role !== 'ADMIN' &&
      !(await db.weddingAccessGrant.findUnique({
        where: { ownerId_userId: { ownerId, userId: actorId } },
      })))
  )
    throw new NotFoundException();
}
export function conflict(): never {
  throw new ConflictException('问卷或大纲已更新，请刷新后重新核对。');
}
export async function saveVersion(
  db: Db,
  run: Pick<WeddingRun, 'actorId' | 'ownerId' | 'projectId' | 'baseVersion' | 'provider' | 'basis'>,
  draft: Draft,
) {
  const { actorId, ownerId, baseVersion, provider, basis } = run;
  const projectId = run.projectId!;
  const tree = validateTree(draft.tree, draft.evidence);
  const updated = await db.weddingProject.updateMany({
    where: { id: projectId, ownerId, version: baseVersion },
    data: { version: { increment: 1 } },
  });
  // Compare again under the project row lock shared with assignment and consent edits.
  if (!updated.count || (await projectData(db, ownerId, projectId)).basis !== basis) conflict();
  const version = baseVersion + 1;
  await db.weddingOutline.create({
    data: {
      projectId,
      version,
      basis,
      actorId,
      provider: json(provider),
      ...(draft.preparation ? { preparation: json(draft.preparation) } : {}),
      tree: json(tree),
      evidence: json(draft.evidence),
    },
  });
  return { version };
}
