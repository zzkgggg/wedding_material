import { t } from '../../i18n';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  IconMessageCircle,
  IconArrowRight,
  IconLock,
  IconX,
  IconFocus2,
  IconChevronDown,
} from '@tabler/icons-react';
import {
  type Draft,
  type Project,
  type Point,
  type Focus,
  type Finding,
  type Fact,
  api,
  useWedding,
  hierarchy,
  active,
} from './api';
import { getPhotoStyle, MOOD_ITEMS, palettes } from './catalog';
import { type RunAction } from './Dialogs';
import './preparation.css';
type Note = {
  id: string;
  anchor: string;
  body: string;
  author: string;
  resolved: boolean;
  revision: number;
  parentId?: string;
  mine: boolean;
};
type Props = {
  project: Project;
  draft: Draft;
  mode: string;
  switchMode: (m: string) => void;
  act: RunAction;
  refresh: () => Promise<void>;
  openDoc: (s: Focus) => void;
  inspector: (n: Point) => ReactNode;
  stale: boolean;
  busy: boolean;
  select: (id: string) => void;
};
function Notes({
  items,
  project,
  anchor,
  act,
  reload,
}: {
  items: Note[];
  project: Project;
  anchor: string;
  act: RunAction;
  reload: () => void;
}) {
  const [text, set] = useState('');
  const [target, edit] = useState<Note>();
  const [parent, reply] = useState<Note>();
  const update = async (n: Note, data: object) => {
    await api('annotations/' + n.id, { revision: n.revision, ...data }, 'PATCH');
    reload();
  };
  function cancel() {
    edit(undefined);
    reply(undefined);
    set('');
  }
  function send() {
    act(async () => {
      if (target) await update(target, { body: text });
      else
        await api('projects/' + project.id + '/annotations', {
          projectId: project.id,
          version: project.version,
          anchor,
          body: text,
          parentId: parent?.id,
        });
      cancel();
      reload();
    });
  }
  function item(n: Note) {
    return (
      <section className={'iv-note' + (n.resolved ? ' resolved' : '')} key={n.id}>
        <b>{n.author}</b>
        <p>{n.body}</p>
        <div className="yw-row">
          {n.mine && (
            <button
              onClick={() => {
                cancel();
                edit(n);
                set(n.body);
              }}
            >
              {t('编辑')}
            </button>
          )}
          {!n.parentId && (
            <>
              <button
                onClick={() => {
                  cancel();
                  reply(n);
                }}
              >
                {t('回复')}
              </button>
              <button onClick={() => act(() => update(n, { resolved: !n.resolved }))}>
                {n.resolved ? t('重新打开') : t('解决')}
              </button>
            </>
          )}
        </div>
        {!n.parentId && items.filter((r) => r.parentId === n.id).map(item)}
      </section>
    );
  }
  return (
    <div className="iv-notes">
      <h3>{t('团队批注')}</h3>
      <small>{t('仅授权团队可见 · 不发送给 AI')}</small>
      {items.filter((n) => !n.parentId).map(item)}
      {parent && (
        <p>
          {t('回复')} {parent.author}
        </p>
      )}
      <textarea
        aria-label={t('团队批注')}
        placeholder={t('记下现场细节或团队提醒…')}
        rows={3}
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      <div className="yw-row">
        <button className="yw-primary" disabled={!text.trim()} onClick={send}>
          {target ? t('保存批注') : parent ? t('发送回复') : t('添加批注')}
        </button>
        {(parent || target) && <button onClick={cancel}>{t('取消')}</button>}
      </div>
    </div>
  );
}
function Cards({ facts }: { facts: Fact[] }) {
  return (
    <div className="iv-cards">
      {facts.flatMap((f) =>
        f.text.split('、').map((name) => {
          const source = MOOD_ITEMS[f.q]?.find(([label]) => label === name)?.[1];
          const colors =
            f.q === '08.05' && Object.hasOwn(palettes, name) ? palettes[name] : undefined;
          if (source === undefined && !colors) return null;
          return (
            <figure key={f.id + name}>
              {source !== undefined ? (
                <div style={getPhotoStyle(source)} />
              ) : (
                <div>
                  {colors!.map((c, i) => (
                    <span style={{ background: c }} key={i} />
                  ))}
                </div>
              )}
              <figcaption>
                {f.label.slice(0, 1)} · {name}
              </figcaption>
            </figure>
          );
        }),
      )}
    </div>
  );
}
type Revision = {
  state: string;
  stage: string;
  error?: string;
  result?: {
    reply: string;
    changes: { id: string; content: string }[];
    paragraphs: { index: number; text: string }[];
  };
};
function Correction({ f, act, project, draft, refresh, busy, stale }: Props & { f: Finding }) {
  const [text, set] = useState('');
  const key = 'yiwan:correction:' + project.id + ':' + project.version + ':' + f.id;
  const [job, watch] = useState(() => sessionStorage.getItem(key) ?? '');
  const [poll, tick] = useState(!!job);
  const { data } = useWedding<Revision>(job ? 'runs/' + job : '', poll ? 2500 : false);
  useEffect(() => {
    if (data && !active(data as Parameters<typeof active>[0])) tick(false);
  }, [data]);
  const proposal = data?.state === 'DONE' && data.result?.changes ? data.result : undefined;
  return (
    <div>
      <h3>{t('修正理解')}</h3>
      <p>{f.text}</p>
      <textarea
        rows={3}
        placeholder={t('写下更准确的理解…')}
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      <small>{t('修正会发送给当前模型。确认采纳后保存为人工判断。')}</small>
      <button
        disabled={busy || stale || !text.trim() || poll}
        onClick={() =>
          act(async () => {
            const r = await api<{ id: string }>('findings/' + f.id + '/revise', {
              projectId: project.id,
              version: project.version,
              message: text,
            });
            sessionStorage.setItem(key, r.id);
            watch(r.id);
            tick(true);
            await refresh();
          })
        }
      >
        {t('预览关联调整')}
      </button>
      {data && <p>{data.error || data.stage}</p>}
      {proposal && (
        <>
          <p>{proposal.reply}</p>
          {proposal.paragraphs.map((p) => (
            <p key={p.index}>
              <del>{draft.preparation!.report[p.index]?.text}</del>
              <br />
              {p.text}
            </p>
          ))}
          {proposal.changes.map((c) => (
            <p key={c.id}>
              <del>{draft.tree.find((x) => x.id === c.id)?.content}</del>
              <br />
              {c.content}
            </p>
          ))}
          <button
            className="yw-primary"
            disabled={stale}
            onClick={() =>
              act(async () => {
                await api('suggestions/' + job + '/apply', {});
                sessionStorage.removeItem(key);
                watch('');
                set('');
                await refresh();
              })
            }
          >
            {t('采纳修正')}
          </button>
        </>
      )}
    </div>
  );
}
export default function Preparation(props: Props) {
  const { project, draft, act, select, mode, switchMode, inspector, openDoc } = props;
  const prep = draft.preparation!;
  const report = mode === 'report';
  const groups = hierarchy(draft.tree);
  const sections = groups.get(draft.tree[0].id) ?? [];
  const [anchor, focus] = useState('');
  const [focused, zen] = useState(false);
  const quiet = focused && !report;
  const [keyOnly, filter] = useState(false);
  const [nav, locate] = useState('');
  const [open, expand] = useState<string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const { data: allNotes = [], refetch } = useWedding<Note[]>(
    'projects/' + project.id + '/annotations',
    15000,
  );
  const rootKey = draft.tree[0].id + '-';
  const notes = allNotes
    .filter((n) => n.anchor.startsWith(rootKey) || draft.tree.some((x) => x.id === n.anchor))
    .map((n) => ({
      ...n,
      anchor: n.anchor.startsWith(rootKey) ? n.anchor.slice(rootKey.length) : n.anchor,
    }));
  const noteItems = notes.filter((n) => n.anchor === anchor);
  const finding = prep.findings.find((f) => f.id === anchor);
  const node = draft.tree.find((n) => n.id === anchor);
  const targets = (id: string) => prep.links.find((l) => l.id === id);
  const stored = 'yiwan:reading:' + project.id + ':' + mode;
  function jump(id: string) {
    scroll.current
      ?.querySelector<HTMLElement>('[data-part="' + CSS.escape(id) + '"]')
      ?.scrollIntoView({ block: 'start' });
  }
  function sync() {
    const el = scroll.current!;
    const current = [...el.querySelectorAll<HTMLElement>('[data-chapter]')]
      .filter((h) => h.getBoundingClientRect().top <= el.getBoundingClientRect().top + 94)
      .at(-1);
    locate(current?.dataset.chapter ?? '');
    sessionStorage.setItem(stored, String(el.scrollTop));
  }
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = Number(sessionStorage.getItem(stored) || 0);
  }, [stored]);
  function show(id: string) {
    focus(id);
    select(id);
    zen(false);
  }
  function openQuestion(id: string) {
    filter(false);
    switchMode('read');
    show(id);
    requestAnimationFrame(() => jump(id));
  }
  function noteButton(id: string) {
    const count = notes.filter((n) => n.anchor === id && !n.parentId && !n.resolved).length;
    return (
      <button onClick={() => show(id)}>
        <IconMessageCircle size={15} />
        {t('批注')}
        {count ? ' ' + count : ''}
      </button>
    );
  }
  function evidence(ids: string[]) {
    return draft.evidence
      .filter((e) => ids.includes(e.id))
      .map((e) => (
        <button
          key={e.id}
          onClick={() => openDoc({ id: e.surveyId, q: e.q, revision: e.revision })}
        >
          {e.label.split(' / ')[0]}
        </button>
      ));
  }
  function insight(f: Finding) {
    const routes = prep.links.filter((l) => l.findingIds.includes(f.id));
    return (
      <article key={f.id} className={f.internal ? 'iv-private' : ''}>
        <small>
          {f.internal ? <IconLock size={14} /> : null} {f.axis} · {f.subject} ·{' '}
          {f.human ? t('人工判断') : 'L' + f.depth}
        </small>
        <h3>{f.text}</h3>
        {f.inference && (
          <p>
            {t('待验证 ·')} {f.inference}
          </p>
        )}
        {f.gap && (
          <p>
            {t('信息缺口 ·')} {f.gap}
          </p>
        )}
        {!routes.length && !f.internal && (
          <p>
            {t('暂不询问 ·')}{' '}
            {prep.candidates.find((c) => c.findingIds.includes(f.id))?.reason || t('受限或已覆盖')}
          </p>
        )}
        <div className="yw-row">
          {evidence(f.evidenceIds)}
          {routes.map((l) => (
            <button key={l.id} onClick={() => openQuestion(l.id)}>
              {l.targets.join(' / ')}
              <IconArrowRight size={14} />
            </button>
          ))}
          <button onClick={() => show(f.id)}>{t('修正理解')}</button>
          {noteButton(f.id)}
        </div>
      </article>
    );
  }
  function draw(p: Point, sub = false): ReactNode {
    const children = groups.get(p.id) ?? [];
    const entry = targets(p.id);
    const important = p.priority === 'high' || entry?.mandatory || (!!entry && entry.score >= top);
    if (keyOnly && !important && !sub) return null;
    const expanded = open.includes(p.id);
    const toggle = () => expand(expanded ? open.filter((x) => x !== p.id) : [...open, p.id]);
    return (
      <article
        key={p.id}
        data-part={p.id}
        className={(sub ? 'iv-branch ' : '') + (anchor === p.id ? 'selected' : '')}
      >
        {!sub && entry?.transition && <p className="iv-transition">{entry.transition}</p>}
        <div className="iv-meta">
          <b>{entry?.targets.join(' · ')}</b> {p.title}
          {entry?.mandatory ? <em>{t('必要确认')}</em> : important ? <em>{t('重点')}</em> : null}
        </div>
        {p.condition && <p className="iv-condition">{p.condition}</p>}
        <button className="iv-question" aria-expanded={expanded} onClick={toggle}>
          {p.content || p.title}
        </button>
        {entry?.targets[0]?.startsWith('H') && (
          <Cards facts={draft.evidence.filter((f) => p.evidenceIds.includes(f.id))} />
        )}
        <div className="yw-row iv-actions">
          <button onClick={toggle}>
            <IconChevronDown size={14} />
            {expanded
              ? t('收起')
              : children.length
                ? children.length + ' ' + t('条追问')
                : t('提问依据')}
          </button>
          {!quiet && (
            <>
              <button onClick={() => show(p.id)}>{t('修改与讨论')}</button>
              {noteButton(p.id)}
            </>
          )}
        </div>
        {expanded && (
          <div className="iv-more">
            {!quiet && (
              <>
                {entry && (
                  <small>
                    {entry.mandatory ? t('单独确认') : t('线索评分') + ' ' + entry.score} ·{' '}
                    {entry.gain}
                  </small>
                )}
                {p.purpose && (
                  <p>
                    {t('目的 ·')} {p.purpose}
                  </p>
                )}
                {p.gap && (
                  <p>
                    {t('缺口 ·')} {p.gap}
                  </p>
                )}
                <div className="yw-row">{evidence(p.evidenceIds)}</div>
              </>
            )}
            {children.map((c) => draw(c, true))}
            {p.stopCondition && (
              <p className="iv-stop">
                {t('问到这里即可 ·')} {p.stopCondition}
              </p>
            )}
          </div>
        )}
      </article>
    );
  }
  const top = Math.max(0, ...prep.links.filter((x) => !x.mandatory).map((x) => x.score));
  const directory = report
    ? [...new Set(prep.report.map((s) => s.title)), t('依据与判断'), t('内部提示')].map((id) => ({
        title: id,
        id,
      }))
    : sections;
  return (
    <div className={'iv-layout' + (quiet ? ' quiet' : '') + (node || finding ? ' inspecting' : '')}>
      <nav>
        <strong>{report ? t('洞察目录') : t('访谈目录')}</strong>
        {directory.map((n, i) => (
          <button
            key={n.id}
            className={nav === n.id || (!nav && !i) ? 'picked' : ''}
            onClick={() => jump(n.id)}
          >
            {n.title}
          </button>
        ))}
        {!report && (
          <small>
            {t('试访预算 90 分钟')}
            <br />
            {t('已聊过的内容可跳过')}
          </small>
        )}
      </nav>
      <div className="iv-center">
        {!report && (
          <div className="iv-tools">
            <button className={keyOnly ? 'picked' : ''} onClick={() => filter(!keyOnly)}>
              {t('只看重点')}
            </button>
            <button onClick={() => expand(open.length ? [] : draft.tree.map((n) => n.id))}>
              {open.length ? t('全部收起') : t('展开追问')}
            </button>
            <button
              onClick={() => {
                zen(!quiet);
                focus('');
              }}
            >
              <IconFocus2 size={15} />
              {quiet ? t('退出专注') : t('专注阅读')}
            </button>
          </div>
        )}
        <div className="iv-paper" ref={scroll} onScroll={sync}>
          <div className="iv-measure">
            {(report || !sections.length) &&
              prep.review.map((r, i) => (
                <p key={i} className="iv-private">
                  {r}
                </p>
              ))}
            {report ? (
              <>
                {directory.map((n) => (
                  <section key={n.id} data-part={n.id} data-chapter={n.id}>
                    <h2>{n.title}</h2>
                    {prep.report
                      .filter((s) => s.title === n.id)
                      .map((s, i) => (
                        <article key={i}>
                          <p className="iv-report">{s.text}</p>
                          <div className="yw-row">
                            {s.findingIds.map((id) => (
                              <button key={id} onClick={() => show(id)}>
                                {id} · {prep.findings.find((f) => f.id === id)?.axis}
                              </button>
                            ))}
                          </div>
                        </article>
                      ))}
                    {n.id === t('依据与判断') &&
                      prep.findings.filter((f) => !f.internal).map(insight)}
                    {n.id === t('内部提示') && (
                      <>
                        <p>{t('仅供策划师参考，避免直接引用。')}</p>
                        {prep.findings.filter((f) => f.internal).map(insight)}
                      </>
                    )}
                  </section>
                ))}
              </>
            ) : (
              sections.map((s) => (
                <section key={s.id} data-part={s.id} data-chapter={s.id}>
                  <h2>
                    {s.title}
                    <small>
                      {t('约')} {prep.chapters.find((c) => s.title.startsWith(c.id))?.minutes}{' '}
                      {t('分钟')}
                    </small>
                  </h2>
                  {(groups.get(s.id) ?? []).map((p) => draw(p))}
                </section>
              ))
            )}
          </div>
        </div>
      </div>
      {!quiet && (
        <aside className="iv-side">
          {finding || node ? (
            <>
              <button className="iv-dismiss" onClick={() => focus('')} aria-label={t('收起详情')}>
                <IconX size={15} />
              </button>
              <small>{finding?.axis || node?.title}</small>
              <Notes
                key={'note' + anchor}
                items={noteItems}
                anchor={finding ? rootKey + anchor : anchor}
                project={project}
                act={act}
                reload={() => void refetch()}
              />
              {finding ? (
                <>
                  <div className="yw-row">{evidence(finding.evidenceIds)}</div>
                  <Correction {...props} f={finding} key={anchor} />
                </>
              ) : (
                node && inspector(node)
              )}
            </>
          ) : (
            <>
              <h3>{t('访谈准备')}</h3>
              <p>{t('点击问题查看条件追问。选择「修改与讨论」调整话术，或留下团队批注。')}</p>
              {prep.findings.some((f) => f.internal) && (
                <details className="iv-private">
                  <summary>{t('内部提示 · 仅策划师')}</summary>
                  {prep.findings
                    .filter((f) => f.internal)
                    .map((f) => (
                      <p key={f.id}>
                        {f.text} {f.inference} {f.gap}
                      </p>
                    ))}
                </details>
              )}
              <hr />
              <small>{t('未解决批注')}</small>
              {notes
                .filter((n) => !n.resolved && !n.parentId)
                .map((n) => (
                  <button
                    className="iv-thread"
                    key={n.id}
                    onClick={() => {
                      if (draft.tree.some((p) => p.id === n.anchor)) openQuestion(n.anchor);
                      else show(n.anchor);
                    }}
                  >
                    {n.author} · {n.body}
                  </button>
                ))}
            </>
          )}
        </aside>
      )}
    </div>
  );
}
