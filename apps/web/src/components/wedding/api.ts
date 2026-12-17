import { t } from '../../i18n';
import { useQuery } from '@tanstack/react-query';
import { request } from '../../lib/api-client';
export type Provider = {
  id: string;
  kind: 'codex' | 'compatible';
  name: string;
  model: string;
  vision: boolean;
};
export type Consent = {
  surveyId: string;
  revision: string;
  group: string;
  ai: boolean;
  common: boolean;
  design: boolean;
  display: boolean;
};
export type Inputs = {
  project: Project;
  images: number;
  facts: number;
  internal: number;
  excluded: string[];
  options: {
    consent: Consent;
    title: string;
    denied: boolean;
    privateOnly: boolean;
    canDisplay: boolean;
  }[];
};
export type Finding = {
  id: string;
  subject: string;
  text: string;
  inference: string;
  gap: string;
  depth: number;
  axis: string;
  internal: boolean;
  human?: boolean;
  evidenceIds: string[];
};
export type Preparation = {
  chapters: { id: string; title: string; minutes: number }[];
  template: string;
  findings: Finding[];
  report: { title: string; text: string; findingIds: string[] }[];
  review: string[];
  candidates: {
    title: string;
    score: number;
    findingIds: string[];
    decision: string;
    reason: string;
    ratings: number[];
  }[];
  links: {
    id: string;
    score: number;
    mandatory: boolean;
    findingIds: string[];
    targets: string[];
    transition: string;
    gain: string;
  }[];
};
export type Fact = {
  uses?: Consent;
  id: string;
  label: string;
  text: string;
  fileId?: string;
  surveyId: string;
  revision: string;
  q: string;
  kind: string;
};
export type Point = {
  id: string;
  title: string;
  content: string;
  purpose: string;
  parentId: string | null;
  type: string;
  order: number;
  priority: string;
  condition: string;
  stopCondition: string;
  evidenceIds: string[];
  gap: string;
  inference: string;
  origin: string;
};
export type Draft = { tree: Point[]; evidence: Fact[]; preparation?: Preparation };
export type Report = {
  added: number;
  changed: number;
  skipped: number;
  failures: { key: string; reason: string }[];
};
export type Run = {
  id: string;
  projectId?: string;
  kind: string;
  state: string;
  stage: string;
  createdAt: string;
  finishedAt?: string;
  error?: string;
  checkpoint?: Draft;
  result?: Report;
  nodeId?: string;
  provider?: Provider;
};
export type Settings = {
  admin: boolean;
  online: boolean;
  syncReady: boolean;
  codexOnline: boolean;
  compatibleReady: boolean;
  providers: Provider[];
  sync?: Run;
  running: Run[];
};
export type Survey = {
  seat?: number;
  id: string;
  revision: string;
  name: string;
  submittedAt: string;
  attachmentCount: number;
  project?: Project;
  projectId?: string;
};
export type Project = {
  id: string;
  name: string;
  version: number;
  basis: string;
  surveys: Survey[];
  runs: Run[];
  updatedAt: string;
};
export type Doc = Survey & {
  answers: {
    q: string;
    chapter: string;
    title: string;
    fileId?: string;
    text: string;
    label: string;
    allowed: boolean;
    scope?: string;
  }[];
  attachments: { id: string; path: string; image: boolean; preview: boolean; allowed: boolean }[];
};
export type State = {
  project: Project;
  run?: Run;
  stale: boolean;
  outline?: Draft & { version: number; provider: Provider };
};
export type Message = {
  id: string;
  message: string;
  result: { mode: string; reply: string; nodes: Point[]; order: number };
  appliedVersion?: number;
  baseVersion: number;
};
export type Focus = { id: string; q?: string; revision?: string };
export const active = (run?: Run) => run?.state === 'RUNNING' || run?.state === 'QUEUED';
export function status(run: Run | undefined, s: Settings) {
  if (!run) return '';
  if (active(run) && !s.online) return t('等待后台进程');
  if (active(run) && run.provider?.kind === 'codex' && !s.codexOnline) return t('等待计算节点');
  return run.error || run.stage;
}
export const api = <T = unknown>(path: string, data?: unknown, method = 'POST') =>
  request<T>(
    '/api/wedding/' + path,
    data === undefined ? undefined : { method, body: JSON.stringify(data) },
  );
export function useWedding<T>(path: string, interval: number | false = false, epoch?: string) {
  return useQuery<T>({
    queryKey: epoch ? ['wedding', path, epoch] : ['wedding', path],
    queryFn: () => api<T>(path),
    enabled: !!path,
    refetchInterval: interval,
    retry: false,
    gcTime: 0,
  });
}
export const date = (s: string) =>
  new Date(s).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
export const types: Record<string, string> = {
  root: t('访谈目标'),
  topic: t('主题'),
  story: t('故事'),
  question: t('主问题'),
  followup: t('条件追问'),
};
export function hierarchy(tree: Point[]) {
  const groups = new Map<string | null, Point[]>();
  for (const node of tree) {
    const list = groups.get(node.parentId) ?? [];
    list.push(node);
    groups.set(node.parentId, list);
  }
  for (const group of groups.values()) group.sort((a, b) => a.order - b.order);
  return groups;
}
export function markdown(name: string, draft: Draft) {
  const lines = ['# ' + name + ' ' + t('· 访谈大纲')];
  const groups = hierarchy(draft.tree);
  const facts = new Map(
    draft.evidence.filter((e) => !draft.preparation || e.uses?.common).map((e) => [e.id, e]),
  );
  function visit(parent: string | null, depth: number) {
    for (const point of groups.get(parent) ?? []) {
      const indent = '  '.repeat(Math.max(0, depth - 2));
      lines.push(
        '',
        depth < 2
          ? '## ' + point.title
          : indent + '- **' + types[point.type] + ' · ' + point.title + '**',
      );
      const add = (title: string, value: string) => {
        if (value) lines.push(indent + '  ' + title + '　' + value + '  ');
      };
      const link = draft.preparation?.links.find((l) => l.id === point.id);
      if (link) lines.push(indent + '  ' + link.targets.join(' / ') + '  ' + link.transition);
      add(t('内容'), point.content);
      add(t('目的'), point.purpose);
      add(t('待确认'), point.gap);
      add(t('触发'), point.condition);
      add(t('停止'), point.stopCondition);
      for (const key of point.evidenceIds) {
        const f = facts.get(key);
        if (f) add(f.kind === 'fact' ? t('原答') : t('图片观察'), f.text + '（' + f.label + '）');
      }
      visit(point.id, depth + 1);
    }
  }
  visit(null, 0);
  return lines.join('\n');
}
