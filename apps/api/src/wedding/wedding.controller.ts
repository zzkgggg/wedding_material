import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ApiTags, ApiBody, ApiQuery, ApiCookieAuth } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger';
import { Prisma, type WeddingRun } from '@prisma/client';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { classify, consent, restrict } from './policy';
import { z } from 'zod';
import { AccessAuthGuard } from '../auth/access-auth.guard';
import { AdminGuard } from '../auth/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { CurrentPrincipal } from '../auth/current-principal.decorator';
import { libraryOwnerIdOf as owner, type AuthPrincipal } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ObjectStorageService } from '../storage/object-storage.service';
import { StorageModule } from '../storage/storage.module';
import {
  applyProposal,
  conflict,
  ensureActor,
  json,
  material,
  profiles,
  projectData,
  providerSchema,
  read,
  saveVersion,
  surveySelect,
  type Db,
  type Answer,
  type Draft,
  type Provider,
} from './domain';

@Injectable()
export class WeddingGuard implements CanActivate {
  constructor(private readonly db: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const { user: u } = ctx.switchToHttp().getRequest<{ user: AuthPrincipal }>();
    if (u.kind !== 'browser') throw new NotFoundException();
    await ensureActor(this.db, owner(u), u.sub, u.authVersion);
    return true;
  }
}
const selection = z.strictObject({
  name: z.string().trim().min(1),
  ids: z
    .array(z.uuid())
    .min(1)
    .max(2)
    .refine((ids) => new Set(ids).size === ids.length),
  basis: z.string().optional(),
});
const revision = z.strictObject({ projectId: z.uuid(), version: z.number().int().positive() });
const summary = {
  id: true,
  kind: true,
  projectId: true,
  nodeId: true,
  stage: true,
  state: true,
  createdAt: true,
  updatedAt: true,
  startedAt: true,
  finishedAt: true,
  error: true,
  provider: true,
  baseVersion: true,
  workflow: true,
} as const;
const pageQuery = z.strictObject({
  search: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
});
const take = 30;
const projectSelect = {
  id: true,
  name: true,
  version: true,
  updatedAt: true,
  surveys: { select: surveySelect, orderBy: { seat: 'asc' } },
  runs: { select: summary, orderBy: { createdAt: 'desc' }, take: 1 },
} as const;
const active = ['RUNNING', 'QUEUED'];
async function current(db: Db, ownerId: string, id: string, version?: number) {
  const project = await projectData(db, ownerId, id);
  if (version !== undefined && version !== project.version) conflict();
  const outline = await db.weddingOutline.findUnique({
    where: { projectId_version: { projectId: id, version: project.version } },
  });
  if (!outline) throw new NotFoundException();
  return {
    project,
    preparation: outline.preparation as unknown as Draft['preparation'],
    outline,
    tree: outline.tree as unknown as Draft['tree'],
    evidence: outline.evidence as unknown as Draft['evidence'],
  };
}
function sameProvider(a: unknown, b: Provider) {
  const parsed = providerSchema.safeParse(a);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(b);
}
function expected(run: WeddingRun) {
  return { version: run.baseVersion, projectId: run.projectId! };
}
function bodyContract(schema: z.ZodType) {
  const { properties, items, required, type, additionalProperties } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
  });
  return ApiBody({
    schema: { properties, items, required, type, additionalProperties } as SchemaObject,
  });
}
const grantBody = z.strictObject({ userId: z.uuid(), enabled: z.boolean() });
const configureBody = z
  .array(providerSchema)
  .min(1)
  .refine((l) => new Set(l.map((p) => p.id)).size === l.length);
const restoreBody = z.strictObject({ version: z.number().int(), target: z.number().int() });
const syncBody = z.strictObject({
  key: z
    .string()
    .regex(/^survey_list\/[^/\\]+\.zip$/)
    .optional(),
});
const consentsBody = z.strictObject({ basis: z.string(), entries: z.array(consent) });
const noteBody = revision.extend({
  body: z.string().trim().min(1),
  anchor: z.string(),
  parentId: z.uuid().optional(),
});
const noteEdit = z.strictObject({
  revision: z.number().int(),
  body: z.string().trim().min(1).optional(),
  resolved: z.boolean().optional(),
});
const generateBody = z.strictObject({
  version: z.number().int(),
  confirmedBasis: z.string(),
  workflow: z.literal('interview-v2'),
  provider: providerSchema,
});
const discussBody = revision.extend({ message: z.string().trim().min(1) });
const editBody = revision.extend({
  title: z.string().trim().min(1),
  content: z.string(),
  purpose: z.string(),
  condition: z.string(),
  stopCondition: z.string(),
  order: z.number().int().nonnegative().optional(),
});
@ApiCookieAuth('cookie')
@ApiTags('Wedding')
@Controller('wedding')
@UseGuards(AccessAuthGuard, WeddingGuard)
export class WeddingController {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: ObjectStorageService,
  ) {}
  @Get('providers')
  async settings(@CurrentPrincipal() u: AuthPrincipal) {
    const ownerId = owner(u);
    const [s, sync, running] = await Promise.all([
      this.db.weddingAgentSettings.findUnique({ where: { ownerId } }),
      this.db.weddingRun.findFirst({
        where: { ownerId, kind: 'SYNC' },
        orderBy: { createdAt: 'desc' },
        select: { ...summary, result: true },
      }),
      this.db.weddingRun.findMany({
        where: { ownerId, projectId: { not: null }, state: { in: active } },
        select: summary,
      }),
    ]);
    const online = !!s?.workerAt && Date.now() - s.workerAt.getTime() < 35000;
    return {
      admin: u.role === 'ADMIN',
      providers: profiles(s?.providers ?? []),
      online,
      codexOnline: online && s?.codexOnline,
      syncReady: online && s?.syncReady,
      compatibleReady: online && s?.compatibleReady,
      sync,
      running,
    };
  }
  @Get('access')
  @UseGuards(AdminGuard)
  async access(@CurrentPrincipal() u: AuthPrincipal) {
    const grants = await this.db.weddingAccessGrant.findMany({ where: { ownerId: owner(u) } });
    const users = await this.db.user.findMany({
      where: { role: 'USER', disabledAt: null },
      select: { id: true, username: true, email: true },
    });
    return users.map((user) => ({ ...user, enabled: grants.some((g) => g.userId === user.id) }));
  }
  @Put('access')
  @bodyContract(grantBody)
  @UseGuards(AdminGuard)
  async grant(@CurrentPrincipal() u: AuthPrincipal, @Body() body: unknown) {
    const { userId, enabled } = read(grantBody, body);
    const ownerId = owner(u);
    if (!(await this.db.user.findUnique({ where: { id: userId, disabledAt: null, role: 'USER' } })))
      throw new NotFoundException();
    if (enabled)
      await this.db.weddingAccessGrant.upsert({
        where: { ownerId_userId: { ownerId, userId } },
        create: { ownerId, userId },
        update: {},
      });
    else await this.db.weddingAccessGrant.deleteMany({ where: { ownerId, userId } });
    return { enabled };
  }
  @Put('providers')
  @bodyContract(configureBody)
  @UseGuards(AdminGuard)
  async configure(@CurrentPrincipal() u: AuthPrincipal, @Body() body: unknown) {
    const list = read(configureBody, body);
    const ownerId = owner(u),
      providers = json(list);
    await this.db.weddingAgentSettings.upsert({
      where: { ownerId },
      create: { ownerId, providers },
      update: { providers },
    });
    return list;
  }
  @Get('questionnaires')
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  async surveys(@CurrentPrincipal() u: AuthPrincipal, @Query() query: unknown) {
    const { search, page } = read(pageQuery, query);
    const contains = { contains: search ?? '', mode: 'insensitive' as const };
    return this.db.weddingQuestionnaire.findMany({
      where: { ownerId: owner(u), OR: [{ name: contains }, { project: { name: contains } }] },
      select: { ...surveySelect, project: { select: projectSelect } },
      orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
      take,
      skip: (page - 1) * take,
    });
  }
  @Get('questionnaires/:id')
  @ApiQuery({ name: 'revision', required: false })
  async detail(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Query('revision') revision?: string,
  ) {
    const survey = await this.db.weddingQuestionnaire.findFirst({
      where: { id, ownerId: owner(u) },
      select: surveySelect,
    });
    if (!survey) throw new NotFoundException();
    const doc = await this.db.weddingSnapshot.findFirst({
      where: { surveyId: id, id: revision || survey.revision },
      select: {
        id: true,
        answers: true,
        attachments: {
          select: { id: true, path: true, image: true, allowed: true, size: true, preview: true },
        },
      },
    });
    if (!doc) throw new NotFoundException();
    const privacy = new Map(
      classify(doc.answers as unknown as Answer[]).flatMap((g) =>
        g.answers.map(
          (a) => [a, g.denied ? 'denied' : g.privateOnly ? 'internal' : 'normal'] as const,
        ),
      ),
    );
    return {
      ...survey,
      revision: doc.id,
      answers: Array.from(privacy, ([a, scope]) => ({ ...a, scope })),
      attachments: doc.attachments.map((f) => ({ ...f, preview: !!f.preview })),
    };
  }
  @Get('attachments/:id')
  @ApiQuery({ name: 'original', required: false })
  @Header('Cache-Control', 'private, no-store')
  async file(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Query('original') original: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.db.weddingAttachment.findFirst({
      where: { id, snapshot: { survey: { ownerId: owner(u) } } },
      include: { snapshot: { select: { archive: true } } },
    });
    if (!f) throw new NotFoundException();
    const preview = original !== '1' && f.preview;
    const object = await this.storage.getObject(
      preview || f.snapshot.archive,
      preview ? {} : { range: `bytes=${f.offset}-${f.offset + f.size - 1}` },
    );
    if (!(object.Body instanceof Readable)) throw new NotFoundException();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(object.Body, {
      type: preview ? 'image/jpeg' : 'application/octet-stream',
      length: object.ContentLength,
      disposition: preview
        ? 'inline'
        : "attachment; filename*=UTF-8''" + encodeURIComponent(f.path.split('/').pop()!),
    });
  }
  @Get('projects')
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  async projects(@CurrentPrincipal() u: AuthPrincipal, @Query() query: unknown) {
    const { search, page } = read(pageQuery, query);
    const contains = { contains: search ?? '', mode: 'insensitive' as const };
    return this.db.weddingProject.findMany({
      where: {
        ownerId: owner(u),
        OR: [{ name: contains }, { surveys: { some: { name: contains } } }],
      },
      select: projectSelect,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take,
      skip: (page - 1) * take,
    });
  }
  @Post('projects')
  @bodyContract(selection)
  create(@CurrentPrincipal() u: AuthPrincipal, @Body() body: unknown) {
    return this.assign(u, body);
  }
  @Put('projects/:id/questionnaires')
  @bodyContract(selection)
  pair(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string, @Body() body: unknown) {
    return this.assign(u, body, id);
  }
  private async assign(u: AuthPrincipal, body: unknown, id?: string) {
    const { ids, name, basis } = read(selection, body);
    const ownerId = owner(u);
    return this.db.$transaction(async (tx) => {
      if (id) {
        await tx.$queryRaw`SELECT id FROM "WeddingProject" WHERE id=${id} AND "ownerId"=${ownerId} FOR UPDATE`;
        if ((await projectData(tx, ownerId, id)).basis !== basis) conflict();
        if (await tx.weddingRun.count({ where: { projectId: id, state: { in: active } } }))
          throw new ConflictException('请等待当前任务完成。');
      }
      const prior = id ? (await projectData(tx, ownerId, id)).surveys : [];
      const first = prior.find((s) => ids.includes(s.id));
      const project = id
        ? await tx.weddingProject.update({
            where: { id, ownerId },
            data: {
              name,
              ...(prior.length !== ids.length || prior.some((s) => !ids.includes(s.id))
                ? { consents: [], consentEpoch: { increment: 1 } }
                : {}),
            },
          })
        : await tx.weddingProject.create({ data: { ownerId, name } });
      if (id)
        await tx.weddingQuestionnaire.updateMany({
          where: { ownerId, projectId: id },
          data: { projectId: null },
        });
      const { count } = await tx.weddingQuestionnaire.updateMany({
        where: { ownerId, id: { in: ids }, projectId: null },
        data: { projectId: project.id },
      });
      if (count !== ids.length) throw new NotFoundException('问卷不可用或已经关联其他项目。');
      for (const [index, key] of ids.entries()) {
        const seat = first ? (key === first.id ? first.seat : 1 - first.seat) : index;
        await tx.weddingQuestionnaire.update({ where: { id: key, ownerId }, data: { seat } });
      }
      return projectData(tx, ownerId, project.id);
    });
  }
  @Get('projects/:id/preparation')
  preparation(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    return this.outline(u, id);
  }

  @Get('projects/:id/outline')
  async outline(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    const ownerId = owner(u);
    const project = await projectData(this.db, ownerId, id);
    const [outline, run] = await Promise.all([
      this.db.weddingOutline.findUnique({
        where: { projectId_version: { projectId: id, version: project.version } },
      }),
      this.db.weddingRun.findFirst({
        where: { ownerId, projectId: id },
        orderBy: { createdAt: 'desc' },
        select: summary,
      }),
    ]);
    const stale = !!outline && outline.basis !== project.basis;
    return { project, outline, run, stale };
  }
  @Get('projects/:id/versions')
  async versions(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    await projectData(this.db, owner(u), id);
    return this.db.weddingOutline.findMany({
      where: { projectId: id },
      select: { version: true, createdAt: true, provider: true },
      orderBy: { version: 'desc' },
    });
  }
  @bodyContract(restoreBody)
  @Post('projects/:id/restore')
  restore(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string, @Body() body: unknown) {
    const { version, target } = read(restoreBody, body);
    return this.db.$transaction(async (tx) => {
      const ownerId = owner(u);
      await projectData(tx, ownerId, id);
      const snapshot = await tx.weddingOutline.findUnique({
        where: { projectId_version: { projectId: id, version: target } },
      });
      if (!snapshot) throw new NotFoundException();
      if (snapshot.basis !== (await projectData(tx, ownerId, id)).basis) conflict();
      return saveVersion(
        tx,
        { ...snapshot, actorId: u.sub, ownerId, baseVersion: version },
        snapshot as unknown as Draft,
      );
    });
  }
  @Get('projects/:id/inputs')
  async inputs(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    const { project, images, evidence, excluded, options } = await material(
      this.db,
      owner(u),
      id,
      true,
    );
    return {
      project,
      images: images.length,
      facts: evidence.length,
      excluded,
      options,
      internal: [...images, ...evidence].filter((e) => !e.uses?.common).length,
    };
  }
  @Put('projects/:id/consents')
  @bodyContract(consentsBody)
  async authorize(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { basis, entries } = read(consentsBody, body);
    const ownerId = owner(u);
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "WeddingProject" WHERE id=${id} AND "ownerId"=${ownerId} FOR UPDATE`;
      const { project, options } = await material(tx, ownerId, id, true);
      if (basis !== project.basis) conflict();
      const values = options.map((o) => {
        const value = entries.find(
          (e) =>
            e.surveyId === o.consent.surveyId &&
            e.revision === o.consent.revision &&
            e.group === o.consent.group,
        );
        if (!value) throw new BadRequestException('请核对授权范围');
        // Older clients can only narrow the effective scope.
        return restrict(
          { ...value, ai: value.ai && o.consent.ai, common: value.common && o.consent.common },
          o,
        );
      });
      if (values.length !== entries.length) conflict();
      if (
        values.some(
          (v, i) => JSON.stringify(v) !== JSON.stringify(consent.parse(options[i]!.consent)),
        )
      ) {
        await tx.weddingProject.update({
          where: { id, ownerId },
          data: { consentEpoch: { increment: 1 }, consents: json(values) },
        });
        await tx.weddingRun.updateMany({
          where: { projectId: id, ownerId, state: { in: active } },
          data: {
            state: 'FAILED',
            lease: null,
            lockKey: null,
            checkpoint: {},
            error: '授权变更，请重新生成。',
          },
        });
      }
    });
    return this.inputs(u, id);
  }
  @Get('projects/:id/annotations')
  async notes(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    await projectData(this.db, owner(u), id);
    const items = await this.db.weddingAnnotation.findMany({
      where: { projectId: id },
      orderBy: { createdAt: 'asc' },
    });
    return items.map((n) => ({ ...n, mine: n.authorId === u.sub }));
  }
  @Post('projects/:id/annotations')
  @bodyContract(noteBody)
  async addNote(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const data = read(noteBody, body);
    if (data.projectId !== id) throw new NotFoundException();
    const { tree, preparation } = await current(this.db, owner(u), id, data.version);
    if (
      !tree.some((n) => n.id === data.anchor) &&
      !preparation?.findings.some((f) => tree[0]!.id + '-' + f.id === data.anchor)
    )
      throw new NotFoundException();
    if (
      data.parentId &&
      !(await this.db.weddingAnnotation.findFirst({
        where: { id: data.parentId, projectId: id, anchor: data.anchor, parentId: null },
      }))
    )
      throw new NotFoundException();
    return this.db.weddingAnnotation.create({
      data: { ...data, authorId: u.sub, author: u.username },
    });
  }
  @Patch('annotations/:id')
  @bodyContract(noteEdit)
  async updateNote(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { revision, body: text, resolved } = read(noteEdit, body);
    const old = await this.db.weddingAnnotation.findFirst({
      where: { id, project: { ownerId: owner(u) } },
    });
    if (!old || (text !== undefined && old.authorId !== u.sub)) throw new NotFoundException();
    const changed = await this.db.weddingAnnotation.updateMany({
      where: { id, revision },
      data: { body: text, resolved, revision: { increment: 1 } },
    });
    if (!changed.count) conflict();
    return changed;
  }
  @Post('sync')
  @bodyContract(syncBody)
  @HttpCode(202)
  async sync(@CurrentPrincipal() u: AuthPrincipal, @Body() body: unknown) {
    const { key } = read(syncBody, body ?? {});
    return this.queue(u, { kind: 'SYNC', message: key });
  }
  @Post('projects/:id/generate')
  @bodyContract(generateBody)
  @HttpCode(202)
  async generate(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const args = read(generateBody, body);
    const { project, images, evidence } = await material(this.db, owner(u), id, true);
    if (!images.length && !evidence.length) throw new BadRequestException('没有获准发送的资料。');
    if (images.length && !args.provider.vision)
      throw new BadRequestException('请选择支持图片的模型。');
    if (args.confirmedBasis !== project.basis || args.version !== project.version) conflict();
    return this.queue(u, {
      kind: 'GENERATE',
      workflow: args.workflow,
      projectId: id,
      baseVersion: project.version,
      basis: project.basis,
      provider: args.provider,
    });
  }
  @Post('findings/:id/revise')
  @bodyContract(discussBody)
  async revise(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { projectId, version, message } = read(discussBody, body);
    const { project, outline, preparation } = await current(this.db, owner(u), projectId, version);
    if (!preparation?.findings.some((x) => x.id === id)) throw new NotFoundException();
    if (project.basis !== outline.basis) conflict();
    return this.queue(u, {
      kind: 'REVISE',
      workflow: 'interview-v2',
      projectId,
      nodeId: id,
      message,
      baseVersion: version,
      basis: project.basis,
      provider: read(providerSchema, outline.provider),
    });
  }
  @Post('nodes/:id/discuss')
  @bodyContract(discussBody)
  @HttpCode(202)
  async discuss(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { projectId, version, message } = read(discussBody, body);
    const { project, outline, tree } = await current(this.db, owner(u), projectId, version);
    if (!tree.some((n) => n.id === id)) throw new NotFoundException();
    if (outline.basis !== project.basis) conflict();
    return this.queue(u, {
      kind: 'DISCUSS',
      workflow: outline.preparation ? 'interview-v2' : 'interview-v1',
      projectId,
      nodeId: id,
      baseVersion: version,
      basis: project.basis,
      message,
      provider: read(providerSchema, outline.provider),
    });
  }
  private async queue(
    u: AuthPrincipal,
    data: {
      kind: string;
      workflow?: string;
      projectId?: string;
      nodeId?: string;
      baseVersion?: number;
      basis?: string;
      message?: string;
      provider?: Provider;
    },
  ) {
    const ownerId = owner(u),
      lockKey = ownerId + ':' + (data.projectId ?? 'sync');
    if (
      data.provider &&
      !(await this.settings(u)).providers.some((p) => sameProvider(data.provider, p))
    )
      throw new ConflictException('模型配置已更新，请重新确认。');
    const run = await this.db.weddingRun.upsert({
      where: { lockKey },
      create: {
        ...data,
        ownerId,
        lockKey,
        actorId: u.sub,
        authVersion: u.authVersion,
        provider: json(data.provider ?? {}),
      },
      update: { lockKey },
      select: { ...summary, message: true },
    });
    if (
      run.kind !== data.kind ||
      run.nodeId !== (data.nodeId ?? null) ||
      run.message !== (data.message ?? null) ||
      (data.provider && !sameProvider(run.provider, data.provider))
    )
      throw new ConflictException('当前有任务执行中，请稍后再试。');
    return run;
  }
  @Get('runs/:id')
  async status(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    const run = await this.db.weddingRun.findFirst({
      where: { id, ownerId: owner(u) },
      select: { ...summary, checkpoint: true, result: true, basis: true },
    });
    if (!run) throw new NotFoundException();
    if (run.projectId && run.basis !== (await projectData(this.db, owner(u), run.projectId)).basis)
      return { ...run, result: {}, checkpoint: {} };
    if (run.workflow === 'interview-v2') return { ...run, checkpoint: {} };
    return run;
  }
  @Post('runs/:id/retry')
  @HttpCode(202)
  async retry(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    const ownerId = owner(u);
    const run = await this.db.weddingRun.findFirst({ where: { id, ownerId, state: 'FAILED' } });
    if (!run) throw new NotFoundException();
    if (run.projectId) {
      const p = await projectData(this.db, ownerId, run.projectId);
      if (p.version !== run.baseVersion || p.basis !== run.basis) conflict();
    }
    try {
      return await this.db.weddingRun.update({
        where: { id, state: 'FAILED' },
        data: {
          lockKey: ownerId + ':' + (run.projectId ?? 'sync'),
          actorId: u.sub,
          authVersion: u.authVersion,
          state: 'QUEUED',
          stage: '等待重试',
          lease: null,
          expiresAt: null,
          error: null,
          finishedAt: null,
        },
        select: summary,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) conflict();
      throw e;
    }
  }
  @Get('nodes/:id/messages')
  async history(
    @CurrentPrincipal() u: AuthPrincipal,
    @Param('id') id: string,
    @Query('projectId') projectId: string,
  ) {
    const { tree, project } = await current(this.db, owner(u), read(z.uuid(), projectId));
    if (!tree.some((n) => n.id === id)) throw new NotFoundException();
    return this.db.weddingRun.findMany({
      where: {
        ownerId: owner(u),
        projectId,
        basis: project.basis,
        nodeId: id,
        kind: 'DISCUSS',
        state: 'DONE',
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, message: true, result: true, baseVersion: true, appliedVersion: true },
    });
  }
  @bodyContract(editBody)
  @Patch('nodes/:id')
  edit(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string, @Body() body: unknown) {
    const { projectId, version, ...change } = read(editBody, body);
    const ownerId = owner(u);
    return this.db.$transaction(async (tx) => {
      const { outline, tree, evidence, preparation, project } = await current(
        tx,
        ownerId,
        projectId,
        version,
      );
      const node = tree.find((n) => n.id === id);
      if (!node) throw new NotFoundException();
      if (project.basis !== outline.basis) conflict();
      if (change.order !== undefined) {
        const list = tree
          .filter((n) => n.parentId === node.parentId && n.id !== id)
          .sort((a, b) => a.order - b.order);
        list.splice(change.order, 0, node);
        list.forEach((n, i) => (n.order = i));
        change.order = node.order;
      }
      Object.assign(node, change, { origin: 'human' });
      return saveVersion(
        tx,
        { ...outline, ownerId, baseVersion: version, actorId: u.sub },
        { tree, evidence, preparation },
      );
    });
  }
  @Post('suggestions/:id/apply')
  apply(@CurrentPrincipal() u: AuthPrincipal, @Param('id') id: string) {
    const ownerId = owner(u);
    return this.db.$transaction(async (tx) => {
      const run = await tx.weddingRun.findFirst({
        where: {
          id,
          ownerId,
          kind: { in: ['DISCUSS', 'REVISE'] },
          state: 'DONE',
          appliedVersion: null,
        },
      });
      if (!run) throw new NotFoundException();
      const { projectId, version } = expected(run);
      const { project, tree, evidence, preparation } = await current(
        tx,
        ownerId,
        projectId,
        version,
      );
      if (project.basis !== run.basis) conflict();
      let changed = tree;
      if (run.kind === 'REVISE' && preparation) {
        const f = preparation.findings.find((x) => x.id === run.nodeId)!;
        f.text = run.message!;
        f.human = true;
        f.inference = '';
        f.gap = '';
        const result = run.result as unknown as {
          changes: { id: string; content: string }[];
          paragraphs: { index: number; text: string }[];
        };
        for (const x of result.changes) tree.find((n) => n.id === x.id)!.content = x.content;
        for (const x of result.paragraphs) preparation.report[x.index]!.text = x.text;
      } else changed = applyProposal(tree, run.nodeId!, run.result, evidence);
      if (preparation) {
        preparation.links = preparation.links.filter((l) => changed.some((n) => n.id === l.id));
        if (
          changed.some((n) =>
            n.evidenceIds.some((e) => !evidence.find((x) => x.id === e)?.uses?.common),
          )
        )
          conflict();
      }
      const saved = await saveVersion(
        tx,
        { ...run, actorId: u.sub },
        { tree: changed, evidence, preparation },
      );
      await tx.weddingRun.update({ where: { id }, data: { appliedVersion: saved.version } });
      return saved;
    });
  }
}
@Module({
  imports: [AuthModule, StorageModule],
  controllers: [WeddingController],
  providers: [WeddingGuard],
})
export class WeddingModule {}
