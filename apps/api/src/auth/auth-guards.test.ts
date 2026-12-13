import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthPrincipal } from './auth.types';
import { BrowserPrincipalGuard } from './browser-principal.guard';

function contextFor(principal?: Partial<AuthPrincipal>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user: principal }) }),
    getHandler: () => contextFor,
    getClass: () => BrowserPrincipalGuard,
  } as unknown as ExecutionContext;
}

const browser: AuthPrincipal = {
  sub: 'browser-user',
  libraryOwnerId: 'shared-owner',
  email: 'browser@example.com',
  username: 'browser',
  role: UserRole.USER,
  authVersion: 0,
  kind: 'browser',
  canViewPrivate: false,
  privacyVisibleUntil: null,
};

void test('browser-only guard accepts browser sessions and rejects missing or non-browser principals', () => {
  const guard = new BrowserPrincipalGuard();
  assert.equal(guard.canActivate(contextFor(browser)), true);
  assert.throws(() => guard.canActivate(contextFor(undefined)));
  assert.throws(() => guard.canActivate(contextFor({ ...browser, kind: 'pat' as never })));
});
