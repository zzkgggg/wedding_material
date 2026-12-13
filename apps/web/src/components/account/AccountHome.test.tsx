import { renderInWorkspace as render } from '../../test/render-in-workspace';
import '@testing-library/jest-dom/vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountHome } from './AccountHome';

const user = {
  id: 'owner-1',
  email: 'owner@example.com',
  username: '设计师小王',
  role: 'USER' as const,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AccountHome', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });

  it('separates account settings into profile, privacy and security without connections or backup tabs', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse([])));

    render(
      <AccountHome
        user={{ ...user, role: 'ADMIN' }}
        onPasswordChanged={vi.fn()}
        onLogout={vi.fn()}
        privacyVisibility={{ enabled: false, durationHours: 3, expiresAt: null }}
      />,
    );

    const navigation = screen.getByRole('tablist', { name: '账号设置分类' });
    expect(within(navigation).getAllByRole('tab')).toHaveLength(3);
    expect(within(navigation).queryByRole('tab', { name: '连接' })).not.toBeInTheDocument();
    expect(within(navigation).queryByRole('tab', { name: '备份' })).not.toBeInTheDocument();
    expect(within(navigation).getByRole('tab', { name: '资料' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { name: '基本资料' })).toBeVisible();
    expect(screen.getByText(/设计师小王 · owner@example.com/)).toBeInTheDocument();

    fireEvent.click(within(navigation).getByRole('tab', { name: '隐私' }));
    expect(screen.getByRole('heading', { name: '隐私内容' })).toBeVisible();

    fireEvent.keyDown(within(navigation).getByRole('tab', { name: '隐私' }), { key: 'End' });
    expect(within(navigation).getByRole('tab', { name: '安全' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { name: '修改密码' })).toBeVisible();
  });

  it('updates the current user username and notifies parent state', async () => {
    const onUserUpdated = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path =
        typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (path === '/api/auth/me/username' && init?.method === 'PATCH') {
        expect(JSON.parse(init.body as string)).toEqual({ username: '摄影师小李' });
        return jsonResponse({ user: { ...user, username: '摄影师小李' } });
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AccountHome
        user={user}
        onUserUpdated={onUserUpdated}
        onPasswordChanged={vi.fn()}
        onLogout={vi.fn()}
        privacyVisibility={{ enabled: false, durationHours: 3, expiresAt: null }}
      />,
    );

    const input = screen.getByLabelText('用户名');
    expect(input).toHaveValue('设计师小王');
    fireEvent.change(input, { target: { value: '  摄影师小李  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存用户名' }));

    expect(await screen.findByText('用户名已更新。')).toBeInTheDocument();
    expect(onUserUpdated).toHaveBeenCalledWith({ ...user, username: '摄影师小李' });
  });

  it('toggles private visibility directly with a default three-hour duration and no dialog', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path =
        typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (path === '/api/auth/privacy-visibility' && !init?.method) {
        return jsonResponse({ enabled: false, durationHours: 3, expiresAt: null });
      }
      if (path === '/api/auth/privacy-visibility' && init?.method === 'PUT') {
        expect(typeof init.body).toBe('string');
        const body = JSON.parse(init.body as string) as {
          enabled: boolean;
          durationHours: number;
        };
        expect(body.enabled).toBe(true);
        expect([3, 6]).toContain(body.durationHours);
        return jsonResponse({
          enabled: true,
          durationHours: body.durationHours,
          expiresAt: '2026-08-19T15:00:00.000Z',
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AccountHome user={user} onPasswordChanged={vi.fn()} onLogout={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: '隐私' }));
    const toggle = await screen.findByRole('switch', { name: '显示隐私内容' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByLabelText('自动关闭时间')).toHaveValue('3');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(toggle);

    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByText(/将于/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('自动关闭时间'), { target: { value: '6' } });
    await waitFor(() => expect(screen.getByLabelText('自动关闭时间')).toHaveValue('6'));
  });

  it('selects persistent private tags independently from the temporary visibility switch', async () => {
    const onPrivacyRulesChange = vi.fn();
    const tags = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: '私人',
        color: '#c05c5c',
        groupId: null,
        groupIds: [],
        isStarred: false,
        lastUsedAt: null,
        rowVersion: 1,
        assetCount: 2,
        pinyin: 'siren',
        pinyinInitials: 'sr',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: '证件',
        color: null,
        groupId: null,
        groupIds: [],
        isStarred: false,
        lastUsedAt: null,
        rowVersion: 1,
        assetCount: 1,
        pinyin: 'zhengjian',
        pinyinInitials: 'zj',
      },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path =
        typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (path === '/api/auth/privacy-visibility') {
        return jsonResponse({ enabled: false, durationHours: 3, expiresAt: null });
      }
      if (path === '/api/eagle/tags') return jsonResponse(tags);
      if (path === '/api/eagle/privacy-settings' && !init?.method) {
        return jsonResponse({ tagIds: [tags[0].id] });
      }
      if (path === '/api/eagle/privacy-settings' && init?.method === 'PUT') {
        expect(JSON.parse(init.body as string)).toEqual({
          tagIds: [tags[0].id, tags[1].id],
          expectedTagIds: [tags[0].id],
        });
        return jsonResponse({ tagIds: [tags[0].id, tags[1].id] });
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AccountHome
        user={user}
        onPasswordChanged={vi.fn()}
        onLogout={vi.fn()}
        onPrivacyRulesChange={onPrivacyRulesChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: '隐私' }));
    fireEvent.click(await screen.findByRole('button', { name: '管理私密标签' }));
    expect(await screen.findByRole('checkbox', { name: '私人' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: '证件' }));
    fireEvent.click(screen.getByRole('button', { name: '保存私密标签' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/eagle/privacy-settings',
        expect.objectContaining({ method: 'PUT' }),
      ),
    );
    expect(screen.getByText('已选择 2 个私密标签')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '显示隐私内容' })).not.toBeChecked();
    expect(onPrivacyRulesChange).toHaveBeenCalledOnce();
  });

  it('validates password confirmation before sending a request', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path =
        typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      return path === '/api/auth/privacy-visibility'
        ? jsonResponse({ enabled: false, durationHours: 3, expiresAt: null })
        : jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountHome user={user} onPasswordChanged={vi.fn()} onLogout={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: '安全' }));
    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'current-password' } });
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'new-password-123' } });
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'different-pass' } });
    fireEvent.click(screen.getByRole('button', { name: '更新密码' }));

    expect(await screen.findByText('两次输入的新密码不一致。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('关闭隐私显示时收起并清除已加载的敏感标签选项', async () => {
    const tag = {
      id: '00000000-0000-4000-8000-000000000001',
      name: '隐私测试标签',
      color: null,
      pinyin: '',
      pinyinInitials: '',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path =
          typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
        if (path === '/api/eagle/tags') return jsonResponse([tag]);
        if (path === '/api/eagle/privacy-settings') return jsonResponse({ tagIds: [tag.id] });
        throw new Error(`Unexpected request: ${path}`);
      }),
    );
    const props = { user, onPasswordChanged: vi.fn(), onLogout: vi.fn() };
    const view = render(
      <AccountHome
        {...props}
        privacyVisibility={{ enabled: true, durationHours: 3, expiresAt: '2099-01-01' }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: '隐私' }));
    fireEvent.click(screen.getByRole('button', { name: '管理私密标签' }));
    expect(await screen.findByText(tag.name)).toBeInTheDocument();
    view.rerender(
      <AccountHome
        {...props}
        privacyVisibility={{ enabled: false, durationHours: 3, expiresAt: null }}
      />,
    );
    await waitFor(() => expect(screen.queryByText(tag.name)).not.toBeInTheDocument());
    expect(screen.getByText('开启显示隐私内容后，可管理全部私密标签。')).toBeInTheDocument();
  });
});
