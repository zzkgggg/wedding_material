import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AssetOperationSummary } from '@sekereagle/library-core';
import { LibraryWorkspaceProvider } from '../../lib/library-workspace';
import { AssetOperationsPanel } from './AssetOperationsPanel';
import { useAssetOperationProgress } from './useAssetOperations';
const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  retry: vi.fn(),
  cancel: vi.fn(),
  results: vi.fn(),
}));
vi.mock('../../lib/asset-operations-api', () => ({
  createAssetOperationsApi: (mode: string) => ({
    list: (visible: boolean) => mocks.list(mode, visible),
    retry: (id: string) => mocks.retry(mode, id),
    cancel: (id: string) => mocks.cancel(mode, id),
    results: (id: string) => mocks.results(mode, id),
  }),
}));
const job = (changes: Partial<AssetOperationSummary> = {}): AssetOperationSummary => ({
  id: 'trash-op',
  kind: 'TRASH',
  libraryMode: 'MATERIAL',
  total: 10,
  completed: 2,
  queued: 7,
  running: 1,
  failed: 0,
  cancelled: 0,
  state: 'RUNNING',
  errors: [],
  ...changes,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockImplementation(async (mode) => (mode === 'MATERIAL' ? [job()] : []));
  mocks.cancel.mockResolvedValue({});
  mocks.retry.mockResolvedValue({});
});
function show(includePrivate = true, progressOnly = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function Progress() {
    useAssetOperationProgress(includePrivate, true);
    return null;
  }
  render(
    <QueryClientProvider client={client}>
      <LibraryWorkspaceProvider ownerId="owner" libraryMode="MATERIAL">
        {progressOnly ? (
          <Progress />
        ) : (
          <AssetOperationsPanel scope="MATERIAL" includePrivate={includePrivate} />
        )}
      </LibraryWorkspaceProvider>
    </QueryClientProvider>,
  );
  return client;
}
it('does not repeatedly poll every 1.5 seconds during unchanged background work', async () => {
  mocks.list.mockResolvedValue([job()]);
  vi.useFakeTimers();
  focusManager.setFocused(true);
  let client: QueryClient | undefined;
  try {
    client = show(false, true);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.list).toHaveBeenCalledTimes(1);
    for (const elapsed of [1000, 1000, 1000, 900])
      await act(() => vi.advanceTimersByTimeAsync(elapsed));
    expect(mocks.list).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1100));
    expect(mocks.list).toHaveBeenCalledTimes(2);
  } finally {
    client?.clear();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  }
});
it('shows useful progress, scopes private visibility and cancels only through its API', async () => {
  show();
  const card = within(await screen.findByRole('article'));
  expect(card.getByRole('heading', { name: '移入回收站' })).toBeVisible();
  expect(card.getByText('处理中…')).toBeVisible();
  expect(card.getByText('已完成 2 / 10 项')).toBeVisible();
  expect(mocks.list).toHaveBeenCalledWith('MATERIAL', true);
  fireEvent.click(card.getByRole('button', { name: '停止排队' }));
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith('MATERIAL', 'trash-op'));
});
it('keeps completed history folded and retries only failures', async () => {
  mocks.list.mockImplementation(async () => [
    job({
      id: 'failed',
      kind: 'TRASH',
      total: 2,
      completed: 0,
      state: 'STOPPED',
      failed: 2,
      queued: 0,
      running: 0,
      errors: [{ code: 'ASSET_CHANGED', count: 2 }],
    }),
    job({
      id: 'done',
      kind: 'RESTORE',
      state: 'COMPLETED',
      completed: 10,
      queued: 0,
      running: 0,
    }),
  ]);
  show();
  expect(await screen.findByText('已停止（2项失败）')).toBeVisible();
  expect(screen.getByText('资源已改变，请重新选择。', { exact: false })).not.toBeVisible();
  fireEvent.click(screen.getByText('查看失败原因'));
  expect(screen.getByText('资源已改变，请重新选择。', { exact: false })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '重试失败任务' }));
  await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith('MATERIAL', 'failed'));
  expect(screen.getByRole('heading', { name: '恢复', hidden: true })).not.toBeVisible();
  fireEvent.click(screen.getByText('操作记录', { exact: false }));
  expect(screen.getByRole('heading', { name: '恢复' })).toBeVisible();
});
it('reports request failure without presenting the command as completed', async () => {
  mocks.cancel.mockRejectedValue(Error('synthetic network failure'));
  show();
  fireEvent.click(await screen.findByRole('button', { name: '停止排队' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('操作失败，请重试。');
  expect(screen.getByText('处理中…')).toBeVisible();
});

it('trash completion calibrates counters once without fetching infinite asset pages', async () => {
  mocks.list.mockImplementation(async () => [job({ kind: 'TRASH' })]);
  const client = show(false, true);
  await waitFor(() =>
    expect(client.getQueryData(['eagle', 'owner', 'MATERIAL', 'operations', false])).toBeDefined(),
  );
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const terminal = job({
    kind: 'TRASH',
    completed: 4,
    queued: 0,
    running: 0,
    failed: 6,
    state: 'STOPPED',
  });
  mocks.results.mockResolvedValue({
    operation: terminal,
    revision: 'v1',
    membership: [],
    receipts: [],
    nextCursor: null,
  });
  client.setQueryData(['eagle', 'owner', 'MATERIAL', 'operations', false], [terminal]);
  await waitFor(() =>
    expect(
      invalidate.mock.calls.filter(([filters]) => filters?.refetchType === 'active'),
    ).toHaveLength(1),
  );
  const destination = invalidate.mock.calls.filter(([filters]) => filters?.refetchType === 'none');
  expect(destination).toHaveLength(1);
  expect(
    destination[0]![0]!.predicate!({
      queryKey: ['eagle', 'owner', 'MATERIAL', 'assets', 'TRASH', {}],
    } as never),
  ).toBe(true);
  expect(
    destination[0]![0]!.predicate!({
      queryKey: ['eagle', 'owner', 'MATERIAL', 'assets', 'ACTIVE', {}],
    } as never),
  ).toBe(false);
  const predicate = invalidate.mock.calls.find(
    ([filters]) => filters?.refetchType === 'active',
  )![0]!.predicate!;
  expect(
    predicate({
      queryKey: ['eagle', 'owner', 'MATERIAL', 'assets', 'ACTIVE', {}],
      state: { data: { pages: [] } },
    } as never),
  ).toBe(false);
  expect(
    predicate({
      queryKey: ['eagle', 'owner', 'MATERIAL', 'assets', 'library-count', false, 0],
      state: {},
    } as never),
  ).toBe(true);
});

it('reports partial completion when unavailable items did not block the valid deletion', async () => {
  mocks.list.mockImplementation(async () => [
    job({
      kind: 'TRASH',
      total: 3,
      completed: 2,
      skipped: 1,
      failed: 1,
      queued: 0,
      running: 0,
      state: 'STOPPED',
      errors: [{ code: 'NOT_FOUND', count: 1 }],
    }),
  ]);
  show();
  expect(await screen.findByText('已部分完成（1项失败）')).toBeVisible();
  expect(screen.getByText('已完成 2 / 3 项')).toBeVisible();
  expect(screen.getByText('已跳过 1 项已移除的内容')).toBeVisible();
  expect(screen.queryByText('已停止（1项失败）')).not.toBeInTheDocument();
});

it('shows an actionable transaction timeout instead of an undiagnosed operation failure', async () => {
  mocks.list.mockImplementation(async () => [
    job({
      state: 'STOPPED',
      failed: 1,
      running: 0,
      queued: 0,
      errors: [{ code: 'TRANSACTION_TIMEOUT', count: 1 }],
    }),
  ]);
  show();
  fireEvent.click(await screen.findByText('查看失败原因'));
  expect(await screen.findByText(/数据库事务等待超时，未提交的项目可以重试。/)).toBeVisible();
});

it('can stop a claimed discovery or preparation command even before it has queued child items', async () => {
  mocks.list.mockImplementation(async () => [
    job({
      id: 'discover',
      kind: 'DUPLICATE_SCAN',
      total: 1,
      completed: 0,
      queued: 0,
      running: 1,
    }),
  ]);
  const client = show();
  fireEvent.click(await screen.findByRole('button', { name: '停止排队' }));
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('MATERIAL', 'discover'));
  client.clear();
});
