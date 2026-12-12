import { assetOperationProtocol, type AssetOperationKind } from '@sekereagle/library-core';
import { t } from '../../i18n';

type Presentation = {
  title: string;
  executable: boolean;
  optimisticMembership: 'HIDE_ACTIVE' | 'HIDE_TRASH' | 'NONE';
  compensation: 'RESTORE' | null;
};
const titles = {
  METADATA_COMMAND: () => t('更新信息'),
  BACKGROUND_COMMAND: () => t('后台任务'),
  TRASH: () => t('移入回收站'),
  RESTORE: () => t('恢复'),
  EMPTY_TRASH: () => t('清空回收站'),
  DUPLICATE_SCAN: () => t('检查重复图片'),
  DUPLICATE_CLEANUP: () => t('清理重复项'),
} satisfies Record<AssetOperationKind, () => string>;

const commandTitles = new Map<string, () => string>([
  ['DUPLICATE_IGNORE', () => t('检查重复图片')],
  ['ASSET_TAGS', () => t('人工标签')],
  ['ASSET_TAGS_REPLACE', () => t('人工标签')],
  ['TAG_UPDATE', () => t('人工标签')],
  ['TAG_DELETE', () => t('人工标签')],
  ['TAG_GROUP_DELETE', () => t('人工标签')],
  ['PRIVACY_SETTINGS', () => t('保存私密标签')],
  ['VECTOR_REVIEW', () => t('人工标签')],
  ['VECTOR_SCAN_MISSING', () => t('图片向量')],
  ['VECTOR_SCAN_UNCLASSIFIED', () => t('扫描无标签图片')],
  ['VECTOR_RETRY_FAILED', () => t('图片向量')],
  ['LIBRARY_AGENT_REVIEW_BATCH', () => t('整理审批')],
  ['LIBRARY_AGENT_REVIEW', () => t('整理审批')],
  ['LIBRARY_AGENT_UNDO', () => t('整理审批')],
  ['BATCH_EDIT_RENDER', () => t('批量套用编辑参数')],
]);

/** Unknown server kinds remain visible without borrowing another operation's effects. */
export function operationKindPresentation(kind: string, commandType?: string): Presentation {
  const protocol = assetOperationProtocol(kind);
  if (!protocol)
    return {
      title: t('不支持的操作类型'),
      executable: false,
      optimisticMembership: 'NONE',
      compensation: null,
    };
  return {
    title:
      ((kind === 'METADATA_COMMAND' || kind === 'BACKGROUND_COMMAND') && commandType
        ? commandTitles.get(commandType)?.()
        : undefined) ?? titles[kind as AssetOperationKind](),
    executable: true,
    optimisticMembership:
      protocol.membership === 'TRASH'
        ? 'HIDE_ACTIVE'
        : protocol.membership === 'ACTIVE'
          ? 'HIDE_TRASH'
          : 'NONE',
    compensation: protocol.compensation,
  };
}
