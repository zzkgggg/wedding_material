import assert from 'node:assert/strict';
import test from 'node:test';
import { AccessAuthGuard } from './access-auth.guard';
import { ACCESS_COOKIE_NAME } from './auth.constants';
import { LIBRARY_MODE } from '../eagle/library-mode';

function context(controller: object, headers: Record<string, string> = {}) {
  const request = { method: 'GET', headers, cookies: { [ACCESS_COOKIE_NAME]: 'token' } };
  return {
    request,
    value: {
      switchToHttp: () => ({ getRequest: () => request }),
      getClass: () => controller,
    },
  };
}

function guard(grants: Array<string>) {
  return new AccessAuthGuard(
    { verifyAccessToken: async () => ({ sub: 'owner', libraryOwnerId: 'shared-owner' }) } as never,
    {
      readGrant: async (_owner: string, _request: unknown, mode: string) => {
        grants.push(mode);
        return null;
      },
    } as never,
    { canActivate: () => true } as never,
  );
}

test('bearer token authentication is rejected now that external connection tokens are removed', async () => {
  class MaterialController {}
  const grants: string[] = [];
  const { value } = context(MaterialController, { authorization: 'Bearer sea_pat_removed' });
  await assert.rejects(() => guard(grants).canActivate(value as never), /不支持外部连接令牌认证/);
  assert.equal(grants.length, 0);
});

test('unknown controllers fail closed instead of inheriting material private access', async () => {
  class UnknownController {}
  const grants: string[] = [];
  const { request, value } = context(UnknownController);
  assert.equal(await guard(grants).canActivate(value as never), true);
  assert.equal(grants.length, 0);
  assert.equal((request as { user?: { canViewPrivate?: boolean } }).user?.canViewPrivate, false);
});

test('declared material controllers read the material grant; other modes stay closed', async () => {
  class MaterialController {}
  Reflect.defineMetadata(LIBRARY_MODE, 'MATERIAL', MaterialController);
  const materialGrants: string[] = [];
  const material = context(MaterialController);
  await guard(materialGrants).canActivate(material.value as never);
  assert.deepEqual(materialGrants, ['MATERIAL']);

  // Only material controllers declare the unlock; any other metadata keeps the route closed.
  class LegacyPhotoController {}
  Reflect.defineMetadata(LIBRARY_MODE, 'PHOTO', LegacyPhotoController);
  const legacyGrants: string[] = [];
  const legacy = context(LegacyPhotoController);
  const request = legacy.request as { user?: { canViewPrivate?: boolean } };
  await guard(legacyGrants).canActivate(legacy.value as never);
  assert.deepEqual(legacyGrants, []);
  assert.equal(request.user?.canViewPrivate, false);
});
