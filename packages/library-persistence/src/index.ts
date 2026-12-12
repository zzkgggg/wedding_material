import { lockOwnerPrivacyProjection } from './privacy-lock';
export { createPrismaAdapter, databasePoolConfig } from './database-adapter';
export { isDatabaseBusy } from './database-errors';
export { lockOwnerPrivacyProjection } from './privacy-lock';
import { inheritedPrivacyTag } from './privacy-tag';
export { inheritedPrivacyTag } from './privacy-tag';
export * from './media-job-plan';
export { editedCopyTag, inheritEditedCopyDetails } from './edited-copy';
import type { Prisma, LibraryMode } from '@prisma/client';
export { backgroundScheduleSql } from './background-schedule';
export { taskPolicyAllowsSql, taskPrioritySql, mediaTaskFamilySql } from './task-policy';
export { libraryIsRunningSql, taskPolicySnapshotSql } from './task-policy-snapshot';

export async function syncAssetPrivacy(
  transaction: Prisma.TransactionClient,
  ownerId: string,
  assetIds?: string[],
  libraryMode: LibraryMode = 'MATERIAL',
): Promise<number> {
  await lockOwnerPrivacyProjection(transaction, ownerId, libraryMode);
  const assetScope = assetIds ? { id: { in: assetIds } } : {};
  const madePublic = await transaction.eagleAsset.updateMany({
    where: {
      ownerId,
      libraryMode,
      ...assetScope,
      isPrivate: true,
      manualTagLinks: { none: { tag: { marksAssetsPrivate: true } } },
    },
    data: { isPrivate: false, rowVersion: { increment: 1 } },
  });
  const madePrivate = await transaction.eagleAsset.updateMany({
    where: {
      ownerId,
      libraryMode,
      ...assetScope,
      isPrivate: false,
      manualTagLinks: { some: { tag: { marksAssetsPrivate: true } } },
    },
    data: { isPrivate: true, rowVersion: { increment: 1 } },
  });
  return madePublic.count + madePrivate.count;
}

interface ReplacementPrivacyAsset {
  id: string;
  isPrivate: boolean;
  livePhotoIdentifier: string | null;
  livePhotoRole: string | null;
  manualTagLinks: Array<{ tag: { marksAssetsPrivate: boolean } }>;
}
/** Caller holds privacy, then asset locks. Preserve the old pair before breaking its identity. */
export async function preserveReplacementPrivacy(
  transaction: Prisma.TransactionClient,
  ownerId: string,
  libraryMode: LibraryMode,
  current: ReplacementPrivacyAsset,
): Promise<string[]> {
  if (!current.isPrivate) return [];
  const targets = [current];
  const missing = targets.filter(
    (asset) => !asset.manualTagLinks.some((link) => link.tag.marksAssetsPrivate),
  );
  if (missing.length) {
    const tagId = await inheritedPrivacyTag(transaction, ownerId, libraryMode);
    await transaction.eagleAssetManualTag.createMany({
      data: missing.map(({ id: assetId }) => ({ ownerId, libraryMode, assetId, tagId })),
      skipDuplicates: true,
    });
  }
  return targets.map(({ id }) => id);
}

export {
  scheduleSmartFolderSnapshot,
  matchSmartFoldersForEmbedding,
  smartFolderMatchWhere,
} from './smart-folder-semantics';

export * from './task-decision';

export { unreviewedSuggestionEvidenceSql } from './vector-suggestion-evidence';
