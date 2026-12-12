import { renderInWorkspace as render } from '../../test/render-in-workspace';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, it, expect, vi } from 'vitest';
import { LibraryAgentReview } from './LibraryAgentReview';
import type { LibraryAgentRequest } from '../../lib/library-agent-api';
const mocks = vi.hoisted(() => ({
  kinds: vi.fn(),
  review: vi.fn(),
  reviewItem: vi.fn(),
  undo: vi.fn(),
  cancel: vi.fn(),
  detail: vi.fn(),
  list: vi.fn(),
  history: vi.fn(),
  instructions: vi.fn(),
  saveInstructions: vi.fn(),
}));
vi.mock('../../lib/library-agent-api', () => ({
  libraryAgentPreviewUrl: (id: string) => `/api/eagle/agent/assets/${id}/preview`,
  listLibraryAgentKinds: mocks.kinds,
  listLibraryAgentRequests: mocks.list,
  getLibraryAgentRequest: mocks.detail,
  getLibraryAgentRequestHistory: mocks.history,
  getLibraryAgentInstructions: mocks.instructions,
  saveLibraryAgentInstructions: mocks.saveInstructions,
  reviewLibraryAgentRequest: mocks.review,
  reviewLibraryAgentRequestItem: mocks.reviewItem,
  undoLibraryAgentRequestItem: mocks.undo,
  cancelLibraryAgentRequest: mocks.cancel,
}));

function fixture(): LibraryAgentRequest {
  return {
    id: 'request',
    number: 7,
    kind: 'RENAME',
    status: 'OPEN',
    title: '示例批量申请',
    rationale: '测试 Agent 提交的批量操作理由',
    createdAt: '2026-11-01T00:00:00Z',
    items: ['one', 'two'].map((id, index) => ({
      number: index + 1,
      id,
      assetId: id,
      assetRevision: 1,
      assetRowVersion: 1,
      value: { category: 'RENAME', name: `名称 ${id}` },
      rationale: `测试理由 ${id}`,
      status: 'PENDING' as const,
      operation: null,
      createdAt: '2026-11-01T00:00:00Z',
      reviewedAt: null,
      asset: {
        id,
        name: id,
        originalName: `${id}.jpg`,
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        deletedAt: null,
        previewId: 'preview',
      },
    })),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.kinds.mockResolvedValue({
    items: [{ kind: 'RENAME', label: '重命名建议' }],
  });
  mocks.instructions.mockResolvedValue({ instructions: '', revision: 0, updatedAt: null });
  mocks.saveInstructions.mockResolvedValue({
    instructions: '仅按文件名检查截图',
    revision: 1,
    updatedAt: '2026-11-01T00:00:00Z',
  });
  mocks.list.mockResolvedValue({
    items: [
      {
        id: 'request',
        number: 7,
        kind: 'RENAME',
        status: 'OPEN',
        createdAt: '2026-11-01T00:00:00Z',
        assetCount: 2,
        pendingCount: 2,
        acceptedCount: 0,
        retryCount: 0,
        rejectedCount: 0,
        title: '示例批量申请',
        rationale: '测试 Agent 提交的批量操作理由',
        coverIds: ['one', 'two'],
      },
    ],
    next: null,
  });
  mocks.detail.mockResolvedValue(fixture());
  mocks.history.mockResolvedValue({ items: [], next: null });
  mocks.review.mockResolvedValue({
    id: 'operation',
    kind: 'BACKGROUND_COMMAND',
    libraryMode: 'MATERIAL',
    total: 2,
    completed: 0,
    running: 0,
    queued: 2,
    failed: 0,
    cancelled: 0,
    state: 'QUEUED',
    errors: [],
  });
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <LibraryAgentReview />
    </QueryClientProvider>,
  );
  return { client, view };
}
async function open() {
  const { view } = mount();
  fireEvent.click(await screen.findByRole('button', { name: /示例批量申请/ }));
  await screen.findByRole('region', { name: '申请详情' });
  return view;
}
it('lists grouped requests without applying any operation', async () => {
  mount();
  await screen.findByRole('button', { name: /示例批量申请/ });
  expect(screen.getByText('由 Agent 提议，由你决定')).toBeInTheDocument();
  expect(mocks.review).not.toHaveBeenCalled();
});
it('shows request kind labels from the kinds list', async () => {
  mount();
  await screen.findByRole('button', { name: /示例批量申请/ });
  expect(screen.getAllByText('重命名建议').length).toBeGreaterThan(0);
});
it('still works when the kinds list is empty and falls back to the raw kind', async () => {
  mocks.kinds.mockResolvedValue({ items: [] });
  mount();
  await screen.findByRole('button', { name: /示例批量申请/ });
  expect(screen.getAllByText('RENAME').length).toBeGreaterThan(0);
});
it('filters requests by pending, done and all', async () => {
  mocks.list.mockResolvedValue({
    items: [
      {
        id: 'pending-request',
        number: 8,
        kind: 'RENAME',
        status: 'OPEN',
        createdAt: '2026-11-01T00:00:00Z',
        assetCount: 1,
        pendingCount: 1,
        acceptedCount: 0,
        retryCount: 0,
        rejectedCount: 0,
        title: '待处理申请',
        rationale: null,
        coverIds: [],
      },
      {
        id: 'done-request',
        number: 6,
        kind: 'RENAME',
        status: 'OPEN',
        createdAt: '2026-11-01T00:00:00Z',
        assetCount: 1,
        pendingCount: 0,
        acceptedCount: 1,
        retryCount: 0,
        rejectedCount: 0,
        title: '已处理申请',
        rationale: null,
        coverIds: [],
      },
    ],
    next: null,
  });
  mount();
  await screen.findByRole('button', { name: /待处理申请/ });
  expect(screen.queryByRole('button', { name: /已处理申请/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '已处理' }));
  expect(await screen.findByRole('button', { name: /已处理申请/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /待处理申请/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expect(await screen.findByRole('button', { name: /待处理申请/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /已处理申请/ })).toBeInTheDocument();
});
it('defaults to selecting a whole batch but excludes unchecked items from approval', async () => {
  await open();
  expect(screen.getByText('已选 2 / 2 项')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择 7.2' }));
  fireEvent.click(screen.getByRole('button', { name: '同意选中申请' }));
  await waitFor(() => expect(mocks.review).toHaveBeenCalledWith('request', ['one'], 'ACCEPT'));
  expect(mocks.review).toHaveBeenCalledTimes(1);
});
it('never approves or rejects automatically and reports queued work', async () => {
  await open();
  expect(mocks.review).not.toHaveBeenCalled();
  expect(mocks.undo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '同意选中申请' }));
  await screen.findByText('任务已加入后台队列，可在任务中心查看进度。');
});
it('supports per-item approve and reject without touching other items', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: '同意 7.1' }));
  await waitFor(() => expect(mocks.reviewItem).toHaveBeenCalledWith('request', 'one', 'ACCEPT'));
  expect(mocks.review).not.toHaveBeenCalled();
});
it('offers undo only for accepted items', async () => {
  const request = fixture();
  request.items = request.items.map((item, index) => ({
    ...item,
    status: index === 0 ? ('ACCEPTED' as const) : ('PENDING' as const),
  }));
  mocks.detail.mockResolvedValue(request);
  await open();
  expect(screen.getByRole('button', { name: '撤销此项操作' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '撤销此项操作' }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith('request', 'one'));
});
it('offers cancel for an open request', async () => {
  mocks.cancel.mockResolvedValue({ id: 'request', status: 'CANCELLED' });
  const view = await open();
  fireEvent.click(screen.getByRole('button', { name: '取消申请' }));
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith('request'));
  view.unmount();
});
it('marks a closed request so no new operations can start', async () => {
  const request = fixture();
  request.status = 'CANCELLED';
  mocks.detail.mockResolvedValue(request);
  const { view } = mount();
  fireEvent.click(await screen.findByRole('button', { name: /示例批量申请/ }));
  await screen.findByRole('region', { name: '申请详情' });
  expect(screen.getByText('申请已关闭或过期，不能执行新操作。')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '同意选中申请' })).toBeDisabled();
  view.unmount();
});
it('shows an empty inbox and keeps large requests bounded until explicitly expanded', async () => {
  const request = fixture();
  request.items = Array.from({ length: 30 }, (_, index) => ({
    ...request.items[0]!,
    id: `item-${index}`,
  }));
  mocks.detail.mockResolvedValue(request);
  const view = await open();
  expect(screen.getAllByRole('checkbox', { name: '选择 7.1' })).toHaveLength(12);
  fireEvent.click(screen.getByRole('button', { name: '展开全部 30 项' }));
  expect(screen.getAllByRole('checkbox', { name: '选择 7.1' })).toHaveLength(30);
  view.unmount();
});
it('shows no pending work when the inbox is empty', async () => {
  mocks.list.mockResolvedValue({ items: [], next: null });
  mount();
  expect(await screen.findByText('这里暂时没有申请')).toBeInTheDocument();
  expect(mocks.review).not.toHaveBeenCalled();
});
it('renders item values as formatted JSON and shows per-item rationale', async () => {
  await open();
  const pre = screen.getAllByText('建议内容')[0]!.closest('details')!.querySelector('pre')!;
  expect(pre.textContent).toContain('"category": "RENAME"');
  expect(screen.getByText('测试理由 one')).toBeInTheDocument();
});
it('retains executed and undone records together and viewing history performs no mutation', async () => {
  mocks.history.mockResolvedValue({
    items: [
      {
        id: 'undo-event',
        requestId: 'request',
        itemId: 'one',
        assetId: 'one',
        actor: 'HUMAN',
        action: 'UNDONE',
        createdAt: '2026-11-01T10:01:00Z',
        details: {},
      },
      {
        id: 'execute-event',
        requestId: 'request',
        itemId: 'one',
        assetId: 'one',
        actor: 'HUMAN',
        action: 'EXECUTED',
        createdAt: '2026-11-01T10:00:00Z',
        details: {},
      },
    ],
    next: null,
  });
  await open();
  fireEvent.click(screen.getByText('操作记录'));
  expect(await screen.findByText('撤销成功')).toBeInTheDocument();
  const historyList = screen.getByText('操作记录').closest('details')!.querySelector('ol')!;
  expect(historyList.firstElementChild?.textContent).toContain('撤销成功');
  expect(historyList.lastElementChild?.textContent).toContain('执行成功');
  expect(mocks.review).not.toHaveBeenCalled();
  expect(mocks.undo).not.toHaveBeenCalled();
});
it('saves owner instructions with the last read revision and shows the server conflict message', async () => {
  mount();
  const field = await screen.findByRole('textbox', { name: '整理要求' });
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value: '仅按文件名检查截图' } });
  expect(mocks.saveInstructions).not.toHaveBeenCalled();
  mocks.saveInstructions.mockRejectedValueOnce(new Error('整理要求已被他人修改，请重新加载。'));
  fireEvent.click(screen.getByRole('button', { name: '保存要求' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('整理要求已被他人修改，请重新加载。');
  expect(screen.getByRole('button', { name: '重新加载要求' })).toBeInTheDocument();
  mocks.saveInstructions.mockResolvedValue({
    instructions: '仅按文件名检查截图',
    revision: 1,
    updatedAt: '2026-11-01T00:00:00Z',
  });
  fireEvent.click(screen.getByRole('button', { name: '重新加载要求' }));
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value: '仅按文件名检查截图' } });
  fireEvent.click(screen.getByRole('button', { name: '保存要求' }));
  await waitFor(() =>
    expect(mocks.saveInstructions).toHaveBeenLastCalledWith({
      instructions: '仅按文件名检查截图',
      revision: 0,
    }),
  );
  expect(await screen.findByText('整理要求已保存')).toBeInTheDocument();
});
it('keeps the approval inbox quiet until a change or action', async () => {
  vi.useFakeTimers();
  const { view } = mount();
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mocks.list).toHaveBeenCalledOnce();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_998);
    });
    expect(mocks.list).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});
it('approves a selected batch in one submission', async () => {
  const request = fixture();
  request.items = Array.from({ length: 8 }, (_, index) => ({
    ...request.items[0]!,
    id: `item-${index}`,
  }));
  mocks.detail.mockResolvedValue(request);
  await open();
  fireEvent.click(screen.getByRole('button', { name: '同意选中申请' }));
  await waitFor(() =>
    expect(mocks.review).toHaveBeenCalledWith(
      'request',
      request.items.map((item) => item.id),
      'ACCEPT',
    ),
  );
  expect(mocks.review).toHaveBeenCalledTimes(1);
});
