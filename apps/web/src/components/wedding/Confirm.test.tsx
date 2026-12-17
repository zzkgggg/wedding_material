import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { request } from '../../lib/api-client';
import { Confirm } from './Dialogs';

vi.mock('../../lib/api-client', () => ({ request: vi.fn() }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
it.each([0, 45])(
  'uses the server scope directly with %i answers and no permission form',
  async (facts) => {
    const mock = vi.mocked(request).mockReset();
    mock
      .mockResolvedValueOnce({
        project: { name: '自动范围', surveys: [], version: 2, basis: 'source' },
        facts,
        images: 0,
        internal: facts ? 2 : 0,
        excluded: ['Q05.03 · 素材1'],
      })
      .mockResolvedValueOnce({});
    const started = vi.fn();
    const provider = { id: 'c', kind: 'codex' as const, name: 'Codex', model: '', vision: true };
    const { container, unmount } = render(
      <QueryClientProvider client={new QueryClient()}>
        <Confirm
          id="p"
          act={(fn) => void fn()}
          close={vi.fn()}
          started={started}
          settings={{
            admin: true,
            online: true,
            codexOnline: true,
            syncReady: true,
            compatibleReady: false,
            providers: [provider],
            running: [],
          }}
        />
      </QueryClientProvider>,
    );
    const button = await screen.findByRole('button', { name: '确认并生成访谈大纲' });
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(button.hasAttribute('disabled')).toBe(!facts);
    fireEvent.click(button);
    if (facts) {
      await waitFor(() => expect(started).toHaveBeenCalledOnce());
      expect(mock).toHaveBeenLastCalledWith('/api/wedding/projects/p/generate', {
        method: 'POST',
        body: JSON.stringify({
          version: 2,
          confirmedBasis: 'source',
          workflow: 'interview-v2',
          provider,
        }),
      });
    }
    expect(mock).toHaveBeenCalledTimes(facts ? 2 : 1);
    unmount();
  },
);
