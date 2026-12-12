import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserSessionService } from './browser-session.service';
test('logout clears the session and the material privacy grant', () => {
  const cleared: string[] = [];
  const browser = new BrowserSessionService({ getOrThrow: () => 'http://localhost:8180' } as never);
  browser.clear({ clearCookie: (name: string) => cleared.push(name) } as never);
  assert.ok(cleared.includes('sekereagle_access'));
  assert.ok(cleared.includes('sekereagle_refresh'));
  assert.ok(cleared.includes('sekereagle_privacy_visibility'));
});
