import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTheme } from '../../lib/theme';
import { StudioTopBar } from './StudioTopBar';

describe('StudioTopBar', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    initializeTheme();
  });

  it('renders Yiwan Studio branding, shared navigation links, theme toggle, settings, and logout', () => {
    const onNavigate = vi.fn();
    const onLogout = vi.fn();

    render(
      <StudioTopBar
        activeRoute="LIBRARY"
        username="创始人"
        onNavigate={onNavigate}
        onLogout={onLogout}
      />,
    );

    expect(screen.getByText('一湾工作室')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '素材库' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: '主页' }));
    expect(onNavigate).toHaveBeenCalledWith('HOME');

    fireEvent.click(screen.getByRole('button', { name: '婚策 Agent' }));
    expect(onNavigate).toHaveBeenCalledWith('AGENT');

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(onNavigate).toHaveBeenCalledWith('SETTINGS');

    const themeToggle = screen.getByRole('button', { name: '切换到浅色背景' });
    fireEvent.click(themeToggle);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('button', { name: '切换到深色背景' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
