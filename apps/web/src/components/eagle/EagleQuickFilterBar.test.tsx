import { renderInWorkspace as render } from '../../test/render-in-workspace';
import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EagleQuickFilterBar,
  buildEagleQuickFilterQuery,
  createEmptyEagleQuickFilterState,
  type EagleQuickFilterState,
} from './EagleQuickFilterBar';

beforeEach(() => {
  window.localStorage.removeItem('seker-eagle.quick-filter-fields.v1');
});

const manualTags = [
  {
    id: 'manual-1',
    name: '工业',
    color: '#5078d0',
    groupId: null,
    groupIds: [],
    isStarred: true,
    rowVersion: 1,
    assetCount: 12,
    lastUsedAt: null,
    pinyin: 'gongye',
    pinyinInitials: 'gy',
  },
  {
    id: 'manual-2',
    name: '建筑',
    color: null,
    groupId: null,
    groupIds: [],
    isStarred: false,
    rowVersion: 1,
    assetCount: 8,
    lastUsedAt: null,
    pinyin: 'jianzhu',
    pinyinInitials: 'jz',
  },
];

function renderBar(initialValue: EagleQuickFilterState = createEmptyEagleQuickFilterState()) {
  const onChange = vi.fn();
  function ControlledBar() {
    const [value, setValue] = useState(initialValue);
    return (
      <EagleQuickFilterBar
        value={value}
        manualTags={manualTags}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  render(<ControlledBar />);
  return onChange;
}

describe('EagleQuickFilterBar', () => {
  it('shows Eagle-style pinned field entries instead of a rule builder', () => {
    renderBar();

    const toolbar = screen.getByRole('toolbar', { name: '快捷筛选' });
    expect(within(toolbar).getByRole('button', { name: '颜色筛选' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '标签筛选' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '形状筛选' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '评分筛选' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '格式筛选' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '添加筛选器' })).toBeInTheDocument();
    expect(screen.queryByText('规则筛选')).not.toBeInTheDocument();
  });

  it('uses a dedicated format popover and returns a multi-value selection', () => {
    const onChange = renderBar();

    fireEvent.click(screen.getByRole('button', { name: '格式筛选' }));
    const popover = screen.getByRole('dialog', { name: '格式筛选' });
    fireEvent.click(within(popover).getByRole('checkbox', { name: 'WEBP' }));
    fireEvent.click(within(popover).getByRole('checkbox', { name: 'PNG' }));

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ formats: ['webp', 'png'] }),
    );
  });

  it('lets users search, pin and persist additional filter fields', () => {
    renderBar();

    fireEvent.click(screen.getByRole('button', { name: '添加筛选器' }));
    const manager = screen.getByRole('dialog', { name: '管理快捷筛选器' });
    fireEvent.change(within(manager).getByRole('searchbox', { name: '搜索筛选器' }), {
      target: { value: '大小' },
    });
    fireEvent.click(within(manager).getByRole('button', { name: '固定 大小' }));

    expect(screen.getByRole('button', { name: '大小筛选' })).toBeInTheDocument();
    expect(window.localStorage.getItem('seker-eagle.quick-filter-fields.v1')).toContain(
      'FILE_SIZE',
    );
  });

  it('keeps tag selection searchable and exposes any/all matching without rule syntax', () => {
    const onChange = renderBar();

    fireEvent.click(screen.getByRole('button', { name: '标签筛选' }));
    const popover = screen.getByRole('dialog', { name: '标签筛选' });
    fireEvent.change(within(popover).getByRole('searchbox', { name: '搜索标签' }), {
      target: { value: '建筑' },
    });
    fireEvent.click(within(popover).getByRole('checkbox', { name: /建筑/ }));
    fireEvent.click(within(popover).getByRole('radio', { name: '匹配全部标签' }));

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ manualTagIds: ['manual-2'], manualTagMatch: 'ALL' }),
    );
  });
});

describe('buildEagleQuickFilterQuery', () => {
  it('combines different fields with AND and same-field choices with OR', () => {
    const query = buildEagleQuickFilterQuery({
      ...createEmptyEagleQuickFilterState(),
      formats: ['png', 'webp'],
      shapes: ['LANDSCAPE', 'SQUARE'],
      ratingAtLeast: 4,
    });

    expect(query.conditions).toHaveLength(3);
    expect(query.conditions.every((condition) => condition.result === 'MATCH')).toBe(true);
    expect(query.conditions.find((condition) => condition.rules[0]?.field === 'FORMAT')).toEqual(
      expect.objectContaining({
        match: 'ANY',
        rules: [
          expect.objectContaining({ field: 'FORMAT', value: 'png' }),
          expect.objectContaining({ field: 'FORMAT', value: 'webp' }),
        ],
      }),
    );
    expect(query.conditions.find((condition) => condition.rules[0]?.field === 'RATING')).toEqual(
      expect.objectContaining({
        match: 'ALL',
        rules: [expect.objectContaining({ operator: 'GTE', value: '4' })],
      }),
    );
  });
});

it('keeps text, date and count summaries in one shared quick-filter state and clears with all filters', () => {
  const state = createEmptyEagleQuickFilterState();
  state.text.NAME = '封面';
  state.dates.MODIFIED_AT = { from: '2026-01-01', to: '' };
  const query = buildEagleQuickFilterQuery(state);
  expect(
    query.conditions.flatMap((condition) => condition.rules).map((rule) => rule.field),
  ).toEqual(expect.arrayContaining(['NAME', 'MODIFIED_AT']));
  renderBar(state);
  fireEvent.click(screen.getByRole('button', { name: /清除全部快捷筛选/ }));
  expect(screen.queryByRole('button', { name: /清除全部快捷筛选/ })).not.toBeInTheDocument();
});

it('the filter manager never offers photography-only fields', () => {
  renderBar();
  fireEvent.click(screen.getByRole('button', { name: '添加筛选器' }));
  const manager = screen.getByRole('dialog', { name: '管理快捷筛选器' });
  expect(within(manager).queryByText('相机')).not.toBeInTheDocument();
  expect(within(manager).queryByText('镜头')).not.toBeInTheDocument();
  expect(within(manager).queryByText('GPS')).not.toBeInTheDocument();
  expect(within(manager).queryByText('拍摄日期')).not.toBeInTheDocument();
});

it('renders filter panels outside the scrolling toolbar, keeps inside pointers open and restores focus on Escape', () => {
  renderBar();
  const trigger = screen.getByRole('button', { name: '标签筛选' });
  fireEvent.click(trigger);
  const panel = screen.getByRole('dialog', { name: '标签筛选' });
  expect(screen.getByRole('toolbar', { name: '快捷筛选' })).not.toContainElement(panel);
  fireEvent.pointerDown(panel);
  expect(panel).toBeInTheDocument();
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: '标签筛选' })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

function shownFields() {
  return within(screen.getByRole('toolbar', { name: '快捷筛选' }))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'))
    .filter((label) => label?.endsWith('筛选'));
}
it('uses the material defaults in order and persists customizations across remounts', () => {
  const view = render(
    <EagleQuickFilterBar
      value={createEmptyEagleQuickFilterState()}
      manualTags={[]}
      onChange={vi.fn()}
    />,
  );
  expect(shownFields()).toEqual(['颜色筛选', '标签筛选', '形状筛选', '评分筛选', '格式筛选']);
  fireEvent.click(screen.getByRole('button', { name: '添加筛选器' }));
  fireEvent.click(screen.getByRole('button', { name: '取消固定 颜色' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭筛选器管理' }));
  expect(shownFields()).toEqual(['标签筛选', '形状筛选', '评分筛选', '格式筛选']);
  view.unmount();
  render(
    <EagleQuickFilterBar
      value={createEmptyEagleQuickFilterState()}
      manualTags={[]}
      onChange={vi.fn()}
    />,
  );
  expect(shownFields()).toEqual(['标签筛选', '形状筛选', '评分筛选', '格式筛选']);
});
it('keeps saved layouts including an intentionally empty toolbar and falls back on corrupt storage', () => {
  window.localStorage.setItem(
    'seker-eagle.quick-filter-fields.v1',
    JSON.stringify(['FORMAT', 'MANUAL_TAGS']),
  );
  const view = render(
    <EagleQuickFilterBar
      value={createEmptyEagleQuickFilterState()}
      manualTags={[]}
      onChange={vi.fn()}
    />,
  );
  expect(shownFields()).toEqual(['格式筛选', '标签筛选']);
  view.unmount();
  window.localStorage.setItem('seker-eagle.quick-filter-fields.v1', 'broken json');
  render(
    <EagleQuickFilterBar
      value={createEmptyEagleQuickFilterState()}
      manualTags={[]}
      onChange={vi.fn()}
    />,
  );
  expect(shownFields()).toEqual(['颜色筛选', '标签筛选', '形状筛选', '评分筛选', '格式筛选']);
});

it('lets users add the modified date, enter a range, and clear it', () => {
  function DateBar() {
    const [value, onChange] = useState(createEmptyEagleQuickFilterState);
    return <EagleQuickFilterBar value={value} onChange={onChange} manualTags={[]} />;
  }
  render(<DateBar />);
  fireEvent.click(screen.getByRole('button', { name: '添加筛选器' }));
  fireEvent.click(screen.getByRole('button', { name: '固定 修改日期' }));
  fireEvent.click(screen.getByRole('button', { name: '关闭筛选器管理' }));
  fireEvent.click(screen.getByRole('button', { name: /修改日期筛选/ }));
  expect(screen.getByText('按在 SekerGallery 中的更新时间筛选。')).toBeVisible();
  fireEvent.change(screen.getByLabelText('修改日期开始'), { target: { value: '2016-01-01' } });
  fireEvent.change(screen.getByLabelText('修改日期结束'), { target: { value: '2026-06-02' } });
  expect(screen.getByRole('button', { name: '修改日期筛选，2016-01-01–2026-06-02' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '清除此项' }));
  expect(screen.getByRole('button', { name: '修改日期筛选' })).toBeVisible();
});
