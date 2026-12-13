import assert from 'node:assert/strict';
import test from 'node:test';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AccessAuthGuard } from '../auth/access-auth.guard';
import { BrowserOriginGuard } from '../auth/browser-origin.guard';
import { BrowserPrincipalGuard } from '../auth/browser-principal.guard';
import { EagleBrowserCaptureController } from './eagle-browser-capture.controller';

test('browser capture endpoints require browser authentication', () => {
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, EagleBrowserCaptureController), [
    AccessAuthGuard,
    BrowserPrincipalGuard,
  ]);
});

test('browser capture keeps origin checks on every state-changing endpoint', () => {
  for (const name of ['initiate', 'presignPart', 'complete', 'abort'] as const) {
    const handler = Object.getOwnPropertyDescriptor(EagleBrowserCaptureController.prototype, name)
      ?.value as object | undefined;
    assert.ok(handler);
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, handler), [BrowserOriginGuard]);
  }
});
