import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { EagleMobileChrome, EagleMobileNavigation } from './EagleMobileChrome';
import { EagleMobileMore } from './EagleMobileMore';
describe('reference mobile composition', () => {
  it('places the dock search below content, with only tools above', () => {
    const search = vi.fn();
    render(
      <EagleMobileChrome searchOpen={false} onSearch={search} tools={<button>图库选项</button>}>
        <p>gallery</p>
      </EagleMobileChrome>,
    );
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '搜索' }).closest('header')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    expect(search).toHaveBeenCalledOnce();
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '更多' })).not.toBeInTheDocument();
  });
  it('keeps the material destinations selectable inside the menu', () => {
    const navigate = vi.fn();
    render(<EagleMobileNavigation active="tags" onNavigate={navigate} />);
    expect(screen.queryByRole('button', { name: '地图' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '人物' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '素材' })).toBeVisible();
    expect(screen.getByRole('button', { name: '标签' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: '任务中心' }));
    expect(navigate).toHaveBeenCalledWith('tasks');
    fireEvent.click(screen.getByRole('button', { name: '更多' }));
    expect(navigate).toHaveBeenCalledWith('more');
  });
  it('puts identity before the four more actions and disables native file operations in browsers', () => {
    const logout = vi.fn();
    const settings = vi.fn();
    render(
      <EagleMobileMore
        email="test@example.invalid"
        origin="http://localhost:42319"
        native={false}
        onSettings={settings}
        onLogout={logout}
      />,
    );
    expect(screen.getByText('test@example.invalid')).toBeVisible();
    expect(screen.getByText('http://localhost:42319')).toBeVisible();
    expect(screen.getByRole('button', { name: /备份/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /释放空间/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(settings).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '退出' }));
    expect(logout).toHaveBeenCalledOnce();
  });
  it('native navigation opens screens only and cannot carry deletion commands', () => {
    render(
      <EagleMobileMore
        email="test@example.invalid"
        origin="http://localhost:42319"
        native
        onSettings={() => {}}
        onLogout={() => {}}
      />,
    );
    expect(screen.getByRole('link', { name: /备份/ })).toHaveAttribute('href', '/_native/backup');
    expect(screen.getByRole('link', { name: /释放空间/ })).toHaveAttribute(
      'href',
      '/_native/cleanup',
    );
  });
});
