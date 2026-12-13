import assert from 'node:assert/strict';
import test from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UserRole, type User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { PrismaService } from '../prisma/prisma.service';
import {
  ChangePasswordDto,
  LoginDto,
  CreateUserDto,
  ResetPasswordDto,
  UpdateUsernameDto,
} from './dto';
import { PasswordService } from './password.service';

void test('登录契约接受并规范化邮箱，拒绝旧用户名格式', async () => {
  const valid = plainToInstance(LoginDto, {
    email: '  Seker@Example.COM ',
    password: 'correct-password',
  });
  assert.equal((await validate(valid)).length, 0);
  assert.equal(valid.email, 'seker@example.com');

  const invalid = plainToInstance(LoginDto, {
    email: 'seker',
    password: 'correct-password',
  });
  assert.ok((await validate(invalid)).some((error) => error.property === 'email'));
});

void test('用户名契约规范化空白并限制 1-64 个字符', async () => {
  const valid = plainToInstance(UpdateUsernameDto, { username: '  张   三  ' });
  assert.equal((await validate(valid)).length, 0);
  assert.equal(valid.username, '张 三');

  const empty = plainToInstance(UpdateUsernameDto, { username: '   ' });
  assert.ok((await validate(empty)).some((error) => error.property === 'username'));

  const tooLong = plainToInstance(UpdateUsernameDto, { username: 'a'.repeat(65) });
  assert.ok((await validate(tooLong)).some((error) => error.property === 'username'));
});

void test('创建用户支持显式用户名或默认取邮箱前缀，并支持修改用户名', async () => {
  const created: Array<{ email: string; username: string }> = [];
  let updatedUsername = '';
  const prisma = {
    user: {
      findUnique: () => Promise.resolve(null),
      create: (input: {
        data: { email: string; username: string; passwordHash: string; role: UserRole };
      }) => {
        created.push({ email: input.data.email, username: input.data.username });
        return Promise.resolve({
          id: `user-${created.length}`,
          ...input.data,
          authVersion: 0,
          disabledAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      },
      update: (input: { where: { id: string }; data: { username: string } }) => {
        updatedUsername = input.data.username;
        return Promise.resolve({
          id: input.where.id,
          email: 'alice@example.com',
          username: input.data.username,
          passwordHash: 'hash',
          role: UserRole.USER,
          authVersion: 0,
          disabledAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      },
    },
    appDeploymentIdentity: {
      create: () => Promise.resolve({ id: 'shared-library-owner', value: 'user-1' }),
    },
  } as unknown as PrismaService;
  const service = new PasswordService(prisma);

  const fallback = await service.createUser('Alice@Example.com', '123456', UserRole.USER);
  assert.equal(fallback.username, 'alice');

  const explicit = await service.createUser(
    'bob@example.com',
    '123456',
    UserRole.USER,
    '  设计师小王  ',
  );
  assert.equal(explicit.username, '设计师小王');

  const existingPrisma = {
    ...prisma,
    user: {
      ...prisma.user,
      findUnique: () => Promise.resolve({ id: 'user-1' }),
    },
  } as unknown as PrismaService;
  const updated = await new PasswordService(existingPrisma).updateUsername('user-1', '  王小明  ');
  assert.equal(updated.username, '王小明');
  assert.equal(updatedUsername, '王小明');
});

void test('密码契约允许 6 位及以上密码并拒绝不足 6 位密码', async () => {
  for (const [Type, validData, invalidData, expectedProps] of [
    [
      LoginDto,
      { email: 'owner@example.com', password: '123456' },
      { email: 'owner@example.com', password: '12345' },
      ['password'],
    ],
    [
      CreateUserDto,
      { email: 'owner@example.com', password: '123456' },
      { email: 'owner@example.com', password: '12345' },
      ['password'],
    ],
    [
      ChangePasswordDto,
      { currentPassword: '123456', newPassword: 'abcdef' },
      { currentPassword: 'short', newPassword: 'short' },
      ['currentPassword', 'newPassword'],
    ],
    [ResetPasswordDto, { newPassword: '123456' }, { newPassword: '12345' }, ['newPassword']],
  ] as const) {
    assert.equal((await validate(plainToInstance(Type as new () => object, validData))).length, 0);
    assert.deepEqual(
      (await validate(plainToInstance(Type as new () => object, invalidData)))
        .map((error) => error.property)
        .sort(),
      [...expectedProps],
    );
  }
});

void test('修改密码会更新哈希并撤销该用户的全部刷新令牌', async () => {
  const currentPassword = 'current-password';
  const user = {
    id: 'user-1',
    email: 'owner@example.com',
    username: 'owner',
    passwordHash: await bcrypt.hash(currentPassword, 4),
    role: UserRole.USER,
    authVersion: 0,
    disabledAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } satisfies User;
  let updatedHash = '';
  let incrementedAuthVersion = false;
  const revokedKinds: string[] = [];
  const prisma = {
    user: {
      findUnique: () => Promise.resolve(user),
      update: (input: { data: { passwordHash: string; authVersion: { increment: number } } }) => {
        updatedHash = input.data.passwordHash;
        incrementedAuthVersion = input.data.authVersion.increment === 1;
        return Promise.resolve(user);
      },
    },
    refreshToken: {
      updateMany: () => {
        revokedKinds.push('refresh');
        return Promise.resolve({ count: 1 });
      },
    },
    $transaction: (operations: Array<Promise<unknown>>) => Promise.all(operations),
  } as unknown as PrismaService;

  await new PasswordService(prisma).changePassword(user.id, currentPassword, 'new-password-123');

  assert.equal(await bcrypt.compare('new-password-123', updatedHash), true);
  assert.equal(incrementedAuthVersion, true);
  assert.deepEqual(revokedKinds, ['refresh']);
});

void test('当前密码错误时不修改账号', async () => {
  const user = {
    id: 'user-1',
    email: 'owner@example.com',
    username: 'owner',
    passwordHash: await bcrypt.hash('current-password', 4),
    role: UserRole.USER,
    authVersion: 0,
    disabledAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } satisfies User;
  let transactionStarted = false;
  const prisma = {
    user: { findUnique: () => Promise.resolve(user) },
    $transaction: () => {
      transactionStarted = true;
      throw new Error('不应执行事务');
    },
  } as unknown as PrismaService;

  await assert.rejects(
    new PasswordService(prisma).changePassword(user.id, 'wrong-password', 'new-password-123'),
    /当前密码错误/,
  );
  assert.equal(transactionStarted, false);
});

void test('所有新密码入口按 UTF-8 拒绝 bcrypt 会截断的密码', async () => {
  for (const password of ['a'.repeat(73), '中'.repeat(25), '😀'.repeat(19)]) {
    for (const [Type, data] of [
      [CreateUserDto, { email: 'owner@example.com', password }],
      [ResetPasswordDto, { newPassword: password }],
      [ChangePasswordDto, { currentPassword: 'current-password', newPassword: password }],
    ] as const) {
      assert.ok((await validate(plainToInstance(Type as new () => object, data))).length > 0);
    }
    const service = new PasswordService({} as never);
    await assert.rejects(service.createUser('owner@example.com', password, UserRole.USER), /72/);
    await assert.rejects(service.resetPassword('owner', password), /72/);
    await assert.rejects(service.changePassword('owner', 'current-password', password), /72/);
  }
  for (const password of ['a'.repeat(72), '中'.repeat(24), '😀'.repeat(18)]) {
    assert.equal(
      (await validate(plainToInstance(ResetPasswordDto, { newPassword: password }))).length,
      0,
    );
  }
});

void test('管理员重置密码及停用／恢复账号均撤销全部刷新令牌', async () => {
  for (const action of ['reset', 'disable', 'enable'] as const) {
    const revoked: string[] = [];
    const prisma = {
      user: { findUnique: async () => ({ id: 'owner' }), update: async () => ({ id: 'owner' }) },
      refreshToken: {
        updateMany: async () => {
          revoked.push('refresh');
          return { count: 1 };
        },
      },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    const service = new PasswordService(prisma);
    if (action === 'reset') await service.resetPassword('owner', 'new-valid-password');
    else await service.setDisabled('owner', action === 'disable');
    assert.deepEqual(revoked, ['refresh']);
  }
});
