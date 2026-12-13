import assert from 'node:assert/strict';
import test from 'node:test';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { PrismaService } from '../prisma/prisma.service';
import { AccessAuthGuard } from './access-auth.guard';
import { AuthController } from './auth.controller';
import { DeploymentIdentityService } from './deployment-identity.service';

test('creates one persistent random deployment identity and memoizes database access', async () => {
  let calls = 0;
  const prisma = {
    appDeploymentIdentity: {
      async upsert(input: { create: { value: string } }) {
        calls += 1;
        assert.match(input.create.value, /^[0-9a-f]{64}$/u);
        return { value: 'd'.repeat(64) };
      },
    },
  } as unknown as PrismaService;
  const service = new DeploymentIdentityService(prisma);

  assert.equal(await service.get(), 'd'.repeat(64));
  assert.equal(await service.get(), 'd'.repeat(64));
  assert.equal(calls, 1);
});

test('the session endpoint reports the deployment identity next to the user', async () => {
  const handler = Reflect.get(AuthController.prototype, 'me') as object;
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, handler), [AccessAuthGuard]);
  const controller = new AuthController(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { get: async () => 'a'.repeat(64) } as never,
  );
  const principal = {
    sub: 'owner-1',
    email: 'owner@example.com',
    username: 'owner',
    role: 'USER',
  };

  assert.deepEqual(await controller.me(principal as never), {
    user: { id: 'owner-1', email: 'owner@example.com', username: 'owner', role: 'USER' },
    deploymentId: 'a'.repeat(64),
  });
});
