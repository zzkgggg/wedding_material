import { observeAcceptedOperation } from '../../lib/accepted-operation';
import { useProgressQueryInterval } from '../../lib/useRefreshPolicy';
import { createEagleQueryKeys } from './eagle-query-keys';
import { useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconInbox,
  IconRefresh,
  IconShieldCheck,
  IconX,
} from '@tabler/icons-react';
import { t } from '../../i18n';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import {
  cancelLibraryAgentRequest,
  getLibraryAgentRequest,
  getLibraryAgentRequestHistory,
  listLibraryAgentKinds,
  listLibraryAgentRequests,
  libraryAgentPreviewUrl,
  reviewLibraryAgentRequest,
  reviewLibraryAgentRequestItem,
  undoLibraryAgentRequestItem,
  type LibraryAgentEvent,
  type LibraryAgentRequest,
  type LibraryAgentRequestItem,
  type LibraryAgentRequestSummary,
  type LibraryAgentReviewAction,
} from '../../lib/library-agent-api';
import styles from './LibraryAgentReview.module.css';
import { LibraryAgentInstructions } from './LibraryAgentInstructions';

const statusLabel = (status: LibraryAgentRequestItem['status']) =>
  ({
    PENDING: t('待审批'),
    FAILED: t('执行失败'),
    ACCEPTED: t('已同意并执行'),
    REJECTED: t('已拒绝'),
    UNDONE: t('已撤销'),
  })[status];
const pending = (row: LibraryAgentRequestSummary) =>
  row.status === 'OPEN' && (row.pendingCount ?? 0) + (row.retryCount ?? 0) > 0;

export function LibraryAgentReview({ includePrivate = false }: { includePrivate?: boolean }) {
  const { ownerId } = useLibraryWorkspace();
  const client = useQueryClient();
  const key = createEagleQueryKeys(ownerId).agent(includePrivate);
  const [requestId, setRequestId] = useState('');
  const [filter, setFilter] = useState<'pending' | 'done' | 'all'>('pending');
  const kinds = useQuery({
    queryKey: [...key, 'kinds'],
    queryFn: ({ signal }) => listLibraryAgentKinds(signal),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const kindLabels = new Map((kinds.data?.items ?? []).map((entry) => [entry.kind, entry.label]));
  const kindLabel = (kind: string) => kindLabels.get(kind) ?? kind;
  const requests = useInfiniteQuery({
    queryKey: [...key, 'requests'],
    queryFn: ({ pageParam, signal }) => listLibraryAgentRequests(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    refetchOnWindowFocus: false,
  });
  const progressInterval = useProgressQueryInterval<LibraryAgentRequest>(
    (value) => value.items.some((item) => item.operation !== null),
    (value) => value.items.map((item) => [item.id, item.status]),
  );
  const detail = useQuery({
    queryKey: [...key, 'request', requestId],
    queryFn: ({ signal }) => getLibraryAgentRequest(requestId, signal),
    enabled: Boolean(requestId),
    refetchInterval: progressInterval,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const rows =
    requests.data?.pages.flatMap((page) => page.items).filter((row) => row.assetCount > 0) ?? [];
  const visible = rows.filter(
    (row) => filter === 'all' || (filter === 'pending' ? pending(row) : !pending(row)),
  );
  async function refresh() {
    // Invalidate library views for their next visit without waiting for unrelated statistics.
    await client.invalidateQueries({
      queryKey: createEagleQueryKeys(ownerId).owner,
      refetchType: 'none',
    });
    await Promise.all([
      client.invalidateQueries({ queryKey: [...key, 'requests'] }),
      ...(requestId
        ? [
            client.invalidateQueries({ queryKey: [...key, 'request', requestId] }),
            client.invalidateQueries({ queryKey: [...key, 'history', requestId] }),
          ]
        : []),
    ]);
  }
  return (
    <section className={styles.panel} aria-label={t('整理审批')}>
      <header className={styles.intro}>
        <IconShieldCheck size={21} aria-hidden />
        <div>
          <h2>{t('由 Agent 提议，由你决定')}</h2>
          <p>{t('申请不会自动执行。你可以同意建议，也可以选中素材直接处理。')}</p>
        </div>
      </header>
      {!requestId && <LibraryAgentInstructions key={ownerId} ownerId={ownerId} />}
      {requestId ? (
        <button className={styles.back} type="button" onClick={() => setRequestId('')}>
          <IconArrowLeft size={14} aria-hidden />
          {t('返回申请列表')}
        </button>
      ) : (
        <div className={styles.toolbar}>
          <div role="group" aria-label={t('申请状态')} className={styles.tabs}>
            {(['pending', 'done', 'all'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {value === 'pending' ? t('待处理') : value === 'done' ? t('已处理') : t('全部')}
              </button>
            ))}
          </div>
          <span>{t('已加载 {{value1}} 份申请', { value1: rows.length })}</span>
          <button type="button" aria-label={t('刷新申请')} onClick={() => void refresh()}>
            <IconRefresh size={15} aria-hidden />
          </button>
        </div>
      )}
      {(requests.error || detail.error) && (
        <p role="alert">{requests.error?.message || detail.error?.message}</p>
      )}
      {!requestId && requests.isPending && <p role="status">{t('正在加载申请…')}</p>}
      {!requestId && !requests.isPending && !requests.isError && !visible.length && (
        <div className={styles.empty}>
          <IconInbox size={32} aria-hidden />
          <h3>{t('这里暂时没有申请')}</h3>
          <p>
            {t(
              '让 Agent 将整理建议按批提交到这里。你可以整批同意，也可以排除部分素材；无需逐张回复 Agent。',
            )}
          </p>
        </div>
      )}
      {!requestId && (
        <div className={styles.requests}>
          {visible.map((row) => (
            <button
              type="button"
              className={styles.request}
              key={row.id}
              onClick={() => setRequestId(row.id)}
            >
              <div className={styles.requestTop}>
                <span className={styles.number}>
                  {t('建议 {{value1}}', { value1: row.number })}
                </span>
                <span className={styles.kind}>{kindLabel(row.kind)}</span>
                <span>{t('{{value1}} 项', { value1: row.assetCount })}</span>
                <span className={styles.badge}>{pending(row) ? t('待审批') : t('已处理')}</span>
              </div>
              <h3>{row.title || kindLabel(row.kind)}</h3>
              <p>{row.rationale || t('查看 Agent 提交的逐项理由和依据。')}</p>
              {!!row.coverIds?.length && (
                <div className={styles.covers}>
                  {row.coverIds.map((id) => (
                    <img key={id} src={libraryAgentPreviewUrl(id)} loading="lazy" alt="" />
                  ))}
                </div>
              )}
              <div className={styles.requestBottom}>
                <span>
                  {t('待审批 {{value1}} · 已执行 {{value2}}', {
                    value1: row.pendingCount ?? 0,
                    value2: row.acceptedCount ?? 0,
                  })}
                </span>
                <span>
                  {t('查看申请')} <IconArrowRight size={13} aria-hidden />
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
      {!requestId && requests.hasNextPage && (
        <button
          type="button"
          className={styles.more}
          disabled={requests.isFetchingNextPage}
          onClick={() => void requests.fetchNextPage()}
        >
          {t('载入更多申请')}
        </button>
      )}
      {requestId && detail.isPending && <p role="status">{t('正在加载申请…')}</p>}
      {requestId && detail.data && (
        <RequestDetail
          key={`${ownerId}:${requestId}`}
          request={detail.data}
          kindLabel={kindLabel}
          includePrivate={includePrivate}
          refresh={refresh}
        />
      )}
    </section>
  );
}
function RequestDetail({
  request,
  kindLabel,
  includePrivate,
  refresh,
}: {
  request: LibraryAgentRequest;
  kindLabel: (kind: string) => string;
  includePrivate: boolean;
  refresh: () => Promise<void>;
}) {
  const { ownerId } = useLibraryWorkspace();
  const client = useQueryClient();
  const closed = request.status !== 'OPEN';
  const selectable = request.items.filter((item) => item.status === 'PENDING');
  const [selected, setSelected] = useState(() => new Set(selectable.map((item) => item.id)));
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const anchor = useRef<string | null>(null);
  const chosen = selectable.filter((item) => selected.has(item.id));
  const shown = expanded ? request.items : request.items.slice(0, 12);
  const failedCount = request.items.filter((item) => item.status === 'FAILED').length;
  function choose(id: string, additive = false, range = false) {
    if (busy || !selectable.some((item) => item.id === id)) return;
    const previousAnchor = anchor.current;
    anchor.current = id;
    setSelected((current) => {
      if (range && previousAnchor) {
        const ids = selectable.map((item) => item.id),
          a = ids.indexOf(previousAnchor),
          b = ids.indexOf(id);
        if (a >= 0 && b >= 0)
          return new Set([...current, ...ids.slice(Math.min(a, b), Math.max(a, b) + 1)]);
      }
      if (!additive) return new Set([id]);
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  async function submit(run: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const outcome = await run();
      setSelected(new Set());
      if (observeAcceptedOperation(client, ownerId, 'MATERIAL', outcome)) {
        setMessage(t('任务已加入后台队列，可在任务中心查看进度。'));
        return;
      }
      void refresh().catch(() => undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('操作失败'));
    } finally {
      setBusy(false);
    }
  }
  const review = (action: LibraryAgentReviewAction) => {
    // Rejection only applies to items still waiting; approvals cover the selection.
    const ids = chosen
      .filter((item) => action === 'ACCEPT' || item.status === 'PENDING')
      .map((item) => item.id);
    if (!ids.length) return;
    void submit(() => reviewLibraryAgentRequest(request.id, ids, action));
  };
  const reviewItem = (item: LibraryAgentRequestItem, action: LibraryAgentReviewAction) =>
    submit(() => reviewLibraryAgentRequestItem(request.id, item.id, action));
  const undoItem = (item: LibraryAgentRequestItem) =>
    submit(() => undoLibraryAgentRequestItem(request.id, item.id));
  const cancel = () => submit(() => cancelLibraryAgentRequest(request.id));
  return (
    <section className={styles.detail} aria-label={t('申请详情')}>
      <div className={styles.requestTop}>
        <span className={styles.number}>{t('建议 {{value1}}', { value1: request.number })}</span>
        <span className={styles.kind}>{kindLabel(request.kind)}</span>
        <span>{t('{{value1}} 项', { value1: request.items.length })}</span>
      </div>
      <h2>{request.title || kindLabel(request.kind)}</h2>
      <p className={styles.reason}>
        {request.rationale || t('查看下方逐项理由和依据，再决定是否同意。')}
      </p>
      <div className={styles.effect}>
        {t('同意后由后台执行；执行结果会回到这份申请的每一项上。')}
      </div>
      {closed && <p role="status">{t('申请已关闭或过期，不能执行新操作。')}</p>}
      {Boolean(selectable.length) && (
        <div className={styles.approvalBar}>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={chosen.length === selectable.length}
              onChange={(event) =>
                setSelected(new Set(event.target.checked ? selectable.map((item) => item.id) : []))
              }
            />
            {t('全选')}
          </label>
          <span>
            {t('已选 {{value1}} / {{value2}} 项', {
              value1: chosen.length,
              value2: selectable.length,
            })}
          </span>
          <button
            className={styles.agree}
            type="button"
            disabled={busy || closed || !chosen.length}
            onClick={() => review('ACCEPT')}
          >
            {busy ? t('正在执行…') : t('同意选中申请')}
          </button>
          <button
            type="button"
            disabled={busy || closed || !chosen.some((item) => item.status === 'PENDING')}
            onClick={() => review('REJECT')}
          >
            {t('拒绝选中申请')}
          </button>
          <button type="button" disabled={busy || closed} onClick={() => void cancel()}>
            {t('取消申请')}
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {failedCount > 0 && (
        <div className={styles.result} role="alert">
          <p>
            {t('这份申请中有 {{value1}} 项执行失败，可对单项重试或撤销。', { value1: failedCount })}
          </p>
        </div>
      )}
      <div className={styles.photoGrid}>
        {shown.map((item) => (
          <article
            className={styles.photo}
            key={item.id}
            data-selected={selected.has(item.id)}
            onClick={(event) => {
              if (!(event.target as HTMLElement).closest('button,input,summary,details,a,pre'))
                choose(item.id, event.ctrlKey || event.metaKey, event.shiftKey);
            }}
          >
            <span className={styles.photoNumber}>
              {request.number}.{item.number}
            </span>
            <div className={styles.image}>
              <ItemPreview item={item} />
              {item.status === 'PENDING' && (
                <input
                  type="checkbox"
                  disabled={busy || closed}
                  aria-label={t('选择 {{value1}}', {
                    value1: `${request.number}.${item.number}`,
                  })}
                  checked={selected.has(item.id)}
                  onChange={(event) =>
                    setSelected((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(item.id);
                      else next.delete(item.id);
                      return next;
                    })
                  }
                />
              )}
            </div>
            <div className={styles.photoBody}>
              <h3>{item.asset?.name || t('素材')}</h3>
              <span className={styles.itemStatus}>{statusLabel(item.status)}</span>
              {item.rationale && <p>{item.rationale}</p>}
              <details>
                <summary>{t('建议内容')}</summary>
                <pre>{JSON.stringify(item.value, null, 2)}</pre>
              </details>
              {item.status === 'PENDING' && !closed && (
                <div className={styles.itemActions}>
                  <button
                    type="button"
                    aria-label={t('同意 {{value1}}', {
                      value1: `${request.number}.${item.number}`,
                    })}
                    disabled={busy}
                    onClick={() => void reviewItem(item, 'ACCEPT')}
                  >
                    {t('同意')}
                  </button>
                  <button
                    type="button"
                    aria-label={t('拒绝 {{value1}}', {
                      value1: `${request.number}.${item.number}`,
                    })}
                    disabled={busy}
                    onClick={() => void reviewItem(item, 'REJECT')}
                  >
                    {t('拒绝')}
                  </button>
                </div>
              )}
              {item.status === 'ACCEPTED' && (
                <button type="button" disabled={busy} onClick={() => void undoItem(item)}>
                  {t('撤销此项操作')}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {!expanded && request.items.length > 12 && (
        <button className={styles.more} type="button" onClick={() => setExpanded(true)}>
          {t('展开全部 {{value1}} 项', { value1: request.items.length })}
        </button>
      )}
      <RequestHistory request={request} includePrivate={includePrivate} />
    </section>
  );
}

function ItemPreview({ item }: { item: LibraryAgentRequestItem }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const available = Boolean(item.asset?.previewId && !item.asset.deletedAt);
  // Keep an already decoded preview for this mounted review card; never refetch a deleted source.
  if (item.asset && !failed && (available || loaded))
    return (
      <img
        loading="lazy"
        src={libraryAgentPreviewUrl(item.asset.id)}
        alt={item.asset.name}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    );
  const completed = item.status === 'ACCEPTED' || Boolean(item.asset?.deletedAt);
  return (
    <span>
      {completed ? <IconCheck size={18} aria-hidden /> : <IconX size={18} aria-hidden />}
      {t('预览暂不可用')}
    </span>
  );
}

const historyLabels: Record<LibraryAgentEvent['action'], () => string> = {
  SUBMITTED: () => t('提交申请'),
  EXECUTED: () => t('执行成功'),
  EXECUTION_FAILED: () => t('执行失败'),
  REJECTED: () => t('拒绝申请'),
  UNDONE: () => t('撤销成功'),
  CANCELLED: () => t('取消申请'),
  REVIEW_FAILED: () => t('审核执行失败'),
  UNDO_FAILED: () => t('撤销失败'),
};

function RequestHistory({
  request,
  includePrivate,
}: {
  request: LibraryAgentRequest;
  includePrivate: boolean;
}) {
  const { ownerId } = useLibraryWorkspace();
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useInfiniteQuery({
    queryKey: [...createEagleQueryKeys(ownerId).agentRequestHistory(includePrivate, request.id)],
    queryFn: ({ pageParam, signal }) =>
      getLibraryAgentRequestHistory(request.id, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    enabled: historyOpen,
    refetchOnWindowFocus: false,
  });
  const itemNumber = (itemId: string | null) => {
    if (!itemId) return null;
    const item = request.items.find((entry) => entry.id === itemId);
    return item ? `${request.number}.${item.number}` : null;
  };
  return (
    <details
      className={styles.history}
      onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
    >
      <summary>{t('操作记录')}</summary>
      <p>{t('记录提交、人工决定、执行与撤销；撤销不会删除原记录。')}</p>
      {history.isPending && <p role="status">{t('正在加载操作记录…')}</p>}
      {history.error && <p role="alert">{history.error.message}</p>}
      <ol>
        {history.data?.pages
          .flatMap((page) => page.items)
          .map((event) => (
            <li key={event.id}>
              <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
              <span>
                {event.actor === 'AGENT' ? 'Agent' : event.actor === 'HUMAN' ? t('你') : t('系统')}
              </span>
              <strong>{historyLabels[event.action]()}</strong>
              <span>{itemNumber(event.itemId) || event.assetId || t('整份申请')}</span>
              {typeof event.details === 'object' &&
                event.details !== null &&
                'error' in event.details &&
                typeof (event.details as { error?: unknown }).error === 'string' && (
                  <small>{(event.details as { error: string }).error}</small>
                )}
            </li>
          ))}
      </ol>
      {history.hasNextPage && (
        <button
          type="button"
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {t('载入更早记录')}
        </button>
      )}
    </details>
  );
}
