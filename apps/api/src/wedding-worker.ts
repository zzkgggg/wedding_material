import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { ConfigService } from '@nestjs/config';
import { assertSafeRuntimeTarget } from '@sekereagle/config';
import type { WeddingRun } from '@prisma/client';
import { SHARED_LIBRARY_OWNER_KEY } from './auth/library-workspace-owner.service';
import { PrismaService } from './prisma/prisma.service';
import { ObjectStorageService } from './storage/object-storage.service';
import { objectStorageRuntimeOptions } from './config/runtime-config';
import {
  ensureActor,
  json,
  profiles,
  projectData,
  providerSchema,
  saveVersion,
  type Db,
} from './wedding/domain';
import { CodexBridge, Compatible, compatibleReady, ModelError, Offline } from './wedding/providers';
import { syncInbox } from './wedding/sync';
import { PictureError, workflow } from './wedding/workflow';

const expiry = () => new Date(Date.now() + 60000);
const bridge = new CodexBridge();
const compatible = new Compatible();
function online() {
  return {
    workerAt: new Date(),
    codexOnline: bridge.online,
    syncReady: !!(process.env.WEDDING_CF_ACCOUNT_ID && process.env.WEDDING_CF_TOKEN),
    compatibleReady: compatibleReady(),
  };
}
export async function claim(db: PrismaService, kind: 'sync' | 'model', mac: boolean) {
  const lease = randomUUID();
  const rows = await db.$queryRaw<
    WeddingRun[]
  >`UPDATE "WeddingRun" SET "lease"=${lease},"expiresAt"=${expiry()},"state"='RUNNING',"updatedAt"=NOW(),"startedAt"=COALESCE("startedAt",NOW()),"stage"='读取资料'
 WHERE id=(SELECT id FROM "WeddingRun" WHERE (state='QUEUED' OR (state='RUNNING' AND "expiresAt"<NOW()))
 AND ((${kind}='sync' AND kind='SYNC') OR (${kind}='model' AND kind IN ('GENERATE','DISCUSS') AND (${mac} OR provider->>'kind'='compatible')))
 ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
  return rows[0];
}
export async function checkRun(tx: Db, r: WeddingRun) {
  const { id, ownerId, lease, actorId, authVersion } = r;
  const alive = await tx.weddingRun.findFirst({
    where: { id, lease, state: 'RUNNING', expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  if (!alive) throw new Error('租约失效');
  await ensureActor(tx, ownerId, actorId, authVersion);
  if (r.projectId) {
    const p = await projectData(tx, ownerId, r.projectId);
    if (r.basis !== p.basis || p.version !== r.baseVersion) throw new Error('资料变更');
    const s = await tx.weddingAgentSettings.findUnique({
      where: { ownerId },
      select: { providers: true },
    });
    if (
      !profiles(s?.providers ?? []).some(
        (x) => JSON.stringify(x) === JSON.stringify(providerSchema.parse(r.provider)),
      )
    )
      throw new Error('配置变更');
  }
}
async function execute(db: PrismaService, storage: ObjectStorageService, r: WeddingRun) {
  const where = { id: r.id, lease: r.lease, state: 'RUNNING' };
  const renew = setInterval(
    () =>
      void db.weddingRun
        .updateMany({
          where: { ...where, expiresAt: { gt: new Date() } },
          data: { expiresAt: expiry() },
        })
        .catch(() => {}),
    15000,
  );
  try {
    const verify = () => checkRun(db, r);
    await verify();
    let result;
    if (r.kind === 'SYNC') {
      result = await syncInbox(
        db,
        storage,
        r,
        (tx) => checkRun(tx, r),
        async (report) => {
          await db.weddingRun.update({
            where: { ...where, expiresAt: { gt: new Date() } },
            data: { stage: '更新问卷', result: json(report) },
          });
        },
      );
    } else {
      const adapter = providerSchema.parse(r.provider).kind === 'codex' ? bridge : compatible;
      result = await workflow(db, storage, r, adapter, verify, async (stage, draft) => {
        await db.weddingRun.update({
          where: { ...where, expiresAt: { gt: new Date() } },
          data: { stage, checkpoint: json(draft) },
        });
      });
    }
    await db.$transaction(async (tx) => {
      await checkRun(tx, r);
      const output =
        'draft' in result && result.draft
          ? await saveVersion(tx, r, result.draft)
          : 'proposal' in result
            ? result.proposal
            : result;
      await tx.weddingRun.update({
        where: { ...where, expiresAt: { gt: new Date() } },
        data: {
          state: 'DONE',
          lease: null,
          lockKey: null,
          stage: '完成',
          result: json(output),
          checkpoint: {},
          finishedAt: new Date(),
        },
      });
    });
  } catch (e) {
    const error =
      e instanceof PictureError
        ? '图片处理失败，请重试：' + e.message
        : e instanceof ModelError
          ? '模型未返回有效结果，请检查模型配置或重试。'
          : r.kind === 'SYNC'
            ? '同步中断，请检查收件凭据、存储和网络后重试。'
            : '资料、访问权限或执行环境已变化，请刷新后重试。';
    await db.weddingRun.updateMany({
      where,
      data:
        e instanceof Offline
          ? { lease: null, state: 'QUEUED', stage: '等待计算节点' }
          : {
              lease: null,
              state: 'FAILED',
              lockKey: null,
              error,
              stage: '执行失败',
              finishedAt: new Date(),
            },
    });
  } finally {
    clearInterval(renew);
  }
}
async function main() {
  const env = process.env;
  assertSafeRuntimeTarget({
    databaseUrl: env.DATABASE_URL ?? '',
    s3Endpoint: env.S3_ENDPOINT ?? '',
    s3Bucket: env.S3_BUCKET ?? '',
  });
  for (const k of [
    'WEDDING_CF_TIMEOUT_MS',
    'WEDDING_CONTEXT_CHARS',
    'WEDDING_IMAGE_BATCH',
    'WEDDING_RESULT_BYTES',
    'WEDDING_MODEL_TIMEOUT_MS',
  ])
    if (env[k] && (!Number.isSafeInteger(Number(env[k])) || Number(env[k]) <= 0))
      throw new Error(k);
  const db = new PrismaService();
  const storage = new ObjectStorageService(
    new ConfigService({ ...env, ...objectStorageRuntimeOptions(env) }),
  );
  const server = bridge.listen();
  let closing = false;
  const stop = () => {
    closing = true;
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  async function loop(kind: 'sync' | 'model' | 'status') {
    while (!closing) {
      try {
        if (kind === 'status') {
          const ownerId = (
            await db.appDeploymentIdentity.findUnique({ where: { id: SHARED_LIBRARY_OWNER_KEY } })
          )?.value;
          if (ownerId) {
            const data = online();
            await db.weddingAgentSettings.upsert({
              where: { ownerId },
              create: { ownerId, ...data },
              update: data,
            });
          }
        } else {
          const run = await claim(db, kind, bridge.online);
          if (run) {
            await execute(db, storage, run);
            continue;
          }
        }
      } catch {
        console.error('婚策后台暂不可用，稍后重试');
      }
      await wait(kind === 'status' ? 8000 : 2000);
    }
  }
  await Promise.all([loop('sync'), loop('model'), loop('status')]);
  server?.close();
  storage.onModuleDestroy();
  await db.$disconnect();
}
if (require.main === module) void main();
