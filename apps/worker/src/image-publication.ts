import { PHOTO_SOURCE_DETAILS_PROCESSOR_VERSION } from '@sekereagle/library-core';
import type { EagleAsset, EagleAssetProcessingJob, Prisma, PrismaClient } from '@prisma/client';
import { lockOwnerPrivacyProjection, syncAssetPrivacy } from '@sekereagle/library-persistence';
import { beginMediaPublication } from './media-publication';
import { retireReplacedRenditions, type MediaOutputAttempt } from './media-output-attempt';

type Asset = Pick<EagleAsset, 'id' | 'ownerId' | 'libraryMode' | 'sha256' | 'mediaRevision'>;
type Job = Pick<
  EagleAssetProcessingJob,
  'id' | 'ownerId' | 'libraryMode' | 'assetId' | 'assetRevision' | 'leaseVersion'
>;
interface ImagePublication {
  asset: Asset;
  job: Job;
  renditions: Prisma.EagleAssetRenditionUncheckedCreateInput[];
  sha256: string;
  dimensions: { width?: number; height?: number };
  livePhoto: { identifier: string | null } | null;
  deferDetails?: boolean;
  preserveBrowseState?: boolean;
  outputAttempt?: Pick<MediaOutputAttempt, 'publish'>;
}
const defaults = {
  lockPrivacy: lockOwnerPrivacyProjection,
  syncPrivacy: syncAssetPrivacy,
};

/** Both rendered and imported derivatives publish through this scoped, lease-fenced transaction. */
export async function publishImage(
  client: Pick<PrismaClient, '$transaction'>,
  input: ImagePublication,
  dependencies = defaults,
): Promise<boolean> {
  const { asset, job, renditions, sha256, dimensions, livePhoto } = input;
  if (
    job.ownerId !== asset.ownerId ||
    job.libraryMode !== asset.libraryMode ||
    job.assetId !== asset.id ||
    job.assetRevision !== asset.mediaRevision ||
    renditions.some(
      (r) =>
        r.ownerId !== asset.ownerId ||
        r.libraryMode !== asset.libraryMode ||
        r.assetId !== asset.id ||
        r.revision !== job.assetRevision ||
        !r.storageKey.startsWith(
          `users/${asset.ownerId}/assets/${asset.id}/renditions/${job.assetRevision}/`,
        ),
    )
  )
    throw new Error('IMAGE_PUBLICATION_SCOPE');
  return client.$transaction(
    async (tx) => {
      if (
        !(await beginMediaPublication(tx, job, {
          lockPrivacy: dependencies.lockPrivacy,
          sha256: asset.sha256,
        }))
      )
        return false;
      if (input.outputAttempt) await retireReplacedRenditions(tx, asset, renditions);
      for (const rendition of renditions)
        await tx.eagleAssetRendition.upsert({
          where: {
            assetId_kind_revision_variant: {
              assetId: rendition.assetId,
              kind: rendition.kind,
              revision: rendition.revision,
              variant: rendition.variant ?? 'default',
            },
          },
          create: rendition,
          update: rendition,
        });
      if (input.deferDetails)
        await tx.eagleAssetProcessingJob.createMany({
          data: [
            {
              ownerId: asset.ownerId,
              libraryMode: asset.libraryMode,
              assetId: asset.id,
              assetRevision: job.assetRevision,
              kind: 'GENERATE_RENDITIONS',
              processorVersion: PHOTO_SOURCE_DETAILS_PROCESSOR_VERSION,
              lane: 'BACKGROUND',
              dependsOnJobId: job.id,
            },
          ],
          skipDuplicates: true,
        });
      await tx.eagleAsset.updateMany({
        where: {
          id: asset.id,
          ownerId: asset.ownerId,
          libraryMode: asset.libraryMode,
          mediaRevision: job.assetRevision,
        },
        data: {
          ...(input.preserveBrowseState ? {} : { lifecycleStatus: 'READY', mediaErrorCode: null }),
          sha256,
          ...dimensions,
          ...(livePhoto?.identifier
            ? { livePhotoIdentifier: livePhoto.identifier, livePhotoRole: 'STILL' }
            : {}),
        },
      });
      await dependencies.syncPrivacy(tx, asset.ownerId, [asset.id], asset.libraryMode);
      await input.outputAttempt?.publish(tx);
      return true;
    },
    { timeout: 30000, maxWait: 10000 },
  );
}
