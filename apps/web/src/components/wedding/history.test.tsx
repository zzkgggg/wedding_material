import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useWedding } from './api';
import { request } from '../../lib/api-client';
vi.mock('../../lib/api-client', () => ({ request: vi.fn() }));
it('updates the active thread after a discussion completes and after adoption without remounting the reader', async () => {
  const client = new QueryClient();
  const mock = vi.mocked(request);
  mock.mockResolvedValueOnce([]).mockResolvedValueOnce(['draft']).mockResolvedValueOnce(['saved']);
  const { result, rerender, unmount } = renderHook(
    ({ epoch }) => useWedding<string[]>('nodes/test/messages', false, epoch),
    {
      initialProps: { epoch: '1' },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.data).toEqual([]));
  rerender({ epoch: '1:done' });
  await waitFor(() => expect(result.current.data).toEqual(['draft']));
  rerender({ epoch: '2:done' });
  await waitFor(() => expect(result.current.data).toEqual(['saved']));
  expect(mock).toHaveBeenCalledTimes(3);
  unmount();
});
