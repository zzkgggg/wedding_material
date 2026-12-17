import { t } from '../../i18n';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { IconX, IconLock, IconCheck, IconArrowUp, IconPhoto } from '@tabler/icons-react';
import {
  api,
  date,
  useWedding,
  type Doc,
  type Inputs,
  type Consent,
  type Project,
  type Settings,
  type Survey,
  type Provider,
  type Focus,
} from './api';
export const DialogAlert = createContext<ReactNode>(null);
export type RunAction = (fn: () => Promise<void>) => void;
export function Dialog({
  title,
  close,
  children,
  large = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  large?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dialogAlert = useContext(DialogAlert);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={'yw-dialog' + (large ? ' large' : '')}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label={t('关闭')} onClick={close}>
          <IconX size={18} />
        </button>
      </header>
      {dialogAlert}
      <div className="yw-content">{children}</div>
    </dialog>
  );
}
export function Reader({ focus, close }: { focus: Focus; close: () => void }) {
  const { data: d, error } = useWedding<Doc>(
    'questionnaires/' + focus.id + (focus.revision ? '?revision=' + focus.revision : ''),
  );
  const [zoom, setZoom] = useState('');
  useEffect(() => {
    if (d && focus.q)
      document.getElementById('answer-' + focus.q)?.scrollIntoView({ block: 'center' });
  }, [d, focus.q]);
  return (
    <Dialog title={d ? d.name + ' ' + t('· 新人问卷') : t('新人问卷')} close={close} large>
      {error?.message}
      {d && (
        <>
          <div className="yw-meta">
            {date(d.submittedAt)} {t('提交 ·')} {d.attachmentCount} {t('份附件')}{' '}
          </div>
          <div className="yw-chapters">
            {d.answers.map((a, i) =>
              a.chapter !== d.answers[i - 1]?.chapter ? (
                <button
                  key={i}
                  onClick={() => document.getElementById('answer-' + a.q)?.scrollIntoView()}
                >
                  {a.chapter.split(' ').at(-1)}
                </button>
              ) : null,
            )}
          </div>
          {d.answers.map((a, i) => {
            const f = a.fileId ? d.attachments.find((t) => t.id === a.fileId) : undefined;
            return (
              <div key={i} className={a.q === focus.q ? 'yw-target' : ''}>
                {a.chapter !== d.answers[i - 1]?.chapter && <h3>{a.chapter}</h3>}
                {a.q !== d.answers[i - 1]?.q && (
                  <h4 id={'answer-' + a.q}>
                    {a.q} {a.title}
                  </h4>
                )}
                <div className="yw-answer">
                  <span>{a.label}</span>
                  {(a.scope === 'internal' || a.scope === 'denied') && (
                    <small>
                      <IconLock size={12} />{' '}
                      {a.scope === 'internal'
                        ? t('仅供策划师 · 可授权内部分析')
                        : t('不发送给模型')}{' '}
                    </small>
                  )}
                  <p>{a.text}</p>
                  {f && (
                    <div className="yw-row">
                      {f.preview && (
                        <button className="yw-image" onClick={() => setZoom(f.id)}>
                          <img
                            loading="lazy"
                            alt={f.path}
                            src={'/api/wedding/attachments/' + f.id}
                          />
                        </button>
                      )}
                      {f.image && !f.preview && <small>{t('预览未生成')}</small>}
                      <a href={'/api/wedding/attachments/' + f.id + '?original=1'}>
                        {' '}
                        {t('下载原件 ·')} {f.path}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {zoom && (
            <Dialog title={t('图片预览')} close={() => setZoom('')} large>
              <img
                className="yw-full"
                alt={t('问卷照片')}
                src={'/api/wedding/attachments/' + zoom}
              />
              <a href={'/api/wedding/attachments/' + zoom + '?original=1'}>{t('下载原图')}</a>
            </Dialog>
          )}
        </>
      )}
    </Dialog>
  );
}
export function SettingsDialog({
  settings,
  close,
  act,
}: {
  settings: Settings;
  close: () => void;
  act: RunAction;
}) {
  const [items, set] = useState(settings.providers);
  const users =
    useWedding<{ id: string; username: string; email: string; enabled: boolean }[]>('access');
  function edit(index: number, p: Partial<Provider>) {
    set(items.map((x, i) => (i === index ? { ...x, ...p } : x)));
  }
  return (
    <Dialog title={t('模型与访问设置')} close={close}>
      <div className="yw-meta">
        {' '}
        {t('收件')} {settings.syncReady ? t('已配置') : t('未连接')} · Mac Codex{' '}
        {settings.codexOnline ? t('在线') : t('离线')} {t('· 兼容接口')}{' '}
        {settings.compatibleReady ? t('已配置') : t('未连接')}
      </div>
      <h3>{t('模型配置')}</h3>
      <p>{t('首项为默认模型。兼容接口地址与密钥由服务器管理。')}</p>
      {items.map((p, i) => (
        <div className="yw-field" key={p.id}>
          <div className="yw-row">
            <input
              aria-label={t('显示名称')}
              value={p.name}
              onChange={(e) => edit(i, { name: e.target.value })}
            />
            <select
              aria-label={t('供应商')}
              value={p.kind}
              onChange={(e) => edit(i, { kind: e.target.value as Provider['kind'] })}
            >
              <option value="codex">Mac Codex</option>
              <option value="compatible">{t('OpenAI 兼容')}</option>
            </select>
          </div>
          <input
            aria-label={t('模型名称')}
            placeholder={
              p.kind === 'codex' ? t('模型 ID · 留空使用 Codex 默认') : t('模型 ID · 必填')
            }
            value={p.model}
            onChange={(e) => edit(i, { model: e.target.value })}
          />
          <div className="yw-row">
            <label>
              <input
                type="checkbox"
                checked={p.vision}
                onChange={(e) => edit(i, { vision: e.target.checked })}
              />{' '}
              {t('支持图像')}{' '}
            </label>
            {i > 0 ? (
              <button onClick={() => set([p, ...items.filter((x) => x !== p)])}>
                <IconArrowUp size={14} /> {t('设为默认')}{' '}
              </button>
            ) : (
              <small>{t('默认')}</small>
            )}
            {items.length > 1 && (
              <button onClick={() => set(items.filter((x) => x !== p))}>{t('移除')}</button>
            )}
          </div>
        </div>
      ))}
      <div className="yw-row">
        <button
          onClick={() =>
            set([
              ...items,
              {
                id: crypto.randomUUID(),
                kind: 'compatible',
                model: '',
                name: t('新模型'),
                vision: true,
              },
            ])
          }
        >
          {' '}
          {t('添加模型')}{' '}
        </button>
        <button
          className="yw-primary"
          onClick={() =>
            act(async () => {
              await api('providers', items, 'PUT');
              close();
            })
          }
        >
          {' '}
          {t('保存配置')}{' '}
        </button>
      </div>
      <h3>{t('策划师访问权限')}</h3>
      <p>{t('管理员和获授权成员可以查看并编辑全部新人项目。')}</p>
      {users.error?.message}
      {users.data?.length === 0 && <small>{t('暂无普通成员')}</small>}
      {users.data?.map((u) => (
        <label className="yw-user" key={u.id}>
          <input
            type="checkbox"
            checked={u.enabled}
            onChange={() =>
              act(async () => {
                await api('access', { userId: u.id, enabled: !u.enabled }, 'PUT');
                await users.refetch();
              })
            }
          />
          {u.username} · {u.email}
        </label>
      ))}
    </Dialog>
  );
}
export function PairDialog({
  project,
  survey,
  close,
  done,
  act,
}: {
  project?: Project;
  survey?: Survey;
  close: () => void;
  done: (p: Project) => void;
  act: RunAction;
}) {
  const [chosen, setChosen] = useState<Survey[]>(project?.surveys ?? (survey ? [survey] : []));
  const [name, setName] = useState(project?.name ?? '');
  const [search, find] = useState('');
  const [page, setPage] = useState(1);
  const { data, error } = useWedding<Survey[]>(
    `questionnaires?search=${encodeURIComponent(search)}&page=${page}`,
  );
  return (
    <Dialog title={project ? t('调整项目问卷') : t('新建新人项目')} close={close}>
      <label>
        {' '}
        {t('项目名称')}{' '}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={chosen.map((x) => x.name).join(' & ') || t('选择问卷后自动命名')}
        />
      </label>
      <h3>
        {t('已选问卷 ·')} {chosen.length} / 2
      </h3>
      <div className="yw-row">
        {chosen.map((s) => (
          <button key={s.id} onClick={() => setChosen(chosen.filter((x) => x.id !== s.id))}>
            {s.name}
            <IconX size={14} />
          </button>
        ))}
      </div>
      <p>{t('可先用单份问卷，或手动选择另一半。调整后仍保留历史大纲。')}</p>
      <input
        placeholder={t('搜索问卷')}
        value={search}
        onChange={(e) => {
          find(e.target.value);
          setPage(1);
        }}
      />
      <div className="yw-options">
        {error?.message}
        {data?.map((s) => {
          const selected = chosen.some((x) => x.id === s.id);
          const linked = !!s.projectId && s.projectId !== project?.id;
          return (
            <button
              key={s.id}
              disabled={linked || (!selected && chosen.length === 2)}
              onClick={() =>
                setChosen(selected ? chosen.filter((x) => x.id !== s.id) : [...chosen, s])
              }
            >
              {selected && <IconCheck size={16} />}
              {s.name} · {date(s.submittedAt)} {linked ? t('已关联') : ''}
            </button>
          );
        })}
      </div>
      <Pages page={page} change={setPage} more={data?.length === 30} />
      <button
        className="yw-primary"
        disabled={!chosen.length}
        onClick={() =>
          act(async () => {
            const p = await api<Project>(
              project ? 'projects/' + project.id + '/questionnaires' : 'projects',
              {
                ids: chosen.map((x) => x.id),
                basis: project?.basis,
                name: name.trim() || chosen.map((x) => x.name).join(' & '),
              },
              project ? 'PUT' : 'POST',
            );
            done(p);
          })
        }
      >
        {' '}
        {t('保存项目')}{' '}
      </button>
    </Dialog>
  );
}
export function Pages({
  page,
  change,
  more,
}: {
  page: number;
  change: (p: number) => void;
  more: boolean;
}) {
  return page === 1 && !more ? null : (
    <div className="yw-row">
      <button disabled={page === 1} onClick={() => change(page - 1)}>
        {' '}
        {t('上一页')}{' '}
      </button>
      <small>
        {t('第')} {page} {t('页')}
      </small>
      <button disabled={!more} onClick={() => change(page + 1)}>
        {' '}
        {t('下一页')}{' '}
      </button>
    </div>
  );
}
export function Confirm({
  id,
  settings,
  close,
  started,
  act,
  preferred,
}: {
  id: string;
  settings: Settings;
  close: () => void;
  started: () => void;
  act: RunAction;
  preferred?: string;
}) {
  const { data, error, refetch } = useWedding<Inputs>('projects/' + id + '/inputs');
  const [draft, update] = useState<Consent[]>();
  const [changed, mark] = useState(false);
  const entries = draft ?? data?.options.map((o) => o.consent) ?? [];
  const fields = ['ai', 'common', 'design', 'display'] as const;
  const labels = [t('AI 分析'), t('共同讨论'), t('设计灵感'), t('公开表达')];
  function apply(field: (typeof fields)[number], value: boolean, rows: number[]) {
    update(
      entries.map((e, i) => {
        const item = data!.options[i];
        if (
          !rows.includes(i) ||
          item.denied ||
          (field !== 'ai' && item.privateOnly) ||
          (field === 'display' && !item.canDisplay)
        )
          return e;
        return {
          ...e,
          [field]: value,
          ...(field === 'ai' && !value ? { common: false } : {}),
          ...(field === 'common' && value ? { ai: true } : {}),
        };
      }),
    );
  }
  const [model, select] = useState(preferred || settings.providers[0].id);
  const provider = settings.providers.find((p) => p.id === model) ?? settings.providers[0];
  return (
    <Dialog title={t('确认生成范围')} close={close} large>
      {error?.message}
      {data && (
        <>
          <h3>{data.project.name}</h3>
          {data.project.surveys.map((s, i) => (
            <p key={s.id}>
              {(s.seat ?? i) ? 'B' : 'A'} · {s.name} {date(s.submittedAt)}
            </p>
          ))}
          <p>
            {t(
              '根据本人同意的范围登记。仅供策划师的资料可单独授权 AI 内部分析，不会写入共同问句。权限变更会停止旧任务，原稿保留为历史版本。',
            )}
          </p>
          {data.project.surveys.map((s) => {
            const rows = entries
              .map((e, i) => (e.surveyId === s.id ? i : -1))
              .filter((i) => i >= 0);
            return (
              <details
                key={s.id}
                className="iv-permissions"
                open={(!data.facts && !data.images) || undefined}
              >
                <summary>
                  {s.name} {t('· 分项授权（')}
                  {rows.filter((i) => entries[i].ai).length}/{rows.length}）
                </summary>
                <div className="iv-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('全部可选项目')}</th>
                        {fields.map((field, k) => {
                          const allowed = rows.filter((i) => {
                            const o = data.options[i];
                            return (
                              !o.denied &&
                              (field === 'ai' ||
                                (!o.privateOnly && (field !== 'display' || o.canDisplay)))
                            );
                          });
                          return (
                            <th key={field}>
                              <label>
                                <input
                                  type="checkbox"
                                  disabled={!allowed.length}
                                  checked={
                                    !!allowed.length && allowed.every((i) => entries[i][field])
                                  }
                                  onChange={(e) => apply(field, e.target.checked, allowed)}
                                />
                                {labels[k]}
                              </label>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((i) => {
                        const o = data.options[i],
                          c = entries[i];
                        return (
                          <tr key={i}>
                            <td>
                              {c.group} {o.title}
                              {o.denied
                                ? ' ' + t('· 未授权')
                                : o.privateOnly
                                  ? ' ' + t('· 内部')
                                  : ''}
                            </td>
                            {fields.map((f, k) => (
                              <td key={f}>
                                <input
                                  type="checkbox"
                                  aria-label={c.group + ' ' + labels[k]}
                                  disabled={
                                    o.denied ||
                                    (f !== 'ai' && o.privateOnly) ||
                                    (f === 'display' && !o.canDisplay)
                                  }
                                  checked={c[f]}
                                  onChange={(e) => apply(f, e.target.checked, [i])}
                                />
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}
          {draft ? (
            <button
              className="yw-primary"
              onClick={() =>
                act(async () => {
                  await api(
                    'projects/' + id + '/consents',
                    { basis: data.project.basis, entries },
                    'PUT',
                  );
                  await refetch();
                  update(undefined);
                  mark(true);
                })
              }
            >
              {t('保存授权并核对范围')}
            </button>
          ) : (
            changed && <small>{t('授权已保存')}</small>
          )}
          <div className="yw-field">
            <label>
              {' '}
              {t('模型')}{' '}
              <select value={provider.id} onChange={(e) => select(e.target.value)}>
                {settings.providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.model || t('默认')}
                  </option>
                ))}
              </select>
            </label>
            <div className="yw-row">
              <IconPhoto size={17} />
              {data.facts} {t('条文字 ·')} {data.images} {t('张照片')} {t('· 其中')} {data.internal}{' '}
              {t('项仅供内部参考')}{' '}
            </div>
            <details>
              <summary>
                {t('已排除')} {data.excluded.length} {t('项受限资料、权限字段或其他附件')}
              </summary>
              {data.excluded.map((x, i) => (
                <p key={i}>{x}</p>
              ))}
            </details>
          </div>
          <p>
            {' '}
            {t('请确认新人已同意把以上图文发送给')}{' '}
            {provider.kind === 'codex' ? t('OpenAI（通过本机 Codex）') : provider.name}{' '}
            {t('处理。将自动分析照片并生成新版本，保留已有大纲。')}{' '}
          </p>
          {provider.kind === 'codex' && !settings.codexOnline && (
            <p>{t('Mac 暂未连接，任务将等待计算节点上线。')}</p>
          )}
          {!!data.images && !provider.vision && <p>{t('此项目需要支持图像的模型。')}</p>}
          <button
            disabled={
              !!draft || (!!data.images && !provider.vision) || (!data.images && !data.facts)
            }
            className="yw-primary"
            onClick={() =>
              act(async () => {
                await api('projects/' + id + '/generate', {
                  version: data.project.version,
                  confirmedBasis: data.project.basis,
                  workflow: 'interview-v2',
                  provider,
                });
                started();
              })
            }
          >
            {' '}
            {t('确认并生成访谈大纲')}{' '}
          </button>
        </>
      )}
    </Dialog>
  );
}
