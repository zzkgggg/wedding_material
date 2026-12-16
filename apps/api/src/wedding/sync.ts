import { spawn, execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { decodeHeifFile, readCameraRaw } from '@sekereagle/media-core';
import sharp from 'sharp';
import type { WeddingRun } from '@prisma/client';
import { z } from 'zod';
import type { PrismaService } from '../prisma/prisma.service';
import type { ObjectStorageService } from '../storage/object-storage.service';
import { parseArchive, protocolBytes, type FilePart } from './archive';
import { json, type Db } from './domain';

const objectSchema = z.object({
  key: z.string(),
  size: z.number().int(),
  etag: z.string(),
  custom_metadata: z.object({ id: z.string().optional() }).nullish(),
});
type Remote = z.infer<typeof objectSchema>;
export type SyncResult = {
  added: number;
  changed: number;
  skipped: number;
  failures: { key: string; reason: string }[];
};
export interface Inbox {
  list(after: string): Promise<Remote[]>;
  download(o: Remote, path: string): Promise<void>;
}
const bucket = ['--bucket-name', 'survey'];
const prefix = 'survey_list/';
// Only the dedicated container's cf profile is mounted. Never fall back to the
// operator's default login or expose the process environment to the CLI.
export function inboxEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const { PATH, HOME, WEDDING_CF_TOKEN, WEDDING_CF_ACCOUNT_ID } = env;
  if (!WEDDING_CF_ACCOUNT_ID) return;
  const base = { PATH, HOME, CLOUDFLARE_ACCOUNT_ID: WEDDING_CF_ACCOUNT_ID };
  if (env.WEDDING_CF_AUTH === 'oauth') {
    if (
      env.WEDDING_CONTAINER !== '1' ||
      !HOME ||
      !existsSync(join(HOME, '.config/cloudflare/config/default.json'))
    )
      return;
    return base;
  }
  if (env.WEDDING_CF_AUTH || !WEDDING_CF_TOKEN) return;
  return { ...base, CLOUDFLARE_API_TOKEN: WEDDING_CF_TOKEN };
}
function cli() {
  const env = inboxEnvironment();
  if (!env) throw new Error('未配置收件凭据');
  return { timeout: Number(process.env.WEDDING_CF_TIMEOUT_MS || 180000), env };
}
export const cloudInbox: Inbox = {
  async list(after) {
    const { stdout } = await promisify(execFile)(
      'cf',
      [
        'r2',
        'objects',
        'list',
        ...bucket,
        '--prefix',
        prefix,
        '--per-page',
        '100',
        ...(after ? ['--start-after', after] : []),
      ],
      cli(),
    );
    return z.array(objectSchema).parse(JSON.parse(stdout));
  },
  async download(o, path) {
    // cf encodes positional object keys. Passing an escaped Chinese name double-encodes it.
    const child = spawn('cf', ['r2', 'objects', 'get', o.key, ...bucket], {
      ...cli(),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const status = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => (code === 0 ? resolve() : reject(new Error('R2 下载失败'))));
    });
    let total = 0;
    const digest = createHash('md5');
    try {
      await Promise.all([
        status,
        pipeline(
          child.stdout,
          async function* (input) {
            for await (const chunk of input as AsyncIterable<Buffer>) {
              total += chunk.length;
              if (total > o.size) throw new Error('长度变化');
              digest.update(chunk);
              yield chunk;
            }
          },
          createWriteStream(path, { flags: 'wx' }),
        ),
      ]);
      if (total !== o.size || digest.digest('hex') !== o.etag.replaceAll('"', ''))
        throw new Error('来源已变化');
    } finally {
      child.kill();
    }
  },
};
export async function thumbnail(path: string, part: FilePart, dir: string) {
  const source = join(dir, 'source.' + part.path.split('.').pop());
  await pipeline(
    createReadStream(path, { start: part.offset, end: part.offset + part.size - 1 }),
    createWriteStream(source),
  );
  return renderPreview(source, dir);
}
export async function renderPreview(source: string, dir: string) {
  let input = source;
  if (/\.hei[cf]$/.test(source)) {
    input = join(dir, 'converted.png');
    await decodeHeifFile(source, input);
  }
  if (source.endsWith('.dng')) {
    input = join(dir, 'converted.tiff');
    await readCameraRaw(source, input, undefined, 'BROWSE');
  }
  return sharp(input)
    .rotate()
    .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
}
export async function syncInbox(
  db: PrismaService,
  storage: ObjectStorageService,
  run: WeddingRun,
  guard: (tx: Db) => Promise<void>,
  progress: (report: SyncResult) => Promise<void>,
  inbox = cloudInbox,
) {
  const { ownerId } = run;
  const result: SyncResult = { added: 0, skipped: 0, changed: 0, failures: [] };
  let after = '';
  do {
    const page = await inbox.list(after);
    if (!page.length) break;
    const last = page.at(-1)!.key;
    if (after && Buffer.compare(Buffer.from(last), Buffer.from(after)) <= 0)
      throw new Error('R2 分页未前进');
    after = last;
    const files = page.filter(
      (o) =>
        /^survey_list\/[^/\\\p{C}]+\.zip$/u.test(o.key) && (!run.message || run.message === o.key),
    );
    const known = await db.weddingQuestionnaire.findMany({
      where: {
        ownerId,
        OR: [
          { key: { in: files.map((o) => o.key) } },
          { submission: { in: files.map((o) => o.custom_metadata?.id ?? '') } },
        ],
      },
      select: { key: true, etag: true, submission: true, id: true },
    });
    for (const o of files) {
      const submission = o.custom_metadata?.id;
      const previous = known.find((s) => s.key === o.key || s.submission === submission);
      if (
        previous?.etag === o.etag &&
        previous.key === o.key &&
        previous.submission === submission
      ) {
        result.skipped++;
        continue;
      }
      if (
        !submission ||
        !/^[a-f0-9]{32}$/.test(submission) ||
        o.size > protocolBytes ||
        o.size <= 22 ||
        (previous && (previous.key !== o.key || previous.submission !== submission))
      ) {
        result.failures.push({ key: o.key, reason: '提交编号冲突或文件不符合问卷站协议' });
        continue;
      }
      const dir = await mkdtemp(join(tmpdir(), 'wedding-inbox-'));
      const path = join(dir, 'package.zip');
      let reason = '下载失败或对象已变化';
      try {
        await inbox.download(o, path);
        reason = '问卷格式、附件或校验和错误';
        const parsed = await parseArchive(path);
        reason = '保存失败';
        const revision = randomUUID(),
          id = previous?.id ?? randomUUID();
        const root = 'wedding/' + ownerId + '/' + revision + '/';
        const archive = root + 'survey.zip';
        await storage.putStream(archive, createReadStream(path), o.size, 'application/zip');
        for (const f of parsed.files) {
          if (!f.image) continue;
          const thumb = await thumbnail(path, f, dir).catch(() => null);
          if (thumb) {
            f.preview = root + f.id + '.jpg';
            await storage.putObject(f.preview, thumb, 'image/jpeg');
          }
        }
        await db.$transaction(async (tx) => {
          await guard(tx);
          const data = {
            name: parsed.name,
            submittedAt: parsed.submittedAt,
            attachmentCount: parsed.files.length,
            revision,
            submission,
            etag: o.etag,
          };
          if (previous)
            await tx.weddingQuestionnaire.update({
              where: { id, ownerId, etag: previous.etag },
              data,
            });
          else await tx.weddingQuestionnaire.create({ data: { id, ownerId, key: o.key, ...data } });
          await tx.weddingSnapshot.create({
            data: {
              id: revision,
              surveyId: id,
              archive,
              etag: o.etag,
              answers: json(parsed.answers),
            },
          });
          if (parsed.files.length)
            await tx.weddingAttachment.createMany({
              data: parsed.files.map((f) => ({ ...f, snapshotId: revision })),
            });
        });
        if (previous) result.changed++;
        else result.added++;
      } catch {
        result.failures.push({ key: o.key, reason });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      await progress(result);
    }
    if (run.message && files.length) break;
  } while (after);
  if (run.message && !result.added && !result.changed && !result.skipped && !result.failures.length)
    result.failures.push({ key: run.message, reason: '云端未找到该问卷' });
  return result;
}
