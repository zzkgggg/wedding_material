import { generating, GenerationProgress } from './GenerationProgress';
import Preparation from './Preparation';
import { t } from '../../i18n';
import { lazy, Suspense, useEffect, useState } from 'react';
import {
  IconArrowLeft,
  IconChevronRight,
  IconHistory,
  IconSend,
  IconFileText,
  IconCopy,
  IconWand,
  IconX,
} from '@tabler/icons-react';
import {
  active,
  api,
  date,
  markdown,
  status,
  types,
  useWedding,
  type Draft,
  type Focus,
  type Message,
  type Point,
  type Project,
  type Provider,
  type Run,
  type Settings,
  type State,
} from './api';
import { Confirm, Dialog, PairDialog, type RunAction } from './Dialogs';
const MindMap = lazy(() => import('./MindMap'));
type Props = {
  id: string;
  settings: Settings;
  back: () => void;
  openDoc: (f: Focus) => void;
  act: RunAction;
  generate: boolean;
  confirmed: () => void;
};
export function Workbench({ id, settings, back, openDoc, act, generate, confirmed }: Props) {
  const [mode, switchMode] = useState('read');
  const [panel, setPanel] = useState('map');
  const [selected, select] = useState('');
  const [modal, setModal] = useState(generate ? 'generate' : '');
  const [model, setModel] = useState('');
  const { data, error, refetch } = useWedding<State>('projects/' + id + '/outline', 30000);
  const initial = data?.run;
  const running = active(initial);
  const { data: progress, isError: reconnecting } = useWedding<Run>(
    running ? 'runs/' + initial!.id : '',
    2500,
  );
  const run = progress ?? initial;
  useEffect(() => {
    if (progress && !active(progress)) void refetch();
  }, [progress, refetch]);
  if (!data)
    return (
      <div className="yw-empty">
        <button onClick={back}>{t('返回')}</button>
        {error?.message || t('正在读取项目…')}
      </div>
    );
  const { project, outline, stale } = data;
  const draft =
    run?.kind === 'GENERATE' && run.checkpoint?.tree?.length && active(run)
      ? run.checkpoint
      : outline;
  const point = draft?.tree.find((n) => n.id === selected) ?? draft?.tree[0];
  const close = () => {
    setModal('');
    confirmed();
  };
  const refresh = async () => {
    close();
    await refetch();
  };
  const provider =
    settings.providers.find((p) => p.id === (model || outline?.provider.id)) ??
    settings.providers[0];
  const v2 = !!draft?.preparation;
  const firstGeneration = generating(run) && !outline;
  const reading = v2 && (mode === 'read' || mode === 'report');
  const completed = run?.kind === 'DISCUSS' && run.state === 'DONE' ? run.id : '';
  const inspector = (n: Point) => (
    <Inspector
      completed={completed}
      key={n.id}
      point={n}
      project={project}
      draft={draft!}
      openDoc={openDoc}
      act={act}
      refresh={refresh}
      disabled={running || !!stale}
      editable={!stale && draft === outline}
      provider={outline?.provider.name}
    />
  );
  return (
    <div className={'yw-work mode-' + panel}>
      <div className="yw-workbar">
        <button aria-label={t('返回项目')} onClick={back}>
          <IconArrowLeft size={17} /> {t('返回')}{' '}
        </button>
        <h2>{project.name}</h2>
        <select
          aria-label={t('生成模型')}
          value={provider.id}
          onChange={(e) => setModel(e.target.value)}
        >
          {settings.providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button onClick={() => setModal('versions')} disabled={!outline}>
          <IconHistory size={16} /> {t('历史版本')}{' '}
        </button>
        <button disabled={!outline || !!stale} onClick={() => setModal('preview')}>
          <IconFileText size={16} /> {t('大纲预览')}{' '}
        </button>
        <button className="yw-primary" disabled={running} onClick={() => setModal('generate')}>
          <IconWand size={16} />
          {outline ? t('生成新版本') : t('生成访谈大纲')}
        </button>
      </div>
      {v2 && (
        <div className="iv-tabs">
          {[
            ['report', t('洞察报告')],
            ['read', t('访谈执行稿')],
            ['map', t('访谈脑图')],
            ['docs', t('原始资料')],
          ].map(([key, label]) => (
            <button
              key={key}
              className={mode === key ? 'on' : ''}
              onClick={() => {
                switchMode(key);
                setPanel(key === 'docs' ? 'docs' : 'map');
              }}
            >
              {label}
            </button>
          ))}
          <small>
            V{project.version} · {outline?.provider.name}
          </small>
        </div>
      )}
      {!firstGeneration && !reading && (!v2 || mode === 'map') && (
        <div className="yw-mobile">
          {[
            ['docs', t('资料')],
            ['map', t('脑图')],
            ['chat', t('讨论')],
          ].map(([k, label]) => (
            <button key={k} className={panel === k ? 'picked' : ''} onClick={() => setPanel(k)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {generating(run) ? (
        <GenerationProgress
          run={run}
          settings={settings}
          compact={!!outline}
          reconnecting={reconnecting}
        />
      ) : (
        run &&
        (active(run) || run.error) && (
          <div className="yw-progress" role="status">
            {status(run, settings)}
            {run.error && (
              <button
                onClick={() =>
                  act(async () => {
                    await api('runs/' + run.id + '/retry', {});
                    await refresh();
                  })
                }
              >
                {' '}
                {t('重试')}{' '}
              </button>
            )}
          </div>
        )
      )}
      {stale && (
        <div className="yw-progress">
          {' '}
          {t('项目问卷已更改，当前大纲引用历史资料。请重新确认后生成新版本。')}{' '}
        </div>
      )}
      {firstGeneration ? null : reading && draft ? (
        <Preparation
          key={draft.tree[0].id}
          {...{ project, draft, mode, switchMode, act, refresh, openDoc, inspector, select }}
          stale={!!stale}
          busy={running}
        />
      ) : v2 && mode === 'docs' ? (
        <div className="iv-docs">
          <h2>{t('原始资料')}</h2>
          {project.surveys.map((s) => (
            <button key={s.id} onClick={() => openDoc(s)}>
              {s.seat ? 'B' : 'A'} · {s.name} <IconChevronRight size={16} />
            </button>
          ))}
          <button onClick={() => setModal('pair')}>{t('调整问卷与项目')}</button>
          <button onClick={() => setModal('generate')}>{t('查看生成范围')}</button>
        </div>
      ) : (
        <div className="yw-columns">
          <aside className="yw-sources">
            <div className="yw-subtitle">{t('原始资料')}</div>
            {project.surveys.map((s, i) => (
              <button key={s.id} onClick={() => openDoc(s)}>
                <span>{(s.seat ?? i) ? 'B' : 'A'}</span>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {s.attachmentCount} {t('份附件')}
                  </small>
                </div>
                <IconChevronRight size={14} />
              </button>
            ))}
            <button disabled={running} onClick={() => setModal('pair')}>
              {project.surveys.length === 1 ? t('＋ 关联另一份问卷') : t('调整问卷与项目')}
            </button>
            <hr />
            <div className="yw-subtitle">{t('访谈进度')}</div>
            {[
              t('读取问卷'),
              t('分析图文'),
              t('建立主干'),
              t('定位故事'),
              t('设计主问题'),
              t('生成追问'),
              t('去重与排序'),
            ].map((x, i) => {
              const points = draft?.tree ?? [];
              const done =
                i === 0 ||
                (i === 1 && !!draft?.evidence.length) ||
                (i >= 2 &&
                  i < 6 &&
                  points.some(
                    (n) => n.type === ['topic', 'story', 'question', 'followup'][i - 2],
                  )) ||
                (i === 6 && draft === outline && !!outline);
              return (
                <div className={'yw-step' + (done ? ' done' : '')} key={x}>
                  <span>{done ? '✓' : '○'}</span>
                  {x}
                </div>
              );
            })}
            {outline && (
              <>
                <hr />
                <small>
                  {' '}
                  {t('当前版本 V')}
                  {outline.version} · {outline.provider.name}
                </small>
              </>
            )}
          </aside>
          {draft && point ? (
            <Suspense fallback={<div className="yw-empty">{t('正在布局…')}</div>}>
              <MindMap
                links={draft.preparation?.links}
                tree={draft.tree}
                current={point.id}
                choose={(key) => {
                  select(key);
                  setPanel('chat');
                }}
              />
            </Suspense>
          ) : (
            <div className="yw-empty yw-placeholder">
              <IconWand size={38} stroke={1.2} />
              <h2>{running ? t('等待生成') : t('开始一份访谈大纲')}</h2>
              <p>{t('确认问卷和图片范围后，系统将生成洞察报告和访谈稿。')}</p>
              {!running && (
                <button
                  className="yw-primary"
                  disabled={running}
                  onClick={() => setModal('generate')}
                >
                  {' '}
                  {t('确认生成范围')}{' '}
                </button>
              )}
            </div>
          )}
          <aside className="yw-inspector">
            <button className="yw-hide" onClick={() => setPanel('map')}>
              <IconX size={16} /> {t('收起')}{' '}
            </button>
            {point && draft ? (
              <Inspector
                completed={completed}
                key={point.id + ':' + project.version}
                point={point}
                project={project}
                draft={draft}
                openDoc={openDoc}
                act={act}
                refresh={refresh}
                disabled={running || !!stale}
                editable={!stale && draft === outline}
                provider={outline?.provider.name}
              />
            ) : (
              <div className="yw-empty">{t('选择节点查看详情与讨论')}</div>
            )}
          </aside>
        </div>
      )}
      {modal === 'pair' && (
        <PairDialog project={project} close={close} done={() => void refresh()} act={act} />
      )}
      {modal === 'generate' && (
        <Confirm
          id={id}
          preferred={provider.id}
          settings={settings}
          act={act}
          close={close}
          started={() => void refresh()}
        />
      )}
      {modal === 'versions' && (
        <Versions project={project} close={close} act={act} refresh={refresh} disabled={running} />
      )}
      {modal === 'preview' && outline && !stale && (
        <Preview content={markdown(project.name, outline)} close={close} />
      )}
    </div>
  );
}
function Inspector({
  completed,
  point: p,
  project,
  draft,
  openDoc,
  act,
  refresh,
  disabled,
  editable,
  provider,
}: {
  point: Point;
  completed: string;
  project: Project;
  draft: Draft;
  openDoc: Props['openDoc'];
  act: RunAction;
  refresh: () => Promise<void>;
  disabled: boolean;
  editable: boolean;
  provider?: string;
}) {
  const [editing, edit] = useState(false);
  const [fields, change] = useState(p);
  const [original, begin] = useState(project.version);
  useEffect(() => {
    if (!editing) change(p);
  }, [p, editing]);
  const [input, set] = useState('');
  const { data: history, error } = useWedding<Message[]>(
    draft && project.version && editable
      ? 'nodes/' + p.id + '/messages?projectId=' + project.id
      : '',
    false,
    project.version + ':' + completed,
  );
  const base = { projectId: project.id, version: project.version };
  function send(message: string) {
    act(async () => {
      await api('nodes/' + p.id + '/discuss', { ...base, message });
      set('');
      await refresh();
    });
  }
  const labels = {
    title: t('标题'),
    content: t('内容'),
    purpose: t('提问目的'),
    condition: t('触发条件'),
    stopCondition: t('停止条件'),
  };
  return (
    <>
      <div className="yw-subtitle">
        {types[p.type]} · {p.origin === 'human' ? t('手动编辑') : 'Agent'}
        {p.priority === 'high' ? ' ' + t('· 重点') : ''}
      </div>
      {editing ? (
        <>
          <div className="yw-field">
            {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
              <label key={k}>
                {labels[k]}
                <textarea
                  rows={k === 'content' ? 4 : 2}
                  value={fields[k]}
                  onChange={(e) => change({ ...fields, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label>
            {t('同级顺序')}
            <input
              type="number"
              min={1}
              value={fields.order + 1}
              onChange={(e) =>
                change({ ...fields, order: Math.max(0, Number(e.target.value) - 1) })
              }
            />
          </label>
          {original !== project.version && <p>{t('版本已变化，请复制草稿并重新核对。')}</p>}
          <div className="yw-row">
            <button
              onClick={() => {
                change(p);
                edit(false);
              }}
            >
              {' '}
              {t('取消')}{' '}
            </button>
            <button
              className="yw-primary"
              onClick={() =>
                act(async () => {
                  const { title, content, purpose, condition, stopCondition } = fields;
                  await api(
                    'nodes/' + p.id,
                    {
                      ...base,
                      version: original,
                      order: fields.order,
                      title,
                      content,
                      purpose,
                      condition,
                      stopCondition,
                    },
                    'PATCH',
                  );
                  edit(false);
                  await refresh();
                })
              }
            >
              {' '}
              {t('保存修改')}{' '}
            </button>
          </div>
        </>
      ) : (
        <>
          <h3>{p.title}</h3>
          <p className="yw-question">{p.content}</p>
          {Object.entries({
            [t('目的')]: p.purpose,
            [t('待核实')]: p.gap,
            [t('推测')]: p.inference,
            [t('触发条件')]: p.condition,
            [t('停止条件')]: p.stopCondition,
          }).map(
            ([k, v]) =>
              v && (
                <p key={k}>
                  <b>{k}</b> {v}
                </p>
              ),
          )}
          <div className="yw-row">
            <button
              disabled={!editable}
              onClick={() => {
                begin(project.version);
                change(p);
                edit(true);
              }}
            >
              {' '}
              {t('修改内容')}{' '}
            </button>
            <button
              disabled={disabled}
              onClick={() =>
                send(t('请保留当前内容，用 append 模式进一步深挖，增加有价值的条件追问。'))
              }
            >
              {' '}
              {t('深挖')}{' '}
            </button>
            <button
              disabled={disabled}
              onClick={() =>
                send(t('请重新设计当前节点及子树，使用 replace 模式，保留原有层级逻辑。'))
              }
            >
              {' '}
              {t('重新生成分支')}{' '}
            </button>
          </div>
        </>
      )}
      {p.evidenceIds.length > 0 && (
        <>
          <hr />
          <div className="yw-subtitle">{t('问卷依据')}</div>
          {draft.evidence
            .filter((e) => p.evidenceIds.includes(e.id))
            .map((e) => (
              <button
                key={e.id}
                className="yw-fact"
                onClick={() => openDoc({ id: e.surveyId, q: e.q, revision: e.revision })}
              >
                <small>
                  {e.kind === 'fact' ? t('原答') : t('图片观察')} · {e.label}
                </small>
                {e.text}
              </button>
            ))}
        </>
      )}
      <hr />
      <div className="yw-subtitle">
        {t('节点讨论 ·')} {provider}
      </div>
      {error?.message}
      {history?.map((h) => (
        <div key={h.id} className="yw-message">
          <p>{h.message}</p>
          <div>{h.result.reply}</div>
          {h.result.mode !== 'discuss' && (
            <>
              <details open={!h.appliedVersion && h.baseVersion === project.version}>
                <summary>
                  {h.result.mode === 'replace'
                    ? t('替换整个分支')
                    : h.result.mode === 'append'
                      ? t('追加追问')
                      : t('修改建议')}
                </summary>
                <small>{t('当前')}</small>
                <p>
                  {p.title} · {p.content}
                </p>
                <small>
                  {t('建议')}
                  {h.result.order >= 0 ? ' ' + t('· 排序') + ' ' + (h.result.order + 1) : ''}
                </small>
                {h.result.nodes.map((n) => (
                  <p key={n.id}>
                    <strong>{n.title}</strong>{' '}
                    {[n.content, n.purpose, n.condition, n.stopCondition, n.inference, n.gap]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ))}
              </details>
              {h.appliedVersion ? (
                <small>
                  {t('已采纳 · V')}
                  {h.appliedVersion}
                </small>
              ) : h.baseVersion !== project.version ? (
                <small>{t('版本已变化，建议已过期')}</small>
              ) : (
                <button
                  className="yw-primary"
                  disabled={disabled}
                  onClick={() =>
                    act(async () => {
                      await api('suggestions/' + h.id + '/apply', {});
                      await refresh();
                    })
                  }
                >
                  {' '}
                  {t('采纳建议')}{' '}
                </button>
              )}
            </>
          )}
        </div>
      ))}
      <div className="yw-composer">
        <textarea
          rows={3}
          aria-label={t('节点讨论')}
          placeholder={t('想怎样调整这个访谈点？')}
          value={input}
          onChange={(e) => set(e.target.value)}
        />
        <button
          className="yw-primary"
          disabled={disabled || !input.trim()}
          onClick={() => send(input)}
        >
          <IconSend size={14} /> {t('发送')}{' '}
        </button>
      </div>
    </>
  );
}
function Preview({ content, close }: { content: string; close: () => void }) {
  const [hint, set] = useState(t('复制 Markdown'));
  return (
    <Dialog title={t('大纲预览')} close={close} large>
      <button
        onClick={() =>
          void navigator.clipboard.writeText(content).then(
            () => set(t('已复制')),
            () => set(t('请选中正文复制')),
          )
        }
      >
        <IconCopy size={15} />
        {hint}
      </button>
      <pre>{content}</pre>
    </Dialog>
  );
}
function Versions({
  project,
  close,
  act,
  refresh,
  disabled,
}: {
  project: Project;
  close: () => void;
  act: RunAction;
  refresh: () => Promise<void>;
  disabled: boolean;
}) {
  const { data, error } = useWedding<{ version: number; createdAt: string; provider: Provider }[]>(
    'projects/' + project.id + '/versions',
  );
  return (
    <Dialog title={t('历史版本')} close={close}>
      <p>{t('恢复会创建新版本，之后的修改仍会保留。')}</p>
      {error?.message}
      {data?.map((v) => (
        <div key={v.version} className="yw-user">
          V{v.version} {date(v.createdAt)} · {v.provider.name}
          {v.version === project.version ? (
            <small>{t('当前版本')}</small>
          ) : (
            <button
              disabled={disabled}
              onClick={() =>
                act(async () => {
                  await api('projects/' + project.id + '/restore', {
                    version: project.version,
                    target: v.version,
                  });
                  await refresh();
                })
              }
            >
              {' '}
              {t('恢复此版')}{' '}
            </button>
          )}
        </div>
      ))}
    </Dialog>
  );
}
