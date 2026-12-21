import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from 'react';
import { libraryClipboardImages } from '../../lib/library-clipboard';
import { t } from '../../i18n';
import { downloadOriginalFiles, saveOriginalFile } from '../../lib/original-file-export';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import { useLibraryShareCopy } from './useLibraryShareCopy';
import type { getEagleWorkspaceCache, EagleLibraryView } from './eagle-workspace-cache';

interface TransferContextMenu {
  x: number;
  y: number;
}

export function isLibraryTextInput(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
    )
  );
}

export function hasLibraryDialog() {
  return !!document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]');
}

function isFileDrag(data: DataTransfer | null) {
  return !!(data?.types?.includes('Files') || data?.files?.length);
}

export function useEagleAssetTransferActions(options: {
  libraryView: EagleLibraryView;
  importBlocked?: boolean;
  ownerId: string;
  assets: EagleAssetListItem[];
  selectedAssetIds: string[];
  contextMenuAsset: EagleAssetListItem | null | undefined;
  workspaceCache: ReturnType<typeof getEagleWorkspaceCache>;
  getEagleAsset: (id: string) => Promise<EagleAssetListItem>;
  setAssetContextMenu: (position: TransferContextMenu | null) => void;
  importFiles: (files: File[]) => void | Promise<void>;
}) {
  const {
    libraryView,
    ownerId,
    assets,
    selectedAssetIds,
    contextMenuAsset,
    workspaceCache,
    getEagleAsset,
    setAssetContextMenu,
    importFiles,
  } = options;

  const dragDepthRef = useRef(0);
  const canImport = libraryView === 'ACTIVE' && !options.importBlocked;
  const [isDragging, setIsDragging] = useState(false);
  const [originalFileError, setOriginalFileError] = useState<{
    message: string;
    id: number;
  } | null>(null);
  const [isBatchDownloading, setIsBatchDownloading] = useState(false);
  const [assetActionPending, setAssetActionPending] = useState<'copy' | 'save' | null>(null);
  const [assetActionError, setAssetActionError] = useState<string | null>(null);
  const shareCopy = useLibraryShareCopy();

  useEffect(() => {
    setOriginalFileError(null);
  }, [ownerId]);

  useEffect(() => {
    if (!originalFileError) return undefined;
    const timer = window.setTimeout(() => setOriginalFileError(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [originalFileError]);

  const queueOriginalDownloads = async (selected: EagleAssetListItem[]) => {
    const epoch = workspaceCache.downloads.epoch;
    const originals = new Map(selected.map((asset) => [asset.id, asset]));
    for (const asset of selected) {
      const id = asset.livePhotoMotion?.assetId;
      if (id && !originals.has(id)) originals.set(id, await getEagleAsset(id));
    }
    if (epoch !== workspaceCache.downloads.epoch)
      throw new DOMException('Scope revoked', 'AbortError');
    return downloadOriginalFiles([...originals.values()], {
      queueBrowserDownloads: (items) => workspaceCache.downloads.enqueue(items),
    });
  };

  const saveSelectedOriginal = () => {
    if (!contextMenuAsset || assetActionPending) return;
    setAssetActionPending('save');
    setAssetActionError(null);
    const download = contextMenuAsset.livePhotoMotion
      ? queueOriginalDownloads([contextMenuAsset])
      : saveOriginalFile(contextMenuAsset);
    void download.then(
      () => {
        setAssetActionPending(null);
        setAssetContextMenu(null);
      },
      () => {
        setAssetActionPending(null);
        setAssetActionError(
          t('另存原文件失败{{value1}}', {
            value1: t('，请重试。'),
          }),
        );
      },
    );
  };

  const copySelectedImage = () => {
    if (!contextMenuAsset?.mimeType.startsWith('image/')) return;
    const asset = contextMenuAsset;
    setAssetContextMenu(null);
    setAssetActionError(null);
    void shareCopy.copy(asset);
  };

  const batchDownloadSelectedOriginals = () => {
    if (isBatchDownloading) return;
    const selected = new Set(selectedAssetIds);
    const selectedAssets = assets.filter((asset) => selected.has(asset.id));
    if (selectedAssets.length < 2) return;
    setIsBatchDownloading(true);
    setOriginalFileError(null);
    void queueOriginalDownloads(selectedAssets).then(
      () => {
        setAssetContextMenu(null);
        setIsBatchDownloading(false);
      },
      () => {
        setAssetContextMenu(null);
        setIsBatchDownloading(false);
        setOriginalFileError((current) => ({
          message: t('批量下载原文件失败。'),
          id: (current?.id ?? 0) + 1,
        }));
      },
    );
  };

  const resetDrag = () => {
    dragDepthRef.current = 0;
    setIsDragging(false);
  };

  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (
      !canImport ||
      event.defaultPrevented ||
      !event.clipboardData ||
      isLibraryTextInput(event.target) ||
      hasLibraryDialog()
    )
      return;
    const images = libraryClipboardImages(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    void importFiles(images);
  });

  useEffect(() => {
    // Keep dropped files from replacing the page, including outside the drop zone.
    const preventFileNavigation = (event: globalThis.DragEvent) => {
      if (!isFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (event.type === 'drop') resetDrag();
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', preventFileNavigation, true);
    window.addEventListener('drop', preventFileNavigation, true);
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', preventFileNavigation, true);
      window.removeEventListener('drop', preventFileNavigation, true);
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    if (!canImport) {
      resetDrag();
      return;
    }
    // External sources can cancel without a dragleave or dragend. Active drags keep
    // sending dragover, even while stationary. Only expire the visual feedback.
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(resetDrag, 1500);
    };
    refresh();
    window.addEventListener('dragover', refresh, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('dragover', refresh, true);
    };
  }, [canImport, isDragging]);

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!canImport || !isFileDrag(event.dataTransfer) || hasLibraryDialog()) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    if (dragDepthRef.current > 0 && --dragDepthRef.current === 0) setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    // Handle external files before folder/filter reorder handlers consume the drop.
    event.stopPropagation();
    resetDrag();
    if (!canImport || hasLibraryDialog()) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length) void importFiles(files);
  };

  return {
    isDragging,
    originalFileError,
    setOriginalFileError,
    isBatchDownloading,
    assetActionPending,
    assetActionError,
    setAssetActionError,
    shareCopy,
    saveSelectedOriginal,
    copySelectedImage,
    batchDownloadSelectedOriginals,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  };
}
