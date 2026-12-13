import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const accountSource = await readFile(
  new URL('./components/account/AccountHome.tsx', import.meta.url),
  'utf8',
);

void test('账号页提供完整的修改密码与用户名入口', () => {
  assert.match(accountSource, /\/api\/auth\/me\/password/);
  assert.match(accountSource, /\/api\/auth\/me\/username/);
  assert.match(accountSource, /当前密码/);
  assert.match(accountSource, /新密码/);
  assert.match(accountSource, /确认新密码/);
  assert.match(accountSource, /autoComplete="current-password"/);
  assert.match(accountSource, /autoComplete="new-password"/);
});

void test('账号页已移除连接令牌与备份模块', () => {
  assert.doesNotMatch(accountSource, /\/api\/tokens/);
  assert.doesNotMatch(accountSource, /BackupPanel/);
});
