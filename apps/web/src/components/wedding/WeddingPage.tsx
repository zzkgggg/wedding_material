import { generating, phaseLabel } from './GenerationProgress';
import { t } from '../../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  IconArrowUpRight,
  IconChevronRight,
  IconClipboardList,
  IconDownload,
  IconFiles,
  IconFolderPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconWand,
} from '@tabler/icons-react';
import { ApiError } from '../../lib/api-error';
import {
  active,
  api,
  date,
  status,
  useWedding,
  type Focus,
  type Project,
  type Settings,
  type Survey,
} from './api';
import { subscribeStudioRoute } from '../../lib/studio-router';
import { DialogAlert, PairDialog, Pages, Reader, SettingsDialog, type RunAction } from './Dialogs';
import { Workbench } from './Workbench';
import './wedding.css';

const projectPath = () =>
  /^\/agent\/projects\/([\da-f-]+)\/?$/.exec(window.location.pathname)?.[1] ?? '';
export function WeddingPage({ onBackHome }: { onBackHome: () => void }) {
  const client = useQueryClient();
  const [project, select] = useState(projectPath);
  const [generate, confirm] = useState(false);
  const [doc, open] = useState<Focus>();
  const [modal, show] = useState('');
  const [source, setSource] = useState<Survey>();
  const [tab, setTab] = useState('questionnaires');
  const [page, setPage] = useState(1);
  const [search, find] = useState('');
  const [failure, fail] = useState('');
  const [alert, setAlert] = useState('');
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLElement>(null);
  const scroll = useRef(0);
  const [poll, setPoll] = useState(false);
  const watching = useRef(new Set<string>());
  const checked = useRef(0);
  const lastSync = useRef<string | undefined>(undefined);
  const { data: s, dataUpdatedAt, error } = useWedding<Settings>('providers', poll ? 2500 : 20000);
  const sync = s?.sync;
  const liveRuns = useMemo(
    () => new Map(s?.running?.map((run) => [run.projectId, run])),
    [s?.running],
  );
  const surveys = tab === 'questionnaires';
  const path =
    s?.providers && !project ? `${tab}?search=${encodeURIComponent(search)}&page=${page}` : '';
  const { data: rows, error: listError, isLoading } = useWedding<(Survey | Project)[]>(path);
  useEffect(() => {
    const running = active(sync);
    // One shared progress request covers every project on this page. Refresh the
    // page on completion only, including tasks started by a different planner.
    const pending = new Set<string>();
    for (const row of rows ?? []) {
      const p = 'surveys' in row ? row : row.project;
      const run = p?.runs[0];
      if (run && active(run)) pending.add(run.id);
      const live = p && liveRuns.get(p.id);
      if (live) pending.add(live.id);
    }
    const completed = [...watching.current].some((id) => !s?.running?.some((run) => run.id === id));
    watching.current = pending;
    if (path && completed && dataUpdatedAt !== checked.current)
      void client.invalidateQueries({ queryKey: ['wedding', path] });
    checked.current = dataUpdatedAt;
    if (
      !running &&
      sync &&
      lastSync.current !== sync.id &&
      path &&
      (poll || lastSync.current !== undefined)
    )
      void client.invalidateQueries({ queryKey: ['wedding', path] });
    if (!running) lastSync.current = sync?.id ?? '';
    setPoll(running || pending.size > 0);
  }, [sync, poll, client, path, rows, s, dataUpdatedAt, liveRuns]);
  useEffect(() => {
    const pageRoot = root.current;
    const clearAlert = () => setAlert('');
    pageRoot?.addEventListener('close', clearAlert, true);
    const pop = () => {
      select(projectPath());
      show('');
      open(undefined);
      confirm(false);
    };
    const unsubscribe = subscribeStudioRoute(pop);
    return () => {
      unsubscribe();
      pageRoot?.removeEventListener('close', clearAlert, true);
    };
  }, []);
  useEffect(() => {
    if (rows && root.current && scroll.current) {
      root.current.scrollTop = scroll.current;
      scroll.current = 0;
    }
  }, [rows]);
  function go(id = '', generate = false) {
    if (!project) scroll.current = root.current?.scrollTop ?? 0;
    history.pushState(null, '', id ? '/agent/projects/' + id : '/agent');
    select(id);
    confirm(generate);
    show('');
    open(undefined);
  }
  const act: RunAction = (fn) => {
    if (busy) return;
    setBusy(true);
    fail('');
    setAlert('');
    void fn()
      .then(async () => {
        await client.invalidateQueries({ queryKey: ['wedding', 'providers'] });
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : t('操作失败，请稍后重试。');
        const dialog = root.current?.querySelector('dialog[open] .yw-content');
        if (dialog) setAlert(msg);
        else fail(msg);
      })
      .finally(() => setBusy(false));
  };
  function generateFrom(q: Survey) {
    if (q.projectId) {
      go(q.projectId, true);
      return;
    }
    act(async () => {
      const p = await api<Project>('projects', { name: q.name, ids: [q.id] });
      go(p.id, true);
    });
  }
  const retry = (key?: string) =>
    act(async () => {
      await api('sync', { key });
    });
  return (
    <DialogAlert.Provider
      value={
        alert && (
          <div className="yw-error" role="alert">
            {alert}
            <button onClick={() => setAlert('')}>{t('关闭')}</button>
          </div>
        )
      }
    >
      <main className="yw" ref={root} data-testid="wedding-agent-page" aria-busy={busy}>
        {failure && (
          <div className="yw-error" role="alert">
            {failure}
            <button onClick={() => fail('')}>{t('关闭')}</button>
          </div>
        )}
        {error || !s?.providers ? (
          <div className="yw-empty">
            <h2>{t('婚策创意 Agent')}</h2>
            <p>
              {error instanceof ApiError && error.status === 404
                ? t('请联系管理员开通策划师访问权限。')
                : error?.message || t('正在连接工作区…')}
            </p>
            <button onClick={onBackHome}>{t('返回主页')}</button>
          </div>
        ) : project ? (
          <Workbench
            key={project}
            id={project}
            settings={s}
            back={() => go()}
            openDoc={open}
            act={act}
            generate={generate}
            confirmed={() => confirm(false)}
          />
        ) : (
          <div className="yw-inbox">
            <header className="yw-hero">
              <div>
                <div className="yw-kicker">YIWAN / STORY TO SPACE</div>
                <h1>{t('婚策创意 Agent')}</h1>
              </div>
              <div className="yw-row">
                {s.admin && (
                  <button onClick={() => show('settings')}>
                    <IconSettings size={16} /> {t('模型与权限')}{' '}
                  </button>
                )}
                <button
                  className="yw-primary"
                  disabled={active(sync) || busy}
                  onClick={() => retry()}
                >
                  <IconRefresh size={16} />
                  {active(sync) ? t('更新中…') : t('更新')}
                </button>
              </div>
            </header>
            <div className="yw-stages">
              <strong>
                <span>STEP 01</span> {t('问卷')} <IconChevronRight size={14} /> {t('访谈大纲')}{' '}
              </strong>
              <div>
                <span>STEP 02</span> {t('元素设计图 · 开发中')}{' '}
              </div>
            </div>
            <div className="yw-actions">
              <div className="yw-tabs">
                {['questionnaires', 'projects'].map((k, i) => (
                  <button
                    key={k}
                    className={tab === k ? 'picked' : ''}
                    onClick={() => {
                      setTab(k);
                      setPage(1);
                      find('');
                    }}
                  >
                    {i ? <IconFiles size={16} /> : <IconClipboardList size={16} />}
                    {i ? t('新人项目') : t('全部问卷')}
                  </button>
                ))}
              </div>
              <label className="yw-search">
                <IconSearch size={16} />
                <input
                  type="search"
                  placeholder={t('搜索新人或项目')}
                  value={search}
                  onChange={(e) => {
                    find(e.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <button
                onClick={() => {
                  setSource(undefined);
                  show('pair');
                }}
              >
                <IconFolderPlus size={16} /> {t('新建项目')}{' '}
              </button>
            </div>
            <div className="yw-meta">
              <span>
                <i className={s.codexOnline ? 'online' : ''} />
                {s.providers[0].name} · {s.codexOnline ? t('Mac 在线') : t('Mac 离线')}
              </span>
              <span>
                {sync
                  ? active(sync)
                    ? status(sync, s)
                    : sync.error ||
                      t('最近更新') +
                        ' ' +
                        date(sync.finishedAt!) +
                        ' ' +
                        t('新增') +
                        ' ' +
                        (sync.result?.added ?? 0) +
                        ' ' +
                        t('· 变化') +
                        ' ' +
                        (sync.result?.changed ?? 0) +
                        ' ' +
                        t('· 跳过') +
                        ' ' +
                        (sync.result?.skipped ?? 0) +
                        ' ' +
                        t('· 失败') +
                        ' ' +
                        (sync.result?.failures?.length ?? 0)
                  : s.syncReady
                    ? t('等待首次更新')
                    : t('收件服务尚未就绪')}
              </span>
            </div>
            {sync?.result?.failures?.map((f) => (
              <div key={f.key} className="yw-error">
                {f.key.split('/').pop()} · {f.reason}
                <button onClick={() => retry(f.key)}>{t('单独重试')}</button>
              </div>
            ))}
            <section className="yw-table">
              <div className="yw-line yw-heading">
                {(surveys
                  ? [t('新人姓名'), t('提交时间'), t('附件'), t('所属项目'), t('状态'), t('操作')]
                  : [t('项目名称'), t('最近编辑'), t('问卷'), t('当前版本'), t('状态'), t('操作')]
                ).map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
              {listError ? (
                <div className="yw-empty">{listError.message}</div>
              ) : !rows?.length ? (
                <div className="yw-empty">
                  <IconDownload size={32} stroke={1.2} />
                  <h2>
                    {isLoading
                      ? t('正在读取…')
                      : search
                        ? t('没有匹配的结果')
                        : surveys
                          ? t('还没有收到问卷')
                          : t('还没有新人项目')}
                  </h2>
                  <p>
                    {search
                      ? t('试试其他姓名或项目名称')
                      : surveys
                        ? t('点击更新，从问卷站同步新提交的答卷与照片。')
                        : t('从问卷生成访谈大纲，或新建项目关联双方问卷。')}
                  </p>
                </div>
              ) : (
                rows.map((item) => {
                  const q = 'submittedAt' in item ? item : undefined;
                  const p = 'surveys' in item ? item : item.project;
                  const run = (p && liveRuns.get(p.id)) ?? p?.runs[0];
                  return (
                    <div className="yw-line" key={item.id}>
                      <button className="yw-name" onClick={() => (q ? open(q) : go(item.id))}>
                        <span>{item.name.slice(0, 1)}</span>
                        {item.name}
                        <IconArrowUpRight size={13} />
                      </button>
                      <time>{date('submittedAt' in item ? item.submittedAt : item.updatedAt)}</time>
                      <span>
                        {q
                          ? q.attachmentCount + ' ' + t('份附件')
                          : p?.surveys.length + ' ' + t('份问卷')}
                      </span>
                      {q ? (
                        p ? (
                          <button className="yw-link" onClick={() => go(p.id)}>
                            {p.name}
                          </button>
                        ) : (
                          <button
                            className="yw-link"
                            onClick={() => {
                              setSource(q);
                              show('pair');
                            }}
                          >
                            {' '}
                            {t('＋ 关联项目')}{' '}
                          </button>
                        )
                      ) : (
                        <span>V{p?.version}</span>
                      )}
                      <span>
                        <small
                          className={
                            'yw-pill' + (active(run) ? ' running' : p?.version ? ' ready' : '')
                          }
                        >
                          {active(run)
                            ? [generating(run) ? phaseLabel(run) : '', status(run, s)]
                                .filter(Boolean)
                                .join(' ')
                            : run?.error
                              ? t('需重试')
                              : p?.version
                                ? t('已生成')
                                : t('待生成')}
                        </small>
                      </span>
                      <div className="yw-row">
                        {p && (p.version > 0 || run) && (
                          <button onClick={() => go(p.id)}>
                            {active(run) ? t('进度') : t('查看')}
                          </button>
                        )}
                        <button
                          aria-label={t('生成访谈大纲')}
                          title={t('生成访谈大纲')}
                          disabled={active(run)}
                          onClick={() => (q ? generateFrom(q) : go(item.id, true))}
                        >
                          <IconWand size={15} />
                          {p?.version ? t('再生成') : t('生成访谈大纲')}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </section>
            <Pages page={page} change={setPage} more={rows?.length === 30} />
          </div>
        )}
        {doc && <Reader focus={doc} close={() => open(undefined)} />}
        {modal === 'settings' && s?.admin && (
          <SettingsDialog settings={s} act={act} close={() => show('')} />
        )}
        {modal === 'pair' && (
          <PairDialog survey={source} act={act} close={() => show('')} done={(p) => go(p.id)} />
        )}
      </main>
    </DialogAlert.Provider>
  );
}
