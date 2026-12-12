import assert from 'node:assert/strict';
import test from 'node:test';
import { EagleService } from './eagle.service';
import { EagleUploadService } from './eagle-upload.service';

const ownerId = '11111111-1111-4111-8111-111111111111';

test('legacy asset queries are explicitly material scoped', async () => {
  let where: Record<string, unknown> | undefined;
  const prisma = {
    eagleAsset: {
      findMany: async (args: any) => {
        where = args.where;
        return [];
      },
    },
  };
  await new EagleService(prisma as never, undefined, 'MATERIAL').listAssets(ownerId, { limit: 50 });
  assert.equal(where?.libraryMode, 'MATERIAL');
});

test('upload creation freezes the target library on the session', async () => {
  let data: Record<string, unknown> | undefined;
  const prisma = {
    uploadSession: {
      create: async (args: any) => {
        data = args.data;
        return { id: 'session', size: 1n };
      },
    },
  };
  const storage = {
    createMultipartUpload: async () => 'multipart',
    abortMultipartUpload: async () => {},
  };
  const capabilities = { assertUploadAllowed: () => ({ mimeType: 'image/jpeg' }) };
  await new EagleUploadService(
    prisma as never,
    storage as never,
    capabilities as never,
    {} as never,
    'MATERIAL',
  ).initiate(ownerId, { originalName: 'material.jpg', mimeType: 'image/jpeg', size: 1 });
  assert.equal(data?.libraryMode, 'MATERIAL');
});

test('material counts reject retired photo rules before database access', async () => {
  const service = new EagleService({} as never, undefined, 'MATERIAL');
  const query = {
    version: 2,
    conditions: [
      {
        id: 'photo',
        match: 'ALL',
        result: 'MATCH',
        rules: [{ id: 'gps', field: 'GPS', operator: 'EQUALS', value: 'WITH' }],
      },
    ],
  };
  await assert.rejects(() => service.countAssets(ownerId, query), /不支持的字段/);
});
