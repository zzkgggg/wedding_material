// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { libraryClipboardImages } from './library-clipboard';

it('uses the original images once, skipping text, links and video', () => {
  const photo = new File(['photo'], 'photo.JPG', { type: 'image/jpeg' });
  const raw = new File(['raw'], 'camera.NEF');
  const clipboard = {
    files: [
      photo,
      raw,
      new File(['text'], 'link.url'),
      new File(['video'], 'a.mp4', { type: 'video/mp4' }),
    ],
    items: [{ kind: 'file', getAsFile: () => photo }],
  } as unknown as DataTransfer;
  const images = libraryClipboardImages(clipboard);
  expect(images).toHaveLength(2);
  expect(images[0]).toBe(photo);
  expect(images[1]).toBe(raw);
});

it('names clipboard images without re-encoding and ignores non-file items', async () => {
  const clipboard = {
    files: [],
    items: [
      { kind: 'string', type: 'text/html' },
      { kind: 'file', getAsFile: () => null },
      ...['', 'wrong.jpg', 'image.png'].map((name) => ({
        kind: 'file',
        getAsFile: () => new File(['pixels'], name, { type: 'image/png' }),
      })),
    ],
  } as unknown as DataTransfer;
  const images = libraryClipboardImages(clipboard, new Date(2026, 11, 21, 9, 8, 7));
  expect(images.map((file) => file.name)).toEqual([
    'clipboard-20261221-090807-1.png',
    'clipboard-20261221-090807-2.png',
    'clipboard-20261221-090807-3.png',
  ]);
  expect(images[0].type).toBe('image/png');
  const reader = new FileReader();
  const contents = new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
  });
  reader.readAsText(images[0]);
  expect(await contents).toBe('pixels');
});
