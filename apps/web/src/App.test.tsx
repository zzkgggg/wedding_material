import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api-error';
import { useState } from 'react';
import { navigateStudio } from './lib/studio-router';

const requestMock = vi.hoisted(() => vi.fn());
const accountFailure = vi.hoisted(() => ({ enabled: false }));
vi.mock('./lib/api-client', () => ({ request: requestMock }));
vi.mock('./components/eagle/SekerEaglePage', () => ({
  SekerEaglePage: ({
    accountView,
    modeSwitcher,
  }: {
    accountView: React.ReactNode;
    modeSwitcher: React.ReactNode;
  }) => {
    const [draft, setDraft] = useState('');
    return (
      <div>
        素材图库{modeSwitcher}
        <input
          aria-label="工作区草稿"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        {accountView}
      </div>
    );
  },
}));
vi.mock('./components/account/AccountHome', () => ({
  AccountHome: ({ onLogout }: { onLogout: () => void }) => {
    if (accountFailure.enabled) throw new Error('Failed to fetch dynamically imported module');
    return <button onClick={onLogout}>退出账号</button>;
  },
}));

function userResponse() {
  return { user: { id: 'owner-1', email: 'owner@example.com', username: 'owner', role: 'USER' } };
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  navigateStudio('HOME', { replace: true });
});

afterEach(() => {
  requestMock.mockReset();
  accountFailure.enabled = false;
});

describe('startup session recovery and studio navigation', () => {
  it('shows connection recovery instead of login after a network failure, then opens Yiwan Studio home', async () => {
    requestMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    requestMock.mockResolvedValueOnce(userResponse());
    requestMock.mockResolvedValue({ enabled: false, expiresAt: null });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: '无法连接一湾工作室' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: '登录一湾工作室' })).not.toBeInTheDocument();

    fireEvent(window, new Event('online'));
    expect(await screen.findByTestId('workspace-home-page')).toBeVisible();
    expect(screen.getByTestId('studio-top-bar')).toBeVisible();
    expect(requestMock.mock.calls.filter(([path]) => path === '/api/auth/me')).toHaveLength(2);
  });

  it('switches between Home, Material Library, Wedding Agent, and Settings while keeping the shared top bar', async () => {
    requestMock.mockImplementation((path) =>
      Promise.resolve(
        path === '/api/auth/me' ? userResponse() : { enabled: false, expiresAt: null },
      ),
    );

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App />
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId('workspace-home-page')).toBeVisible();
    const topBar = screen.getByTestId('studio-top-bar');
    expect(within(topBar).getByText('一湾工作室')).toBeVisible();

    fireEvent.click(within(topBar).getByRole('button', { name: '素材库' }));
    expect(await screen.findByText('素材图库')).toBeVisible();
    expect(window.location.pathname).toBe('/library');
    expect(screen.getByTestId('studio-top-bar')).toBeVisible();

    fireEvent.click(
      within(screen.getByTestId('studio-top-bar')).getByRole('button', { name: '婚策 Agent' }),
    );
    expect(await screen.findByTestId('wedding-agent-page')).toBeVisible();
    expect(window.location.pathname).toBe('/agent');
    expect(screen.getByTestId('studio-top-bar')).toBeVisible();

    fireEvent.click(
      within(screen.getByTestId('studio-top-bar')).getByRole('button', { name: '设置' }),
    );
    expect(await screen.findByTestId('studio-settings-page')).toBeVisible();
    expect(window.location.pathname).toBe('/settings');
    expect(screen.getByTestId('studio-top-bar')).toBeVisible();
  });

  it('pauses session checks while offline and checks again on reconnect', async () => {
    vi.useFakeTimers();
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    requestMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <App />
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(requestMock).not.toHaveBeenCalled();
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    requestMock.mockResolvedValue(userResponse());
    await act(async () => {
      fireEvent(window, new Event('online'));
    });
    expect(requestMock.mock.calls.some(([path]) => path === '/api/auth/me')).toBe(true);
    view.unmount();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([401, 403])(
    'shows login after the server rejects the refresh session (%i)',
    async (status) => {
      requestMock.mockRejectedValueOnce(new ApiError('登录已过期', status, null));
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <App />
        </QueryClientProvider>,
      );
      expect(await screen.findByRole('heading', { name: '登录一湾工作室' })).toBeVisible();
      expect(screen.queryByRole('heading', { name: '无法连接一湾工作室' })).not.toBeInTheDocument();
    },
  );

  it('keeps connection recovery visible for an untrusted origin', async () => {
    requestMock.mockRejectedValueOnce(new ApiError('来源不受信任', 403, 'ORIGIN_REJECTED'));
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: '无法连接一湾工作室' })).toBeVisible();
  });

  it('keeps the mounted workspace and unsaved draft through a transient disconnection', async () => {
    navigateStudio('LIBRARY', { replace: true });
    requestMock.mockImplementation((path) =>
      Promise.resolve(
        path === '/api/auth/me' ? userResponse() : { enabled: false, expiresAt: null },
      ),
    );

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('素材图库')).toBeVisible();
    fireEvent.change(screen.getByRole('textbox', { name: '工作区草稿' }), {
      target: { value: '保留现场' },
    });
    fireEvent(window, new Event('offline'));
    expect(screen.getByText('素材图库')).toBeVisible();
    expect(screen.getByRole('textbox', { name: '工作区草稿' })).toHaveValue('保留现场');
    expect(await screen.findByText('无法连接一湾工作室')).toBeVisible();
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(screen.queryByText('无法连接一湾工作室')).not.toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: '工作区草稿' })).toHaveValue('保留现场');
    expect(screen.queryByRole('heading', { name: '登录一湾工作室' })).not.toBeInTheDocument();
  });

  it('still removes workspace data when an authenticated session is revoked', async () => {
    navigateStudio('LIBRARY', { replace: true });
    let revoked = false;
    requestMock.mockImplementation((path) =>
      path === '/api/auth/me'
        ? revoked
          ? Promise.reject(new ApiError('revoked', 401, null))
          : Promise.resolve(userResponse())
        : Promise.resolve({ enabled: false, expiresAt: null }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ['task-center', 'owner-1', 'MATERIAL', true, 'ACTIVE'];
    client.setQueryData(key, { private: 'cached-private-result' });
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    );
    await screen.findByText('素材图库');
    revoked = true;
    fireEvent(window, new Event('online'));
    await screen.findByRole('heading', { name: '登录一湾工作室' });
    expect(client.getQueryData(key)).toBeUndefined();
  });
});

it.each(['late-success', 'aborted-request'])(
  'does not restore the session or show a network error after logout during a session check (%s)',
  async (outcome) => {
    navigateStudio('LIBRARY', { replace: true });
    let resolveCheck!: (value: unknown) => void;
    let rejectCheck!: (reason: unknown) => void;
    let checks = 0;
    requestMock.mockImplementation((path: string) => {
      if (path === '/api/auth/me') {
        if (checks++ === 0) return Promise.resolve(userResponse());
        return new Promise((resolve, reject) => {
          resolveCheck = resolve;
          rejectCheck = reject;
        });
      }
      return Promise.resolve({ enabled: false, expiresAt: null });
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <App />
      </QueryClientProvider>,
    );
    await screen.findByText('素材图库');
    fireEvent(window, new Event('online'));
    fireEvent.click(screen.getByRole('button', { name: '退出账号' }));
    await screen.findByRole('heading', { name: '登录一湾工作室' });
    await act(async () => {
      if (outcome === 'late-success') resolveCheck(userResponse());
      else rejectCheck(new DOMException('Session ended', 'AbortError'));
    });
    expect(screen.getByRole('heading', { name: '登录一湾工作室' })).toBeVisible();
    expect(screen.queryByText('素材图库')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '无法连接一湾工作室' })).not.toBeInTheDocument();
  },
);

it('removes both workspace caches when a running session expires', async () => {
  navigateStudio('LIBRARY', { replace: true });
  requestMock.mockResolvedValueOnce(userResponse());
  requestMock.mockResolvedValue({ enabled: false, expiresAt: null });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
  await screen.findByText('素材图库');
  client.setQueryData(['eagle', 'owner-1', 'MATERIAL', 'assets'], ['material']);
  client.setQueryData(['eagle', 'owner-1', 'MATERIAL', 'assets'], ['asset']);
  requestMock.mockRejectedValueOnce(new ApiError('登录已过期', 401, null));
  fireEvent(window, new Event('online'));
  await screen.findByRole('heading', { name: '登录一湾工作室' });
  await waitFor(() =>
    expect(client.getQueryCache().findAll({ queryKey: ['eagle', 'owner-1'] })).toHaveLength(0),
  );
});

it('checks the session when a visible window regains focus', async () => {
  // Privacy queries and focus recovery may overlap; respond by route, not call order.
  requestMock.mockImplementation(async (path: string) =>
    path === '/api/auth/me' ? userResponse() : { enabled: false, expiresAt: null },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  await screen.findByTestId('workspace-home-page');
  await act(async () => {
    await Promise.resolve();
  });
  fireEvent(window, new Event('focus'));
  await waitFor(() =>
    expect(requestMock.mock.calls.filter(([path]) => path === '/api/auth/me')).toHaveLength(2),
  );
});

it('keeps the gallery visible when an account chunk fails to load', async () => {
  navigateStudio('LIBRARY', { replace: true });
  accountFailure.enabled = true;
  requestMock.mockResolvedValueOnce(userResponse());
  requestMock.mockResolvedValue({ enabled: false, expiresAt: null });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <App />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('界面加载失败');
    expect(screen.getByText('素材图库')).toBeVisible();
    expect(screen.getByRole('button', { name: '刷新' })).toBeVisible();
  } finally {
    errors.mockRestore();
  }
});
