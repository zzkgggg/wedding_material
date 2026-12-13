import { describe, expect, it, vi } from 'vitest';
import { downloadOriginalFiles, saveOriginalFile } from './original-file-export';

const first = { id: 'asset-1', originalName: 'first image.png' };
const second = { id: 'asset-2', originalName: 'second.jpg' };

describe('original file export', () => {
  it('starts a same-origin browser download synchronously for Save As', () => {
    const triggerBrowserDownload = vi.fn();

    const saving = saveOriginalFile(first, { triggerBrowserDownload });

    expect(triggerBrowserDownload).toHaveBeenCalledWith(
      '/api/eagle/assets/asset-1/original',
      'first image.png',
    );
    return saving;
  });

  it('hands a browser batch to the visible queue without triggering multiple downloads', async () => {
    const queueBrowserDownloads = vi.fn();

    const result = await downloadOriginalFiles([first, second], { queueBrowserDownloads });

    expect(queueBrowserDownloads).toHaveBeenCalledWith([first, second]);
    expect(result.downloaded).toBe(0);
  });

  it('rejects a batch smaller than two items before anything is queued', async () => {
    const queueBrowserDownloads = vi.fn();

    await expect(downloadOriginalFiles([first], { queueBrowserDownloads })).rejects.toThrow(
      '批量下载至少需要选择 2 项素材。',
    );
    expect(queueBrowserDownloads).not.toHaveBeenCalled();
  });

  it('reports a browser transfer as initiated rather than saved', async () => {
    await expect(saveOriginalFile(first, { triggerBrowserDownload: vi.fn() })).resolves.toEqual({
      saved: false,
      initiated: true,
    });
  });
});
