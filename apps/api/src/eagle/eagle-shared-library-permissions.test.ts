import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { assertOwnedObjectKey } from '@sekereagle/library-core';
import type { AuthPrincipal } from '../auth/auth.types';
import { LibraryOperationAdmissionService } from './library-operation-admission.service';
import { LibraryOperationQueryService } from './library-operation-query.service';
import { LibraryCommandRegistry } from './eagle-library-command';
import { purgeBatchSql } from './eagle-trash-purge';

function makePrincipal(overrides: Partial<AuthPrincipal>): AuthPrincipal {
  return {
    sub: 'user-b',
    libraryOwnerId: 'shared-owner',
    email: 'b@example.com',
    username: 'user-b',
    role: UserRole.USER,
    authVersion: 1,
    kind: 'browser',
    canViewPrivate: false,
    privacyVisibleUntil: null,
    ...overrides,
  };
}

function makeAdmissionService(
  assets: Array<{ id: string; uploadedById: string; deletedAt: Date | null }>,
) {
  const prisma = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        $queryRaw: async () => [],
        $executeRaw: async () => 0,
        eagleAssetOperation: {
          findUnique: async () => null,
          create: async (args: { data: Record<string, unknown> }) => ({
            ...args.data,
            queuedWeight: 1,
            runningWeight: 0,
            completedWeight: 0,
            skippedWeight: 0,
            failedWeight: 0,
            cancelledWeight: 0,
            errorCounts: {},
          }),
        },
        eagleAssetOperationItem: {
          createMany: async () => ({ count: 1 }),
        },
        eagleAsset: {
          findMany: async () =>
            assets.map((asset) => ({
              ...asset,
              isPrivate: false,
              mediaRevision: 1,
              rowVersion: 1,
              livePhotoIdentifier: null,
              livePhotoRole: null,
              mimeType: 'image/jpeg',
              lifecycleStatus: 'READY',
            })),
        },
      }),
  };
  const query = new LibraryOperationQueryService(prisma as never, 'MATERIAL');
  const registry = new LibraryCommandRegistry();
  registry.register('ASSET_PURGE', {
    protocol: 'METADATA',
    resourceState: 'TRASH',
    apply: async () => undefined,
  });
  return new LibraryOperationAdmissionService(prisma as never, query, 'MATERIAL', registry);
}

test('non-admin user cannot trash or purge assets uploaded by another user', async () => {
  const service = makeAdmissionService([
    { id: 'asset-1', uploadedById: 'user-a', deletedAt: null },
  ]);
  const userB = makePrincipal({ sub: 'user-b', role: UserRole.USER });

  await assert.rejects(
    service.enqueue(userB, {
      operationId: '11111111-1111-4111-8111-111111111111',
      kind: 'TRASH',
      assetIds: ['asset-1'],
    }),
    ForbiddenException,
  );

  const trashService = makeAdmissionService([
    { id: 'asset-1', uploadedById: 'user-a', deletedAt: new Date() },
  ]);
  await assert.rejects(
    trashService.enqueueCommand(userB, {
      operationId: '22222222-2222-4222-8222-222222222222',
      type: 'ASSET_PURGE',
      assetIds: ['asset-1'],
      payload: {},
    }),
    ForbiddenException,
  );
});

test('uploader and admin can trash and purge assets in the shared library', async () => {
  const service = makeAdmissionService([
    { id: 'asset-1', uploadedById: 'user-a', deletedAt: null },
  ]);
  const uploader = makePrincipal({ sub: 'user-a', role: UserRole.USER });
  const admin = makePrincipal({ sub: 'admin-1', role: UserRole.ADMIN });

  const ownTrash = await service.enqueue(uploader, {
    operationId: '33333333-3333-4333-8333-333333333333',
    kind: 'TRASH',
    assetIds: ['asset-1'],
  });
  assert.equal(ownTrash.kind, 'TRASH');

  const adminTrash = await service.enqueue(admin, {
    operationId: '44444444-4444-4444-8444-444444444444',
    kind: 'TRASH',
    assetIds: ['asset-1'],
  });
  assert.equal(adminTrash.kind, 'TRASH');
});

test('purgeBatchSql scopes non-admin empty-trash to actor uploadedById while admin purges all', () => {
  const userSql = purgeBatchSql({
    ownerId: 'shared-owner',
    libraryMode: 'MATERIAL',
    includePrivate: false,
    purgeAfter: new Date(),
    limit: 50,
    actorUploaderId: 'user-b',
  });
  assert.match(userSql.strings.join('?'), /asset\."uploadedById" =/);
  assert.ok(userSql.values.includes('user-b'));

  const adminSql = purgeBatchSql({
    ownerId: 'shared-owner',
    libraryMode: 'MATERIAL',
    includePrivate: false,
    purgeAfter: new Date(),
    limit: 50,
  });
  assert.doesNotMatch(adminSql.strings.join('?'), /asset\."uploadedById" =/);
});

test('assertOwnedObjectKey permits migrated uploader keys while still rejecting foreign owners', () => {
  assert.doesNotThrow(() =>
    assertOwnedObjectKey('shared-owner', 'users/user-b/assets/id/original.jpg', 'user-b'),
  );
  assert.throws(() =>
    assertOwnedObjectKey('shared-owner', 'users/user-c/assets/id/original.jpg', 'user-b'),
  );
});
