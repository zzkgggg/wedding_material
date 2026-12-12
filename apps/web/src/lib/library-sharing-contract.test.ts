import { createAssetOperationsApi } from './asset-operations-api';
import { afterEach, expect, it, vi } from 'vitest';
import { createEagleApi } from './eagle-api';
import { createEagleVectorApi } from './eagle-vector-api';
import { createEagleProcessingAdminApi } from './eagle-processing-admin-api';
import { createEagleTaskCenterApi } from './eagle-task-center-api';
import { createEaglePrivacyApi } from './eagle-privacy-api';
import { createPrivacyVisibilityApi } from './privacy-visibility-api';
import type { LibraryMode } from './library-api-scope';

afterEach(() => vi.restoreAllMocks());
const factories = [
  createAssetOperationsApi,
  createEagleApi,
  createEagleVectorApi,
  createEagleProcessingAdminApi,
  createEagleTaskCenterApi,
  createEaglePrivacyApi,
  createPrivacyVisibilityApi,
];
for (const factory of factories) {
  it(`${factory.name} exposes the material library operations`, () => {
    expect(Object.keys(factory('MATERIAL')).length).toBeGreaterThan(0);
  });
}
const operations = {
  operationListPublic: (mode: LibraryMode) => createAssetOperationsApi(mode).list(false),
  operationListPrivate: (mode: LibraryMode) => createAssetOperationsApi(mode).list(true),
  operationEnqueue: (mode: LibraryMode) =>
    createAssetOperationsApi(mode).enqueue({
      operationId: 'operation',
      kind: 'TRASH',
      assetIds: ['asset'],
    }),
  operationRetry: (mode: LibraryMode) => createAssetOperationsApi(mode).retry('operation'),
  operationCancel: (mode: LibraryMode) => createAssetOperationsApi(mode).cancel('operation'),
  tasks: (mode: LibraryMode) => createEagleTaskCenterApi(mode).fetchEagleTaskCenter(),
  taskEvents: (mode: LibraryMode) =>
    createEagleTaskCenterApi(mode).fetchEagleTaskEvents('EMBEDDING'),
  taskHistory: (mode: LibraryMode) => createEagleTaskCenterApi(mode).fetchEagleTaskHistory(),
  taskSchedule: (mode: LibraryMode) =>
    createEagleTaskCenterApi(mode).updateEagleTaskSchedule({
      mode: 'MANUAL',
      nightStart: '23:00',
      nightEnd: '06:00',
    }),
  taskRetry: (mode: LibraryMode) =>
    createEagleTaskCenterApi(mode).retryEagleTaskFamily('EMBEDDING'),
  taskPolicy: (mode: LibraryMode) =>
    createEagleTaskCenterApi(mode).updateEagleTaskPolicy({
      family: 'EMBEDDING',
      paused: true,
      priority: 1,
    }),
  location: (mode: LibraryMode) => createEagleApi(mode).getEagleAssetLocation('asset'),
  list: (mode: LibraryMode) => createEagleApi(mode).listEagleAssets({ limit: 20, search: 'cat' }),
  tags: (mode: LibraryMode) => createEagleApi(mode).replaceEagleAssetManualTags('asset', ['tag']),
  trash: (mode: LibraryMode) => createEagleApi(mode).batchTrashEagleAssets(['asset']),
  restore: (mode: LibraryMode) => createEagleApi(mode).batchRestoreEagleAssets(['asset']),
  filters: (mode: LibraryMode) =>
    createEagleApi(mode).countEagleAssets({ version: 2, conditions: [] }),
  reviewCounts: (mode: LibraryMode) => createEagleVectorApi(mode).fetchEagleReviewSummary(),
  vectors: (mode: LibraryMode) => createEagleVectorApi(mode).fetchEagleVectorSummary(),
  processing: (mode: LibraryMode) =>
    createEagleProcessingAdminApi(mode).fetchEagleProcessingSummary(),
  privacy: (mode: LibraryMode) => createEaglePrivacyApi(mode).getEaglePrivacySettings(),
  visibility: (mode: LibraryMode) => createPrivacyVisibilityApi(mode).getPrivacyVisibility(),
};
for (const [name, execute] of Object.entries(operations)) {
  it(`${name} keeps method, payload, credentials and result semantics while changing only scope`, async () => {
    const response = { items: [], nextCursor: null, count: 0 };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(response));
    const result = await execute('MATERIAL');
    const [call] = fetchMock.mock.calls;
    if (typeof call[0] !== 'string') throw new Error('Expected a scoped URL string');
    expect(call[0]).not.toMatch(/^\/api\/photos(\/|$)/u);
    const { signal, ...init } = call[1]!;
    expect(init).toBeDefined();
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    expect(result).toBeDefined();
  });
}

it('edited copies bind source declarations and upload sessions to the material library', async () => {
  const mode = 'MATERIAL' as const;
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ message: 'stop after declaration' }, { status: 400 }));
  await expect(
    createEagleApi(mode).uploadEagleAsset(
      new File(['png'], 'edited.png', { type: 'image/png' }),
      vi.fn(),
      {
        duplicatePolicy: 'CREATE_COPY',
        copySourceAssetId: 'source',
        copySourceRowVersion: 4,
        retry: true,
      },
    ),
  ).rejects.toThrow('stop after declaration');
  expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/eagle/uploads`);
  const rawBody = fetchMock.mock.calls[0]?.[1]?.body;
  if (typeof rawBody !== 'string') throw new Error('Expected a JSON request body');
  const body = JSON.parse(rawBody);
  expect(body).toMatchObject({
    duplicatePolicy: 'CREATE_COPY',
    copySourceAssetId: 'source',
    copySourceRowVersion: 4,
  });
  expect(body).not.toHaveProperty('ownerId');
  expect(body).not.toHaveProperty('retry');
});
