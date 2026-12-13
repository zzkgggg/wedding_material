import type { EagleAssetListResponseDto, EagleAssetResponseDto } from './eagle-asset-response.dto';
import { Prisma } from '@prisma/client';
import { COLOR_PROCESSOR_VERSION } from './eagle-color-search';

/** Shared database projection and public DTO serialization; no application-service dependency. */
export const assetListInclude = Prisma.validator<Prisma.EagleAssetInclude>()({
  uploadedBy: {
    select: {
      id: true,
      username: true,
    },
  },
  renditions: {
    where: { status: 'READY' },
    orderBy: [{ revision: 'desc' }, { kind: 'asc' }, { width: 'asc' }],
    select: {
      id: true,
      kind: true,
      variant: true,
      revision: true,
      mimeType: true,
      byteSize: true,
      width: true,
      height: true,
    },
  },
  manualTagLinks: {
    orderBy: { tag: { normalizedName: 'asc' } },
    select: { tag: { select: { id: true, name: true, color: true } } },
  },
});

export const assetInclude = Prisma.validator<Prisma.EagleAssetInclude>()({
  ...assetListInclude,
  manualTagLinks: {
    select: { tag: { select: { id: true, name: true, color: true, marksAssetsPrivate: true } } },
  },
  annotation: { select: { color: true, description: true, sourceUrl: true } },
  colorAnalyses: {
    where: { isCurrent: true, processorVersion: COLOR_PROCESSOR_VERSION },
    take: 1,
    include: { swatches: { orderBy: { rank: 'asc' } } },
  },
});

export type AssetListRecord = Prisma.EagleAssetGetPayload<{ include: typeof assetListInclude }>;
export type AssetRecord = Prisma.EagleAssetGetPayload<{ include: typeof assetInclude }>;
export function serializeAsset(asset: AssetRecord): EagleAssetResponseDto {
  const { annotation, colorAnalyses, ...listRecord } = asset;
  const privacyReasons = asset.isPrivate
    ? [
        ...asset.manualTagLinks
          .filter(({ tag }) => tag.marksAssetsPrivate)
          .map(({ tag }) => ({ kind: 'TAG' as const, id: tag.id, name: tag.name })),
      ]
    : [];
  return {
    ...serializeAssetList(listRecord),
    privacyReasons,
    annotation,
    colorAnalysis: colorAnalyses[0]
      ? {
          assetRevision: colorAnalyses[0].assetRevision,
          processorVersion: colorAnalyses[0].processorVersion,
          status: colorAnalyses[0].status,
          lastError: colorAnalyses[0].lastError,
          completedAt: colorAnalyses[0].completedAt,
          swatches: colorAnalyses[0].swatches,
        }
      : null,
  };
}

export function serializeAssetList(asset: AssetListRecord): EagleAssetListResponseDto {
  const { manualTagLinks, uploadedBy, ...record } = asset;
  const safe = {
    id: record.id,
    uploadedById: record.uploadedById ?? record.ownerId,
    uploadedByUsername: uploadedBy?.username ?? '',
    libraryMode: record.libraryMode,
    originalName: record.originalName,
    displayName: record.displayName,
    mimeType: record.mimeType,
    format: record.format,
    width: record.width,
    height: record.height,
    durationMs: record.durationMs,
    lifecycleStatus: record.lifecycleStatus,
    mediaErrorCode: record.mediaErrorCode,
    mediaRevision: record.mediaRevision,
    rowVersion: record.rowVersion,
    rating: record.rating,
    isPrivate: record.isPrivate,
    libraryAddedAt: record.libraryAddedAt,
    chronologicalAt: record.chronologicalAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
  const browsingRenditions = asset.renditions.filter(
    (
      rendition,
    ): rendition is (typeof asset.renditions)[number] & {
      kind: 'THUMBNAIL' | 'PREVIEW' | 'POSTER';
    } => rendition.kind !== 'SHARE_JPEG',
  );
  return {
    ...safe,
    byteSize: Number(asset.byteSize),
    originalUrl: `/api/eagle/assets/${asset.id}/original`,
    renditions: browsingRenditions.map((rendition) => ({
      ...rendition,
      byteSize: Number(rendition.byteSize),
      url: `/api/eagle/assets/${asset.id}/renditions/${rendition.id}`,
    })),
    manualTags: manualTagLinks.map(({ tag }) => tag),
  };
}
