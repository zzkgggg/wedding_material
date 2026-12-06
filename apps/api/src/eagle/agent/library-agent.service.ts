import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DATABASE_STATEMENTS, databaseBatches } from '../eagle-database-batches';
import { normalizeName, visibleAssetWhere } from '../library-values';
import { PrismaService } from '../../prisma/prisma.service';
import { appendLibraryAgentEvents, type LibraryAgentAction } from './library-agent-history';
import { LibraryAgentRequestKindRegistry } from './library-agent-request-kind';
import type {
  LibraryAgentQueryDto,
  ReviewLibraryAgentRequestDto,
  SubmitLibraryAgentRequestDto,
  UpdateLibraryAgentInstructionsDto,
} from './library-agent.dto';

/** The framework belongs to the material library; nothing here reads or writes another mode. */
const MODE = 'MATERIAL' as const;
const DEFAULT_PAGE_SIZE = 50;
type Snapshot = { id: string; mediaRevision: number; rowVersion: number };
type Item = Prisma.LibraryAgentRequestItemGetPayload<Record<string, never>>;
export type LibraryAgentReviewAction = 'ACCEPT' | 'REJECT';
export interface LibraryAgentReviewResult {
  id: string;
  status: string;
}
export interface LibraryAgentBatchReviewResult {
  results: Array<{ id: string; status: string; error?: string }>;
  succeeded: number;
  failed: number;
}
/** Call inside the original publication transaction, including journal publication. */
type BeforePublish = (tx: Prisma.TransactionClient) => Promise<void>;

const detailSelect = {
  id: true,
  originalName: true,
  displayName: true,
  mimeType: true,
  width: true,
  height: true,
  mediaRevision: true,
  rowVersion: true,
  deletedAt: true,
  renditions: {
    where: { status: 'READY' as const, kind: 'THUMBNAIL' as const },
    orderBy: { revision: 'desc' as const },
    select: { id: true, revision: true },
    take: 1,
  },
} satisfies Prisma.EagleAssetSelect;
type DetailAsset = Prisma.EagleAssetGetPayload<{ select: typeof detailSelect }>;

const errorText = (error: unknown) => (error instanceof Error ? error.message : '操作失败');
const optionalText = (value: string | undefined) => {
  const text = value?.normalize('NFKC').trim();
  return text ? text : null;
};

@Injectable()
export class LibraryAgentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kinds: LibraryAgentRequestKindRegistry,
  ) {}

  kindsForDisplay() {
    return this.kinds.list().map(({ kind, label }) => ({ kind, label }));
  }

  instructions(ownerId: string) {
    return readInstructions(this.prisma, ownerId);
  }

  saveInstructions(ownerId: string, input: UpdateLibraryAgentInstructionsDto) {
    return saveInstructions(this.prisma, ownerId, input);
  }

  /** What an agent may browse: live assets of the calling principal's own library, by ID order. */
  async assets(ownerId: string, input: LibraryAgentQueryDto, includePrivate: boolean) {
    const limit = input.limit ?? DEFAULT_PAGE_SIZE;
    const rows = await this.prisma.eagleAsset.findMany({
      where: {
        ...visibleAssetWhere(ownerId, MODE, includePrivate, 'live'),
        ...(input.after ? { id: { gt: input.after } } : {}),
      },
      select: { ...detailSelect, lifecycleStatus: true, createdAt: true, rating: true },
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return {
      items: rows.slice(0, limit).map((asset) => ({
        ...serializeAsset(asset),
        lifecycleStatus: asset.lifecycleStatus,
        mediaRevision: asset.mediaRevision,
        rowVersion: asset.rowVersion,
        rating: asset.rating,
        createdAt: asset.createdAt,
      })),
      next: rows.length > limit ? rows[limit - 1]!.id : null,
    };
  }

  /** Resolve the current thumbnail of one visible asset, or 404 without saying why. */
  async preview(ownerId: string, assetId: string, includePrivate: boolean) {
    const asset = await this.prisma.eagleAsset.findFirst({
      where: { ...visibleAssetWhere(ownerId, MODE, includePrivate, 'live'), id: assetId },
      select: detailSelect,
    });
    const rendition = asset?.renditions.find((r) => r.revision === asset.mediaRevision);
    if (!rendition) throw new NotFoundException('素材预览不存在。');
    return rendition.id;
  }

  /**
   * One transaction: freeze every targeted asset, then write the request, its items and one
   * history row per item. Statements stay constant for any batch the request body allows.
   */
  async submitRequest(
    ownerId: string,
    input: SubmitLibraryAgentRequestDto,
    includePrivate: boolean,
  ) {
    const kind = this.kinds.find(input.kind);
    if (!kind) throw new BadRequestException('未知的申请类型。');
    const title = normalizeName(input.title, 200, '申请标题');
    input.items.forEach((item, index) => {
      try {
        kind.validate(item.value);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        throw new BadRequestException(`第 ${index + 1} 条：${error.message}`);
      }
    });
    const assetIds = input.items.map((item) => item.assetId);
    if (new Set(assetIds).size !== assetIds.length)
      throw new BadRequestException('申请包含重复素材。');
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const frozen = await freezeAssets(tx, ownerId, assetIds, includePrivate);
          // One submitting writer per owner; the open-item index remains the authority.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`library-agent-request:${ownerId}`}))::text`;
          const numbered = await tx.$queryRaw<{ number: number }[]>`
            SELECT (COALESCE(MAX("number"), 0) + 1)::int AS number
            FROM "LibraryAgentRequest" WHERE "ownerId"=${ownerId} AND "libraryMode"=${MODE}::"LibraryMode"`;
          const number = numbered[0]?.number;
          if (!number) throw new Error('Could not allocate a request number');
          const requestId = randomUUID();
          const request = await tx.libraryAgentRequest.create({
            data: {
              id: requestId,
              number,
              ownerId,
              kind: kind.kind,
              title,
              rationale: optionalText(input.rationale),
            },
          });
          const items = input.items.map((item, index) => {
            const snapshot = frozen.get(item.assetId)!;
            return {
              id: randomUUID(),
              number: index + 1,
              ownerId,
              requestId,
              assetId: item.assetId,
              assetRevision: snapshot.mediaRevision,
              assetRowVersion: snapshot.rowVersion,
              value: item.value as Prisma.InputJsonValue,
              rationale: optionalText(item.rationale),
            };
          });
          await tx.libraryAgentRequestItem.createMany({ data: items });
          await appendLibraryAgentEvents(
            tx,
            items.map((item) => ({
              ownerId,
              requestId,
              itemId: item.id,
              assetId: item.assetId,
              actor: 'AGENT' as const,
              action: 'SUBMITTED' as const,
              details: {
                kind: kind.kind,
                value: item.value,
                rationale: item.rationale,
                before: { mediaRevision: item.assetRevision, rowVersion: item.assetRowVersion },
              },
            })),
          );
          return { id: request.id, number: request.number, count: items.length };
        },
        { timeout: 30000 },
      );
    } catch (error) {
      // The partial unique index is the authority: an asset revision has at most one open item.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('素材已有待处理的申请，请先处理原申请。');
      throw error;
    }
  }

  async requests(ownerId: string, input: LibraryAgentQueryDto, includePrivate: boolean) {
    const limit = input.limit ?? DEFAULT_PAGE_SIZE;
    const cursor = input.after
      ? await this.prisma.libraryAgentRequest.findFirst({
          where: { id: input.after, ownerId, libraryMode: MODE },
          select: { number: true },
        })
      : null;
    if (input.after && !cursor) throw new NotFoundException('申请不存在。');
    const rows = await this.prisma.libraryAgentRequest.findMany({
      where: {
        ownerId,
        libraryMode: MODE,
        ...(cursor ? { number: { lt: cursor.number } } : {}),
      },
      orderBy: { number: 'desc' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const items = page.length
      ? await this.prisma.libraryAgentRequestItem.findMany({
          where: { ownerId, libraryMode: MODE, requestId: { in: page.map((row) => row.id) } },
          orderBy: { number: 'asc' },
        })
      : [];
    // A request is shown only when every asset it touches is visible to this caller.
    const visible = await this.visibleAssetIds(
      ownerId,
      items.map((item) => item.assetId),
      includePrivate,
    );
    const byRequest = new Map<string, Item[]>();
    for (const item of items) {
      if (!visible.has(item.assetId)) {
        byRequest.set(item.requestId, []);
        continue;
      }
      const group = byRequest.get(item.requestId) ?? [];
      group.push(item);
      byRequest.set(item.requestId, group);
    }
    return {
      items: page.flatMap((row) => {
        const group = byRequest.get(row.id);
        if (!group?.length) return [];
        return [{ ...row, assetCount: group.length, ...statusCounts(group), ...covers(group) }];
      }),
      next: rows.length > limit ? rows[limit - 1]!.id : null,
    };
  }

  async detail(ownerId: string, id: string, includePrivate: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const { request, items } = await visibleRequest(tx, ownerId, id, includePrivate);
      const assets = await detailAssets(
        tx,
        ownerId,
        items.map((item) => item.assetId),
        includePrivate,
      );
      return {
        ...request,
        items: items.map((item) => ({
          ...item,
          asset: assets.get(item.assetId) ?? null,
        })),
      };
    });
  }

  async detailByNumber(ownerId: string, number: number, includePrivate: boolean) {
    if (!Number.isSafeInteger(number) || number < 1)
      throw new BadRequestException('申请编号无效。');
    const request = await this.prisma.libraryAgentRequest.findFirst({
      where: { ownerId, libraryMode: MODE, number },
    });
    // The same 404 as a foreign request: a number alone reveals nothing.
    if (!request) throw new NotFoundException('申请不存在。');
    return this.detail(ownerId, request.id, includePrivate);
  }

  async history(
    ownerId: string,
    requestId: string,
    input: LibraryAgentQueryDto,
    includePrivate: boolean,
  ) {
    const limit = input.limit ?? DEFAULT_PAGE_SIZE;
    return this.prisma.$transaction(async (tx) => {
      await visibleRequest(tx, ownerId, requestId, includePrivate);
      const cursor = input.after
        ? await tx.libraryAgentEvent.findFirst({
            where: { id: input.after, ownerId, libraryMode: MODE, requestId },
          })
        : null;
      if (input.after && !cursor) throw new NotFoundException('操作记录不存在。');
      const rows = await tx.libraryAgentEvent.findMany({
        where: {
          ownerId,
          libraryMode: MODE,
          requestId,
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      return {
        items: rows.slice(0, limit),
        next: rows.length > limit ? rows[limit - 1]!.id : null,
      };
    });
  }

  /** Close a request; its open items are rejected so their assets accept new requests. */
  async cancel(ownerId: string, requestId: string, includePrivate: boolean) {
    return this.prisma.$transaction(async (tx) => {
      await lockRequest(tx, ownerId, requestId);
      const { request, items } = await visibleRequest(tx, ownerId, requestId, includePrivate);
      if (request.status === 'CANCELLED') return { id: request.id, status: request.status };
      const open = items.filter((item) => item.status === 'PENDING' || item.status === 'FAILED');
      const reviewedAt = new Date();
      if (open.length)
        await tx.libraryAgentRequestItem.updateMany({
          where: { ownerId, requestId, status: { in: ['PENDING', 'FAILED'] } },
          data: { status: 'REJECTED', reviewedAt },
        });
      await tx.libraryAgentRequest.update({
        where: { id: requestId },
        data: { status: 'CANCELLED' },
      });
      await appendLibraryAgentEvents(tx, [
        ...open.map((item) => ({
          ownerId,
          requestId,
          itemId: item.id,
          assetId: item.assetId,
          actor: 'HUMAN' as const,
          action: 'REJECTED' as const,
          details: { reason: 'CANCELLED' },
        })),
        {
          ownerId,
          requestId,
          actor: 'HUMAN' as const,
          action: 'CANCELLED' as const,
          details: { rejected: open.length },
        },
      ]);
      return { id: request.id, status: 'CANCELLED' as const };
    });
  }

  async review(
    ownerId: string,
    requestId: string,
    itemId: string,
    action: LibraryAgentReviewAction,
    includePrivate: boolean,
    beforePublish?: BeforePublish,
  ): Promise<LibraryAgentReviewResult> {
    if (action === 'REJECT') {
      try {
        return await this.prisma.$transaction((tx) =>
          rejectItem(tx, ownerId, requestId, itemId, includePrivate, beforePublish),
        );
      } catch (error) {
        await recordEvent(
          this.prisma,
          ownerId,
          requestId,
          itemId,
          'REVIEW_FAILED',
          { action, error: errorText(error) },
          beforePublish,
        );
        throw error;
      }
    }
    try {
      return await this.prisma.$transaction(
        (tx) =>
          acceptItem(tx, this.kinds, ownerId, requestId, itemId, includePrivate, beforePublish),
        { timeout: 30000 },
      );
    } catch (error) {
      await this.markFailed(ownerId, requestId, itemId, error, beforePublish);
      throw error;
    }
  }

  /** Each item commits separately. A failure never reports the rest as unsuccessful. */
  async reviewBatch(
    ownerId: string,
    requestId: string,
    input: ReviewLibraryAgentRequestDto,
    includePrivate: boolean,
    beforePublish?: BeforePublish,
  ): Promise<LibraryAgentBatchReviewResult> {
    const itemIds = [...new Set(input.itemIds)];
    if (!itemIds.length) throw new BadRequestException('请选择需要审核的条目。');
    // Reject a foreign selection before applying even the first item.
    await this.prisma.$transaction(async (tx) => {
      await beforePublish?.(tx);
      const { items } = await visibleRequest(tx, ownerId, requestId, includePrivate);
      const known = new Set(items.map((item) => item.id));
      if (itemIds.some((id) => !known.has(id))) throw new NotFoundException('申请条目不存在。');
    });
    const results: LibraryAgentBatchReviewResult['results'] = [];
    for (const id of itemIds) {
      try {
        results.push(
          await this.review(ownerId, requestId, id, input.action, includePrivate, beforePublish),
        );
      } catch (error) {
        results.push({ id, status: 'ERROR', error: errorText(error) });
      }
    }
    const failed = results.filter((item) => item.status === 'ERROR').length;
    return { results, succeeded: results.length - failed, failed };
  }

  async undo(
    ownerId: string,
    requestId: string,
    itemId: string,
    includePrivate: boolean,
    beforePublish?: BeforePublish,
  ): Promise<LibraryAgentReviewResult> {
    try {
      return await this.prisma.$transaction(
        (tx) => undoItem(tx, this.kinds, ownerId, requestId, itemId, includePrivate, beforePublish),
        { timeout: 30000 },
      );
    } catch (error) {
      await recordEvent(
        this.prisma,
        ownerId,
        requestId,
        itemId,
        'UNDO_FAILED',
        { error: errorText(error) },
        beforePublish,
      );
      throw error;
    }
  }

  /** Admission checks visibility without taking the request or publication locks. */
  async admitCommand(ownerId: string, includePrivate: boolean, payload: Prisma.InputJsonObject) {
    const requestId = payload.requestId;
    if (typeof requestId !== 'string') throw new NotFoundException('申请不存在。');
    const request = await this.prisma.libraryAgentRequest.findFirst({
      where: { id: requestId, ownerId, libraryMode: MODE },
      select: { id: true },
    });
    if (!request) throw new NotFoundException('申请不存在。');
    const items = await this.prisma.libraryAgentRequestItem.findMany({
      where: { ownerId, libraryMode: MODE, requestId },
      select: { id: true, assetId: true },
    });
    const selected = payload.itemIds ?? (payload.itemId ? [payload.itemId] : []);
    if (!Array.isArray(selected) || selected.some((id) => !items.some((item) => item.id === id)))
      throw new NotFoundException('申请条目不存在。');
    const visible = await this.visibleAssetIds(
      ownerId,
      items.map((item) => item.assetId),
      includePrivate,
    );
    if (visible.size !== new Set(items.map((item) => item.assetId)).size)
      throw new NotFoundException('申请不存在。');
  }

  /** Mark the item failed after its transaction rolled back, so the person can see and resolve it. */
  private async markFailed(
    ownerId: string,
    requestId: string,
    itemId: string,
    error: unknown,
    beforePublish?: BeforePublish,
  ) {
    if (error instanceof NotFoundException) return;
    try {
      await this.prisma.$transaction(async (tx) => {
        await beforePublish?.(tx);
        await lockRequest(tx, ownerId, requestId);
        const item = await tx.libraryAgentRequestItem.findFirst({
          where: { id: itemId, ownerId, libraryMode: MODE, requestId },
          select: { id: true, assetId: true, status: true, request: { select: { kind: true } } },
        });
        if (!item || (item.status !== 'PENDING' && item.status !== 'FAILED')) return;
        const changed = await tx.libraryAgentRequestItem.update({
          where: { id: item.id },
          data: { status: 'FAILED', operation: { error: errorText(error) } },
        });
        await appendLibraryAgentEvents(tx, [
          {
            ownerId,
            requestId,
            itemId: item.id,
            assetId: item.assetId,
            actor: 'SYSTEM',
            action: 'EXECUTION_FAILED',
            details: { kind: item.request.kind, error: errorText(error) },
          },
        ]);
        return changed;
      });
    } catch {
      // The original failure is what the caller needs; a lost lease only skips the bookkeeping.
    }
  }

  private async visibleAssetIds(ownerId: string, assetIds: string[], includePrivate: boolean) {
    const visible = new Set<string>();
    for (const { rows } of databaseBatches(
      [...new Set(assetIds)],
      DATABASE_STATEMENTS.operationAssetLookup,
    )) {
      const found = await this.prisma.eagleAsset.findMany({
        where: {
          ...visibleAssetWhere(ownerId, MODE, includePrivate, 'frozen-task'),
          id: { in: rows },
        },
        select: { id: true },
      });
      for (const asset of found) visible.add(asset.id);
    }
    return visible;
  }
}

function statusCounts(items: Item[]) {
  return {
    pendingCount: items.filter((item) => item.status === 'PENDING').length,
    acceptedCount: items.filter((item) => item.status === 'ACCEPTED').length,
    retryCount: items.filter((item) => item.status === 'FAILED').length,
    rejectedCount: items.filter((item) => item.status === 'REJECTED' || item.status === 'UNDONE')
      .length,
  };
}

function covers(items: Item[]) {
  return { coverIds: items.slice(0, 4).map((item) => item.assetId) };
}

function serializeAsset(asset: DetailAsset) {
  return {
    id: asset.id,
    name: asset.displayName || asset.originalName,
    originalName: asset.originalName,
    mimeType: asset.mimeType,
    width: asset.width,
    height: asset.height,
    deletedAt: asset.deletedAt,
    previewId:
      asset.renditions.find((rendition) => rendition.revision === asset.mediaRevision)?.id ?? null,
  };
}

async function freezeAssets(
  tx: Prisma.TransactionClient,
  ownerId: string,
  assetIds: string[],
  includePrivate: boolean,
) {
  const frozen = new Map<string, Snapshot>();
  for (const { rows } of databaseBatches(assetIds, DATABASE_STATEMENTS.operationAssetLookup)) {
    const found = await tx.eagleAsset.findMany({
      where: { ...visibleAssetWhere(ownerId, MODE, includePrivate, 'live'), id: { in: rows } },
      select: { id: true, mediaRevision: true, rowVersion: true },
    });
    for (const asset of found) frozen.set(asset.id, asset);
  }
  if (frozen.size !== assetIds.length) throw new NotFoundException('一个或多个素材不存在。');
  return frozen;
}

async function detailAssets(
  tx: Prisma.TransactionClient,
  ownerId: string,
  assetIds: string[],
  includePrivate: boolean,
) {
  const assets = new Map<string, DetailAsset>();
  for (const { rows } of databaseBatches(
    [...new Set(assetIds)],
    DATABASE_STATEMENTS.operationAssetLookup,
  )) {
    const found = await tx.eagleAsset.findMany({
      where: {
        ...visibleAssetWhere(ownerId, MODE, includePrivate, 'frozen-task'),
        id: { in: rows },
      },
      select: detailSelect,
    });
    for (const asset of found) assets.set(asset.id, asset);
  }
  return new Map([...assets].map(([id, asset]) => [id, serializeAsset(asset)]));
}

async function lockRequest(tx: Prisma.TransactionClient, ownerId: string, requestId: string) {
  await tx.$queryRaw`SELECT id FROM "LibraryAgentRequest" WHERE id=${requestId} AND "ownerId"=${ownerId} AND "libraryMode"=${MODE}::"LibraryMode" FOR UPDATE`;
}

/** Load a request with its items; anything invisible to this caller is the same 404. */
async function visibleRequest(
  tx: Prisma.TransactionClient,
  ownerId: string,
  requestId: string,
  includePrivate: boolean,
) {
  const request = await tx.libraryAgentRequest.findFirst({
    where: { id: requestId, ownerId, libraryMode: MODE },
  });
  const items = request
    ? await tx.libraryAgentRequestItem.findMany({
        where: { ownerId, libraryMode: MODE, requestId },
        orderBy: { number: 'asc' },
      })
    : [];
  const assetIds = [...new Set(items.map((item) => item.assetId))];
  let visible = 0;
  for (const { rows } of databaseBatches(assetIds, DATABASE_STATEMENTS.operationAssetLookup)) {
    visible += await tx.eagleAsset.count({
      where: {
        ...visibleAssetWhere(ownerId, MODE, includePrivate, 'frozen-task'),
        id: { in: rows },
      },
    });
  }
  if (!request || visible !== assetIds.length) throw new NotFoundException('申请不存在。');
  return { request, items };
}

/** Lock, then confirm the asset is still what the agent looked at when it proposed the change. */
async function lockTarget(
  tx: Prisma.TransactionClient,
  ownerId: string,
  item: Item,
  includePrivate: boolean,
) {
  await tx.$queryRaw`SELECT id FROM "EagleAsset" WHERE "ownerId"=${ownerId} AND "libraryMode"=${MODE}::"LibraryMode" AND id=${item.assetId} FOR UPDATE`;
  const asset = await tx.eagleAsset.findFirst({
    where: { ...visibleAssetWhere(ownerId, MODE, includePrivate, 'live'), id: item.assetId },
    select: { id: true, mediaRevision: true, rowVersion: true },
  });
  return asset;
}

async function acceptItem(
  tx: Prisma.TransactionClient,
  kinds: LibraryAgentRequestKindRegistry,
  ownerId: string,
  requestId: string,
  itemId: string,
  includePrivate: boolean,
  beforePublish?: BeforePublish,
): Promise<LibraryAgentReviewResult> {
  await beforePublish?.(tx);
  await lockRequest(tx, ownerId, requestId);
  const { request, items } = await visibleRequest(tx, ownerId, requestId, includePrivate);
  const item = items.find((candidate) => candidate.id === itemId);
  if (!item) throw new NotFoundException('申请条目不存在。');
  if (item.status === 'ACCEPTED') return item;
  if (request.status !== 'OPEN') throw new ConflictException('申请已取消。');
  if (item.status !== 'PENDING' && item.status !== 'FAILED')
    throw new ConflictException('此条目已审核。');
  const kind = kinds.find(request.kind);
  if (!kind) throw new ConflictException('此申请类型已下线，无法执行。');
  const asset = await lockTarget(tx, ownerId, item, includePrivate);
  if (
    !asset ||
    asset.mediaRevision !== item.assetRevision ||
    asset.rowVersion !== item.assetRowVersion
  )
    throw new ConflictException('素材已被删除或在上次查看后发生了变化，请重新提交申请。');
  const record = await kind.apply(tx, { ownerId, asset, value: item.value });
  const changed = await tx.eagleAsset.update({
    where: { id: asset.id },
    data: { rowVersion: { increment: 1 } },
    select: { rowVersion: true },
  });
  const updated = await tx.libraryAgentRequestItem.update({
    where: { id: item.id },
    data: {
      status: 'ACCEPTED',
      reviewedAt: new Date(),
      operation: { appliedRowVersion: changed.rowVersion, record: record ?? null },
    },
  });
  await appendLibraryAgentEvents(tx, [
    {
      ownerId,
      requestId,
      itemId: item.id,
      assetId: item.assetId,
      actor: 'HUMAN',
      action: 'EXECUTED',
      details: {
        kind: kind.kind,
        value: item.value,
        before: { mediaRevision: item.assetRevision, rowVersion: item.assetRowVersion },
        appliedRowVersion: changed.rowVersion,
      },
    },
  ]);
  return updated;
}

async function rejectItem(
  tx: Prisma.TransactionClient,
  ownerId: string,
  requestId: string,
  itemId: string,
  includePrivate: boolean,
  beforePublish?: BeforePublish,
): Promise<LibraryAgentReviewResult> {
  await beforePublish?.(tx);
  await lockRequest(tx, ownerId, requestId);
  const { request, items } = await visibleRequest(tx, ownerId, requestId, includePrivate);
  const item = items.find((candidate) => candidate.id === itemId);
  if (!item) throw new NotFoundException('申请条目不存在。');
  if (item.status === 'REJECTED') return item;
  if (request.status !== 'OPEN') throw new ConflictException('申请已取消。');
  if (item.status !== 'PENDING' && item.status !== 'FAILED')
    throw new ConflictException('此条目已审核。');
  const updated = await tx.libraryAgentRequestItem.update({
    where: { id: item.id },
    data: { status: 'REJECTED', reviewedAt: new Date() },
  });
  await appendLibraryAgentEvents(tx, [
    {
      ownerId,
      requestId,
      itemId: item.id,
      assetId: item.assetId,
      actor: 'HUMAN',
      action: 'REJECTED',
      details: { kind: request.kind, value: item.value },
    },
  ]);
  return updated;
}

async function undoItem(
  tx: Prisma.TransactionClient,
  kinds: LibraryAgentRequestKindRegistry,
  ownerId: string,
  requestId: string,
  itemId: string,
  includePrivate: boolean,
  beforePublish?: BeforePublish,
): Promise<LibraryAgentReviewResult> {
  await beforePublish?.(tx);
  await lockRequest(tx, ownerId, requestId);
  const { request, items } = await visibleRequest(tx, ownerId, requestId, includePrivate);
  const item = items.find((candidate) => candidate.id === itemId);
  if (!item) throw new NotFoundException('申请条目不存在。');
  if (item.status === 'UNDONE') return item;
  if (item.status !== 'ACCEPTED') throw new ConflictException('只有已应用的条目可以撤销。');
  const kind = kinds.find(request.kind);
  if (!kind?.undo) throw new ConflictException('此申请类型不支持撤销。');
  const { appliedRowVersion: applied, record } = (item.operation ?? {}) as {
    appliedRowVersion?: number;
    record?: unknown;
  };
  const asset = await lockTarget(tx, ownerId, item, includePrivate);
  if (
    !asset ||
    !applied ||
    asset.rowVersion !== applied ||
    asset.mediaRevision !== item.assetRevision
  )
    throw new ConflictException('素材已被删除或在此之后发生了变化，无法安全撤销。');
  await kind.undo(tx, { ownerId, asset, record });
  const changed = await tx.eagleAsset.update({
    where: { id: asset.id },
    data: { rowVersion: { increment: 1 } },
    select: { rowVersion: true },
  });
  const updated = await tx.libraryAgentRequestItem.update({
    where: { id: item.id },
    data: { status: 'UNDONE', reviewedAt: new Date() },
  });
  await appendLibraryAgentEvents(tx, [
    {
      ownerId,
      requestId,
      itemId: item.id,
      assetId: item.assetId,
      actor: 'HUMAN',
      action: 'UNDONE',
      details: {
        kind: kind.kind,
        value: item.value,
        originalOperation: item.operation,
        appliedRowVersion: changed.rowVersion,
      },
    },
  ]);
  return updated;
}

/** Record that a review or undo did not go through; the item itself is left as it was. */
async function recordEvent(
  db: PrismaService,
  ownerId: string,
  requestId: string,
  itemId: string,
  action: Extract<LibraryAgentAction, 'REVIEW_FAILED' | 'UNDO_FAILED'>,
  details: unknown,
  beforePublish?: BeforePublish,
) {
  try {
    await db.$transaction(async (tx) => {
      await beforePublish?.(tx);
      const item = await tx.libraryAgentRequestItem.findFirst({
        where: { id: itemId, ownerId, libraryMode: MODE, requestId },
        select: { id: true, assetId: true },
      });
      // Nothing is written for a request this caller cannot see.
      if (!item) return;
      await lockRequest(tx, ownerId, requestId);
      await appendLibraryAgentEvents(tx, [
        {
          ownerId,
          requestId,
          itemId: item.id,
          assetId: item.assetId,
          actor: 'HUMAN',
          action,
          details,
        },
      ]);
    });
  } catch {
    // The original error is what the caller needs; a lost lease only skips the bookkeeping.
  }
}

async function readInstructions(db: PrismaService, ownerId: string) {
  const row = await db.libraryAgentPreference.findUnique({
    where: { ownerId_libraryMode: { ownerId, libraryMode: MODE } },
    select: { instructions: true, revision: true, updatedAt: true },
  });
  return row ?? { instructions: '', revision: 0, updatedAt: null };
}

async function saveInstructions(
  db: PrismaService,
  ownerId: string,
  input: UpdateLibraryAgentInstructionsDto,
) {
  try {
    return await db.$transaction(async (tx) => {
      const where = { ownerId, libraryMode: MODE };
      if (input.revision === 0) {
        await tx.libraryAgentPreference.create({
          data: { ...where, instructions: input.instructions },
        });
      } else {
        const result = await tx.libraryAgentPreference.updateMany({
          where: { ...where, revision: input.revision },
          data: { instructions: input.instructions, revision: { increment: 1 } },
        });
        if (result.count !== 1)
          throw new ConflictException('整理要求已在其他页面修改，请重新加载后保存。');
      }
      return tx.libraryAgentPreference.findUniqueOrThrow({
        where: { ownerId_libraryMode: where },
        select: { instructions: true, revision: true, updatedAt: true },
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new ConflictException('整理要求已在其他页面修改，请重新加载后保存。');
    throw error;
  }
}
