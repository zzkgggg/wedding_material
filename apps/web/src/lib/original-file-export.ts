import { t } from '../i18n';
import { getEagleAssetContentUrl } from './eagle-api';
export interface OriginalFileTarget {
  id: string;
  originalName: string;
}
type TriggerBrowserDownload = (url: string, fileName: string) => void;
interface SaveOriginalFileDependencies {
  triggerBrowserDownload?: TriggerBrowserDownload;
}
interface DownloadOriginalFilesDependencies {
  queueBrowserDownloads: (targets: readonly OriginalFileTarget[]) => void;
}
export function saveOriginalFile(
  target: OriginalFileTarget,
  dependencies: SaveOriginalFileDependencies = {},
): Promise<{
  saved: boolean;
  initiated?: true;
}> {
  (dependencies.triggerBrowserDownload ?? triggerBrowserDownload)(
    getEagleAssetContentUrl(target.id),
    target.originalName,
  );
  return Promise.resolve({ saved: false, initiated: true });
}
export function downloadOriginalFiles(
  targets: readonly OriginalFileTarget[],
  dependencies: DownloadOriginalFilesDependencies,
): Promise<{
  downloaded: number;
}> {
  if (targets.length < 2) return Promise.reject(new Error(t('批量下载至少需要选择 2 项素材。')));
  dependencies.queueBrowserDownloads(targets);
  return Promise.resolve({ downloaded: 0 });
}
function triggerBrowserDownload(url: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = sanitizeDownloadName(fileName);
  link.rel = 'noopener';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
}
function sanitizeDownloadName(fileName: string): string {
  return fileName.replace(/[\\/\0]/gu, '_').trim() || 'download';
}
