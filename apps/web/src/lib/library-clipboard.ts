import {
  CAMERA_MEDIA_FORMATS,
  cameraMediaFormat,
  normalizeCameraMimeType,
} from '@sekereagle/library-core';

function timestamp(now: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** Use one representation per paste. Never dereference HTML, URLs or local paths. */
export function libraryClipboardImages(data: DataTransfer, now = new Date()): File[] {
  const files = data.files?.length
    ? Array.from(data.files)
    : Array.from(data.items ?? []).flatMap((item) => {
        const file = item.kind === 'file' && item.getAsFile();
        return file ? [file] : [];
      });
  const images: File[] = [];
  for (const file of files) {
    const format = cameraMediaFormat(file.name);
    // Chromium calls screenshots image.png, regardless of the source.
    const placeholder = file.name === 'image.png' && file.type === 'image/png';
    if (
      !placeholder &&
      format &&
      format.kind !== 'video' &&
      normalizeCameraMimeType(file.name, file.type)
    ) {
      images.push(file);
      continue;
    }
    // Screenshots may have no filename, or one that no longer matches the clipboard encoding.
    const image = CAMERA_MEDIA_FORMATS.find(
      (entry) => entry.kind !== 'video' && entry.mimeType === file.type,
    );
    if (!image) continue;
    const name = `clipboard-${timestamp(now)}-${images.length + 1}${image.extension}`;
    images.push(new File([file], name, { type: file.type, lastModified: file.lastModified }));
  }
  return images;
}
