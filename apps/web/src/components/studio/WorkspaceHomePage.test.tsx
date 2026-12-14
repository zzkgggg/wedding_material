import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceHomePage } from './WorkspaceHomePage';

describe('WorkspaceHomePage', () => {
  it('presents dual portal cards and recent couple projects without live library fetching', () => {
    const onOpenLibrary = vi.fn();
    const onOpenAgent = vi.fn();

    render(
      <WorkspaceHomePage
        username="创始人"
        onOpenLibrary={onOpenLibrary}
        onOpenAgent={onOpenAgent}
      />,
    );

    expect(screen.getByRole('heading', { name: '欢迎回来，创始人' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '灵感素材库' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '婚策创意 Agent' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '近期新人策划案' })).toBeInTheDocument();
    expect(screen.getByText('① 问卷 → 访谈大纲')).toBeInTheDocument();
    expect(screen.getByText('② 访谈 + 问卷 → 落地元素设计图')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '进入素材库' }));
    expect(onOpenLibrary).toHaveBeenCalledWith('ACTIVE');

    fireEvent.click(screen.getByRole('button', { name: /人工标签与分类体系/ }));
    expect(onOpenLibrary).toHaveBeenCalledWith('MANUAL_TAGS');

    fireEvent.click(screen.getByRole('button', { name: '任务中心' }));
    expect(onOpenLibrary).toHaveBeenCalledWith('PROCESSING');

    fireEvent.click(screen.getByRole('button', { name: /① 问卷 → 访谈大纲/ }));
    expect(onOpenAgent).toHaveBeenCalledTimes(1);
  });
});
