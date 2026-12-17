import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Workbench } from './Workbench';
import { generating, phaseLabel } from './GenerationProgress';
import { request } from '../../lib/api-client';
vi.mock('../../lib/api-client', () => ({ request: vi.fn() }));
const run = {
  id: 'g',
  projectId: 'p',
  workflow: 'interview-v2',
  kind: 'GENERATE',
  state: 'RUNNING',
  stage: '分析 · 同异与关系',
  createdAt: new Date().toISOString(),
};
it('renders the worker stage without relying on a published tree and advances on the next poll', async () => {
  const mock = vi.mocked(request).mockReset();
  const client = new QueryClient();
  mock
    .mockResolvedValueOnce({ run, project: { id: 'p', surveys: [], name: '项目', version: 0 } })
    .mockResolvedValueOnce({ ...run, stage: '编写主问题与条件追问', checkpoint: {} });
  const { container, unmount } = render(
    <QueryClientProvider client={client}>
      <Workbench
        id="p"
        settings={{
          admin: true,
          online: true,
          syncReady: true,
          codexOnline: true,
          compatibleReady: false,
          providers: [{ kind: 'codex', name: 'Codex', id: 'c', model: '', vision: true }],
          running: [run],
        }}
        back={vi.fn()}
        act={vi.fn()}
        openDoc={vi.fn()}
        generate={false}
        confirmed={vi.fn()}
      />
    </QueryClientProvider>,
  );
  await screen.findByText('编写主问题与条件追问');
  expect(container.querySelector('li[aria-current="step"]')?.textContent).toContain(
    '编写主问题和追问',
  );
  expect(screen.queryByText('等待生成')).toBeNull();
  expect(container.querySelectorAll('li.done').length).toBe(4);
  expect(screen.getByRole('button', { name: '生成访谈大纲' }).hasAttribute('disabled')).toBe(true);
  unmount();
});
it('never invents progress for queued, unknown or non-generation tasks', () => {
  expect(phaseLabel(run)).toBe('2/6');
  expect(phaseLabel({ ...run, state: 'QUEUED' })).toBe('');
  expect(phaseLabel({ ...run, stage: 'unknown' })).toBe('');
  expect(generating({ ...run, state: 'DONE' })).toBe(false);
  expect(generating({ ...run, kind: 'DISCUSS' })).toBe(false);
});
