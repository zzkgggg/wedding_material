import { afterEach, expect, it, vi } from 'vitest';
import { createEagleApi } from './eagle-api';
import { libraryApiPath } from './library-api-scope';
import { createPrivacyVisibilityApi } from './privacy-visibility-api';

afterEach(() => vi.restoreAllMocks());
it('binds each client to the material library routes without mutable global state', async () => {
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ items: [], nextCursor: null }));
  await Promise.all([
    createEagleApi().listEagleAssets({ limit: 1 }),
    createEagleApi('MATERIAL').listEagleAssets({ limit: 1 }),
  ]);
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
    '/api/eagle/assets?limit=1',
    '/api/eagle/assets?limit=1',
  ]);
  expect(createEagleApi('MATERIAL').getEagleAssetContentUrl('photo')).toBe(
    '/api/eagle/assets/photo/original',
  );
});
it('uses the material privacy grant and passes unknown prefixes through unchanged', async () => {
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ enabled: false }));
  await createPrivacyVisibilityApi('MATERIAL').getPrivacyVisibility();
  expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/privacy-visibility');
  expect(libraryApiPath('/api/eagle-other', 'MATERIAL')).toBe('/api/eagle-other');
  expect(libraryApiPath('/api/admin/eagle-processing/jobs', 'MATERIAL')).toBe(
    '/api/admin/eagle-processing/jobs',
  );
});

it('keeps semantic intent, preview and cached-ranking on the material routes', async () => {
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ items: [], count: null }));
  const query = {
    version: 2 as const,
    conditions: [],
    semantic: { text: '海边日落', breadth: 'BALANCED' as const },
  };
  const api = createEagleApi('MATERIAL');
  await api.createEagleSmartFolder({ name: '海边', query });
  await api.countEagleAssets(query);
  await api.listEagleAssets({ smartFolderId: 'folder', smartFolderOrder: 'RELEVANCE' });
  const calls = fetchMock.mock.calls;
  expect(calls[0][0]).toBe('/api/eagle/smart-folders');
  expect(calls[2][0]).toEqual(expect.stringContaining('smartFolderOrder=RELEVANCE'));
});
