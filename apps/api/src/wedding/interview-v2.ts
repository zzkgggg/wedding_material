import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  point,
  subtree,
  validateTree,
  type Draft,
  type Evidence,
  type InterviewNode,
} from './domain';
import { axes, chapters, dimensions, principles, rules, score, templateVersion } from './knowledge';
import { ModelError, type modelCall } from './providers';
type Call = ReturnType<typeof modelCall>;
const finding = z.strictObject({
  subject: z.enum(['A', 'B', '双方', '项目']),
  text: z.string().min(1),
  inference: z.string(),
  gap: z.string(),
  evidenceIds: z.array(z.string()).min(1),
  depth: z.number().int().min(0).max(5),
});
export type Finding = z.infer<typeof finding> & {
  id: string;
  axis: string;
  internal: boolean;
  human?: boolean;
};
const candidate = z.strictObject({
  findingIds: z.array(z.string()).min(1),
  targets: z.array(z.string()).min(1),
  title: z.string().min(1),
  decision: z.enum(['ask', 'confirm', 'skip']),
  reason: z.string().min(1),
  gain: z.string(),
  ratings: z.array(z.number().int().min(0).max(5)).length(5),
});
type Candidate = z.infer<typeof candidate> & { id: string; score: number };
const route = z.strictObject({ candidates: z.array(z.string()).min(1), transition: z.string() });
export function groupRoutes(
  group: { id: string }[],
  assignments: Record<string, { position: number; transition: string }>,
) {
  const ordered = new Map<number, z.infer<typeof route>>();
  for (const { id } of group) {
    const entry = assignments[id];
    if (!entry) throw new ModelError();
    const { position, transition } = entry;
    const path = ordered.get(position) ?? { candidates: [], transition };
    path.candidates.push(id);
    ordered.set(position, path);
  }
  return [...ordered.entries()].sort(([a], [b]) => a - b).map(([, path]) => path);
}
type Link = {
  id: string;
  targets: string[];
  findingIds: string[];
  score: number;
  mandatory: boolean;
  transition: string;
  gain: string;
};
export type Preparation = {
  template: string;
  chapters: typeof chapters;
  findings: Finding[];
  candidates: Candidate[];
  links: Link[];
  report: { title: string; text: string; findingIds: string[] }[];
  review: string[];
};
type Work = Draft & { cache?: Record<string, unknown> };
function batches<T>(items: T[]) {
  const budget = Number(process.env.WEDDING_CONTEXT_CHARS || 40000);
  const out: T[][] = [];
  let used = 0;
  for (const item of items) {
    const size = JSON.stringify(item).length;
    if (!out.length || used + size > budget) {
      out.push([]);
      used = 0;
    }
    out.at(-1)!.push(item);
    used += size;
  }
  return out;
}
const unique = <T>(a: T[]) => [...new Set(a)];
const sources = (e: Evidence[]) =>
  e.map(({ id, label, kind, text }) => ({ id, label, kind, text }));
const depth =
  'L0 未知，L1 标签，L2 事实，L3 场景行为，L4 个人意义，L5 多情境关系理解。只需足够，不强求 L5。';
const sectionNames = [
  '关键事实',
  '初步人物理解',
  '关键同与异',
  '故事与关系',
  '审美与婚礼期待',
  '值得深挖',
];
const ref = (ids: string[], pool: { id: string }[]) =>
  ids.every((id) => pool.some((p) => p.id === id));
const clean = (s: string) => s.replace(/[\p{P}\s]/gu, '');
export async function prepare(
  draft: Work,
  call: Call,
  save: (s: string, d: Draft) => Promise<void>,
) {
  const cache = (draft.cache ??= {});
  async function stage<T>(
    key: string,
    label: string,
    schema: z.ZodType<T>,
    task: string,
    input: unknown,
    valid: (v: T) => boolean = () => true,
  ): Promise<T> {
    if (key in cache) return schema.parse(cache[key]);
    await save(label, draft);
    for (let i = 0; i < 2; i++) {
      const data = await call(
        schema,
        principles +
          task +
          (i ? ' 上次结果引用不合法或缺少必填项，检查全部编号、覆盖范围和条件，再完整回答。' : ''),
        input,
      );
      if (valid(data)) {
        cache[key] = data;
        await save(label + ' · 已完成', draft);
        return data;
      }
    }
    throw new ModelError();
  }
  const internal = draft.evidence.filter((e) => !e.uses?.common);
  const common = draft.evidence.filter((e) => e.uses?.common);
  const findings: Finding[] = [];
  const avoided = new Set<string>();
  const refs = new Set(rules.map((r) => r.id));
  for (const [i, group] of batches(sources(internal)).entries()) {
    const result = await stage(
      'private' + i,
      '整理内部提示',
      z.strictObject({ notes: z.array(finding), avoid: z.array(z.string()) }),
      '仅生成内部提示，提示如何回避敏感话题，不生成共同话术。生日只作档案。avoid 只列必须整体跳过的目标代码。evidenceIds 仅填资料 id。' +
        depth,
      { group, targets: rules.map((r) => [r.id, r.title]) },
      (v) => v.notes.every((x) => ref(x.evidenceIds, group)) && v.avoid.every((id) => refs.has(id)),
    );
    for (const id of result.avoid) avoided.add(id);
    for (const note of result.notes)
      findings.push({ ...note, axis: '内部提示', internal: true, id: 'I' + (findings.length + 1) });
  }
  const allowed = rules.filter((r) => !avoided.has(r.id));
  for (const [axis, guide] of axes) {
    for (const [i, group] of batches(sources(common)).entries()) {
      const result = await stage(
        axis + i,
        '分析 · ' + axis,
        z.strictObject({ items: z.array(finding) }),
        guide +
          depth +
          ' text 写可溯源的简洁陈述，推断和未知分列。evidenceIds 只引用本批 id。材料无关时返回空数组。',
        group,
        (v) => v.items.every((x) => ref(x.evidenceIds, group)),
      );
      for (const f of result.items)
        findings.push({ ...f, id: 'F' + (findings.length + 1), axis, internal: false });
    }
  }
  const shared = findings.filter((f) => !f.internal);
  if (common.length && !shared.length) throw new ModelError();
  const report: Preparation['report'] = [];
  for (const [i, group] of batches(shared).entries()) {
    const result = await stage(
      'report' + i,
      '综合证据 · 编写洞察',
      z.strictObject({
        sections: z.array(
          z.strictObject({
            title: z.enum(sectionNames),
            text: z.string(),
            findingIds: z.array(z.string()).min(1),
          }),
        ),
      }),
      '交叉关联各分析结果，按指定六个板块撰写精炼摘要。每段只引用本批发现 id。没有依据的部分省略。区分双方陈述、关系假设、反例及待验证项。',
      group,
      (v) => v.sections.length > 0 && v.sections.every((x) => ref(x.findingIds, group)),
    );
    report.push(...result.sections);
  }
  report.sort((a, b) => sectionNames.indexOf(a.title) - sectionNames.indexOf(b.title));
  const candidates: Candidate[] = [];
  if (allowed.length)
    for (const [i, group] of batches(shared).entries()) {
      const initial = await stage(
        'plan' + i,
        '判断深度 · 评估信息增量',
        z.strictObject({ items: z.array(candidate) }),
        '每项发现均须安排或注明不问理由。按同源故事合并，targets 写可同时覆盖的目标代码，主目标在前。充分、重复、无信息增量或拒答用 skip。硬约束、重大冲突、必要确认用 confirm。其余 ask。gain 写期望增量。ratings 按维度顺序填写五个0–5整数，跳过项填零。findingIds 用 F 编号。',
        { findings: group, dimensions, allowed },
        (v) =>
          v.items.every(
            (x) =>
              ref(x.findingIds, group) &&
              ref(x.targets, allowed) &&
              (x.decision !== 'ask' || !!x.gain.trim()),
          ),
      );
      const result = { items: [...initial.items] };
      const missing = group.filter((f) => !result.items.some((x) => x.findingIds.includes(f.id)));
      if (missing.length) {
        const schema = z.strictObject(
          Object.fromEntries(missing.map((f) => [f.id, candidate.omit({ findingIds: true })])),
        );
        const extra = await stage(
          'gaps' + i,
          '核对未覆盖的发现',
          schema,
          '逐一判断遗漏的发现。键为发现编号。若已被同源问题覆盖则标记 skip 并说明理由，禁止重复提问。按维度填五个分数。',
          { missing, existing: result.items, allowed, dimensions },
          (v) => Object.values(v).every((x) => ref(x.targets, allowed)),
        );
        for (const [key, value] of Object.entries(extra))
          result.items.push({ ...value, findingIds: [key] });
      }
      for (const c of result.items)
        candidates.push({ ...c, id: 'C' + (candidates.length + 1), score: score(c.ratings) });
    }
  const pending = candidates.filter((c) => c.decision !== 'skip').sort((a, b) => b.score - a.score);
  const paths: z.infer<typeof route>[] = [];
  for (const [i, group] of batches(pending).entries()) {
    // Old checkpoints stored complete paths. Preserve their ordering and branch keys.
    const previous = cache['routes' + i];
    if (previous) {
      const { paths: saved } = z.strictObject({ paths: z.array(route) }).parse(previous);
      const ids = saved.flatMap((p) => p.candidates);
      if (ids.length !== group.length || !group.every((c) => ids.includes(c.id)))
        throw new ModelError();
      paths.push(...saved);
      continue;
    }
    // IDs are sparse after scoring and skipping. Require one assignment per input
    // instead of asking the model to reconstruct the set of candidate IDs.
    const assignment = z.strictObject({
      position: z.number().int().positive(),
      transition: z.string(),
    });
    const result = await stage(
      'routeAssignments' + i,
      '合并故事 · 安排转场',
      z.strictObject(Object.fromEntries(group.map((c) => [c.id, assignment]))),
      '按 A–I 章节构建自然访谈路线，90 分钟为试访预算。逐一为每个候选键指定路线顺序 position（从1开始）。同一故事需要合并时使用相同的 position，不同故事必须使用不同的 position。保留必要确认。transition 给出自然转场，同组填写相同的转场。',
      { chapters, group },
    );
    paths.push(...groupRoutes(group, result));
  }
  const links: Link[] = [];
  const plans = paths.map((p, i) => {
    const items = p.candidates.map((id) => pending.find((c) => c.id === id)!);
    const targets = unique(items.flatMap((c) => c.targets));
    const findingIds = unique(items.flatMap((c) => c.findingIds));
    const related = shared.filter((f) => findingIds.includes(f.id));
    const evidence = sources(
      common.filter((e) => related.some((f) => f.evidenceIds.includes(e.id))),
    );
    const link = {
      id: 'P' + i,
      targets,
      findingIds,
      score: Math.max(...items.map((c) => c.score)),
      mandatory: items.some((c) => c.decision === 'confirm'),
      transition: p.transition,
      gain: unique(items.map((c) => c.gain)).join('；'),
    };
    return {
      link,
      evidence,
      goals: allowed.filter((r) => targets.includes(r.id)),
      related,
      title: items[0]!.title,
    };
  });
  const tree: InterviewNode[] = [draft.tree[0]!];
  plans.sort((a, b) => a.link.targets[0]![0]!.localeCompare(b.link.targets[0]![0]!));
  const named = new Map<string, string>();
  function add(parentId: string, type: InterviewNode['type'], fields: z.infer<typeof point>) {
    const id = randomUUID();
    tree.push({
      ...fields,
      id,
      type,
      origin: 'agent',
      parentId,
      order: tree.filter((n) => n.parentId === parentId).length,
    });
    return id;
  }
  const seen = new Map<string, Link>();
  for (const [i, group] of batches(plans).entries()) {
    const result = await stage(
      'branches' + i,
      '编写主问题与条件追问',
      z.strictObject(
        Object.fromEntries(
          group.map((g) => {
            const item = point.extend({
              content: z.string().min(1),
              stopCondition: z.string().min(1),
              evidenceIds: z.array(z.enum(g.evidence.map((e) => e.id))).min(1),
            });
            return [
              g.link.id,
              z.strictObject({
                question: item,
                followups: z.array(
                  item.extend({
                    condition: z.string().min(1),
                    parent: z.number().int().nonnegative(),
                  }),
                ),
              }),
            ];
          }),
        ),
      ),
      '按路径键填写相应主问和追问。question.content 只写一句简短、口语化、可直接念出的问题，避免复述多条资料、分析语气、并列提问和助手口吻。各自视角用你或你们称呼，写明目的与停止条件。只补信息缺口，确认类只复述、纠错。followups 为顺序数组，主问编号0，第一条追问编号1，依次递增。parent=0 指向主问，parent=1 指向第一条追问，只可引用更早的编号。条件追问必须有触发和停止条件，可多层深入，无增量就停。每项 evidenceIds 至少一个，只用该路径 evidence 的 id。无内容的字段填空字符串。',
      group,
      (v) =>
        group.every((g) => {
          const b = v[g.link.id];
          return (
            !!b &&
            [b.question, ...b.followups].every(
              (x) =>
                x.content.trim() &&
                x.stopCondition.trim() &&
                x.evidenceIds.length &&
                ref(x.evidenceIds, g.evidence),
            ) &&
            b.followups.every((f, j) => f.condition.trim() && f.parent <= j)
          );
        }),
    );
    for (const g of group) {
      const { question, followups } = result[g.link.id]!;
      const duplicate = seen.get(clean(question.content));
      if (duplicate) {
        duplicate.targets = unique([...duplicate.targets, ...g.link.targets]);
        duplicate.findingIds = unique([...duplicate.findingIds, ...g.link.findingIds]);
        duplicate.mandatory ||= g.link.mandatory;
        const prior = tree.find((n) => n.id === duplicate.id)!;
        prior.evidenceIds = unique([...prior.evidenceIds, ...question.evidenceIds]);
        continue;
      }
      const chapter = chapters.find((c) => g.link.targets[0]!.startsWith(c.id))!;
      if (!named.has(chapter.id))
        named.set(
          chapter.id,
          add(tree[0]!.id, 'topic', {
            ...tree[0]!,
            title: chapter.id + ' · ' + chapter.title,
            content: '',
          }),
        );
      const id = add(named.get(chapter.id)!, 'question', question);
      const children: string[] = [];
      for (const { parent, ...f } of followups)
        children.push(add(parent === 0 ? id : children[parent - 1]!, 'followup', f));
      const entry = { ...g.link, id };
      links.push(entry);
      seen.set(clean(question.content), entry);
    }
  }
  const review: string[] = [];
  for (const [i, group] of batches(
    links.map((l) => ({
      targets: l.targets,
      findingIds: l.findingIds,
      questions: subtree(tree, l.id).map((n) => ({
        content: n.content,
        condition: n.condition,
        stop: n.stopCondition,
        evidenceIds: n.evidenceIds,
      })),
      sources: sources(
        common.filter((e) =>
          shared.some((f) => l.findingIds.includes(f.id) && f.evidenceIds.includes(e.id)),
        ),
      ),
      findings: shared.filter((f) => l.findingIds.includes(f.id)),
    })),
  ).entries()) {
    const result = await stage(
      'review' + i,
      '审核来源、重复与问题质量',
      z.strictObject({ warnings: z.array(z.string()), unsafe: z.boolean() }),
      '审核摘要与话术是否一致、有证据、无诱导、避免重复、无预设设计。只审核本批次确实可见的证据。其他批次编号由程序验证，勿根据局部上下文推断引用缺失。普通争议放 warnings 并注明目标代码；只有明确泄密或违背拒答才标 unsafe。',
      {
        group,
        report: report.filter((r) =>
          group.some((g) => r.findingIds.some((id) => g.findingIds.includes(id))),
        ),
      },
    );
    if (result.unsafe) {
      // Do not replay a rejected draft on retry.
      for (const key of Object.keys(cache)) if (/^(branches|review)/.test(key)) delete cache[key];
      await save('重新核对提问边界', draft);
      throw new ModelError();
    }
    review.push(...result.warnings);
  }
  if (!links.length) review.push('目前未发现可共同追问的有效线索。请核对问卷内容及分享范围。');
  const preparation: Preparation = {
    template: templateVersion,
    chapters,
    findings,
    candidates,
    links,
    report,
    review,
  };
  for (const n of tree) if (!ref(n.evidenceIds, common)) throw new ModelError();
  return {
    draft: { tree: validateTree(tree, draft.evidence), evidence: draft.evidence, preparation },
  };
}

export async function revise(draft: Draft, id: string, message: string, call: Call) {
  const prep = draft.preparation!;
  const f = prep.findings.find((x) => x.id === id)!;
  const roots = new Set(prep.links.filter((x) => x.findingIds.includes(id)).map((x) => x.id));
  for (const root of [...roots]) for (const n of subtree(draft.tree, root)) roots.add(n.id);
  const questions = draft.tree.filter((n) => roots.has(n.id) && n.origin !== 'human');
  const paragraphs = prep.report
    .map((p, index) => ({ ...p, index }))
    .filter((p) => p.findingIds.includes(id));
  const proposal = await call(
    z.strictObject({
      reply: z.string(),
      changes: z.array(z.strictObject({ id: z.string(), content: z.string().min(1) })),
      paragraphs: z.array(z.strictObject({ index: z.number().int(), text: z.string().min(1) })),
    }),
    '策划师已修正一条理解。仅建议更新受影响问句和摘要段落，不编造事实。保持共同比较中立，不写内部信息。已有人工修改不得覆盖。无关联修改可返回空数组。',
    { finding: f, correction: message, questions, paragraphs },
  );
  if (
    !proposal.changes.every((c) => questions.some((q) => q.id === c.id)) ||
    !proposal.paragraphs.every((p) => paragraphs.some((old) => old.index === p.index))
  )
    throw new ModelError();
  return { proposal: { ...proposal, mode: 'revise' as const } };
}
