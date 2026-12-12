import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { createEagleQueryKeys } from './eagle-query-keys';
import { useEagleLibraryCount } from './useEagleLibraryCount';

const state = vi.hoisted(() => ({
  material: vi.fn(),
}));
vi.mock('../../lib/library-workspace', () => ({
  useLibraryWorkspace: () => ({
    api: { countEagleAssets: state.material },
  }),
}));
beforeEach(() => {
  state.material.mockReset().mockResolvedValue({ count: 1000 });
});
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    ({ owner, privateVisible, revision }) =>
      useEagleLibraryCount(createEagleQueryKeys(owner), privateVisible, revision),
    { wrapper, initialProps: { owner: 'owner', privateVisible: false, revision: 0 } },
  );
  return { ...hook, client };
}
it('does not replace a pending total with a late response for the same key', async () => {
  let resolve!: (value: { count: number }) => void;
  state.material.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const hook = setup();
  expect(hook.result.current.data).toBeUndefined();
  hook.rerender({ owner: 'owner', privateVisible: false, revision: 0 });
  state.material.mockResolvedValue({ count: 1000 });
  hook.rerender({ owner: 'owner', privateVisible: false, revision: 1 });
  await waitFor(() => expect(hook.result.current.data).toBe(1000));
  await act(async () => resolve({ count: 72000 }));
  expect(hook.result.current.data).toBe(1000);
  hook.unmount();
});
it('refreshes the total on the same invalidation used after import, deletion and restore', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.data).toBe(1000));
  expect(state.material).toHaveBeenCalledWith({ version: 2, conditions: [] });
  state.material.mockResolvedValue({ count: 1001 });
  await act(async () => {
    await hook.client.invalidateQueries({ queryKey: createEagleQueryKeys('owner').assets });
  });
  await waitFor(() => expect(hook.result.current.data).toBe(1001));
  hook.unmount();
});
it('does not expose the previous owner or private visibility total while awaiting a new count', async () => {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.data).toBe(1000));
  state.material.mockReturnValue(new Promise(() => {}));
  hook.rerender({ owner: 'other-owner', privateVisible: false, revision: 0 });
  expect(hook.result.current.data).toBeUndefined();
  hook.rerender({ owner: 'owner', privateVisible: true, revision: 1 });
  expect(hook.result.current.data).toBeUndefined();
  hook.unmount();
});
