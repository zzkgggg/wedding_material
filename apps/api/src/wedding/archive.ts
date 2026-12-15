import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import type { Answer } from './domain';
import { randomUUID } from 'node:crypto';

export const protocolBytes = 100 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('问卷 ZIP 或正文格式不符');
}
export type FilePart = {
  id: string;
  path: string;
  size: number;
  offset: number;
  image: boolean;
  allowed: boolean;
  preview: string | null;
};
const decode = (s: string) =>
  s
    .replace(/\\([\\`*_{}[\]()#+!~|])/g, '$1')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

export function parseAnswers(markdown: string, files: FilePart[]) {
  const rows: Answer[] = [];
  const paths = new Map(files.map((f) => [f.path, f]));
  let chapter = '',
    q = '',
    title = '';
  check(markdown.startsWith('# Story to Space · 新人问卷\n') && !markdown.includes('\0'));
  for (const line of markdown.replace(/ {2}\n {2}/g, '\n\t').split(/\n(?!\t)/)) {
    if (line.startsWith('## ')) {
      chapter = line.slice(3);
      q = '';
      continue;
    }
    const heading = /^### (0[1-9]\.\d\d)\u3000(.+)$/.exec(line);
    if (heading) {
      q = heading[1]!;
      title = heading[2]!;
      check(chapter.startsWith('第 ' + q.slice(0, 2) + ' 章'));
      continue;
    }
    if (!line || !chapter) continue;
    const field = /^- \*\*(.*?)\*\*\u3000([\s\S]*)$/.exec(line);
    const link = /^- \[(.*) \d+\]\(([^()]+)\)$/.exec(line);
    check(q && (field || link));
    const part = link ? paths.get(link[2]!) : undefined;
    if (link) {
      check(part && part.path.split('/')[1]?.startsWith(q + '_'));
      paths.delete(part.path);
    }
    const label = decode((field ?? link)![1]!);
    const text = field ? decode(field[2]!.replaceAll('\n\t', '\n')) : '';
    rows.push({
      q,
      chapter,
      title,
      label,
      text,
      ...(part ? { fileId: part.id } : {}),
      allowed: !['01.02', '06.03'].includes(q) && !title.includes('仅供策划师'),
    });
  }
  check(rows.length && paths.size === 0);
  const byId = new Map(files.map((f) => [f.id, f]));
  const groups = new Map<string, Answer[]>();
  for (const a of rows) {
    const key = a.q === '05.03' ? a.q + ':' + (/^素材\d+(?= · |$)/.exec(a.label)?.[0] ?? '') : a.q;
    const group = groups.get(key) ?? [];
    group.push(a);
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    const permissions = group.filter((a) => a.label.endsWith('分享权限'));
    const explicit =
      permissions.length === 1 &&
      ['可以作为设计灵感', '可以考虑在婚礼展示'].includes(permissions[0]!.text);
    const deny =
      (key.startsWith('05.03') && (!explicit || key === '05.03:')) ||
      (permissions.length > 0 && !explicit) ||
      group.some((a) => /仅供策划师|未授权|暂时没想好|我想保密|请保密|不公开/.test(a.text));
    for (const a of group) {
      a.allowed = a.allowed && !deny && !a.label.endsWith('分享权限');
      if (a.fileId) byId.get(a.fileId)!.allowed = a.allowed;
    }
  }
  return rows;
}

// The survey writer uses UTF-8, STORE only. Never unpack user-provided paths.
export async function parseArchive(path: string) {
  const length = (await stat(path)).size;
  check(length > 22 && length <= protocolBytes);
  const file = await open(path, 'r');
  const read = async (offset: number, n: number) => {
    check(offset >= 0 && offset + n <= length);
    const bytes = Buffer.alloc(n);
    check((await file.read(bytes, 0, n, offset)).bytesRead === n);
    return bytes;
  };
  try {
    const end = await read(length - 22, 22);
    const count = end.readUInt16LE(10);
    let directory = end.readUInt32LE(16);
    const start = directory;
    check(
      end.readUInt32LE(0) === 0x06054b50 &&
        end.readUInt32LE(4) === 0 &&
        count > 0 &&
        count <= 1024 &&
        count === end.readUInt16LE(8) &&
        end.readUInt32LE(12) + start === length - 22 &&
        end.readUInt16LE(20) === 0,
    );
    let pos = 0,
      markdown = '';
    const files: FilePart[] = [];
    for (let i = 0; i < count; i++) {
      const header = await read(pos, 30);
      const central = await read(directory, 46);
      const n = header.readUInt16LE(26),
        size = header.readUInt32LE(18),
        offset = pos + 30 + n;
      check(
        header.readUInt32LE(0) === 0x04034b50 &&
          header.readUInt16LE(6) === 2048 &&
          header.readUInt16LE(8) === 0 &&
          header.readUInt16LE(28) === 0 &&
          n > 0 &&
          n <= 255 &&
          size > 0 &&
          size === header.readUInt32LE(22) &&
          offset + size <= start,
      );
      check(
        central.readUInt32LE(0) === 0x02014b50 &&
          central.subarray(6, 32).equals(header.subarray(4)) &&
          central.readUInt32LE(32) === 0 &&
          central.readUInt32LE(42) === pos,
      );
      const bytes = await read(pos + 30, n);
      check(bytes.equals(await read(directory + 46, n)));
      const name = utf8.decode(bytes);
      let hash = 0;
      if (i === 0) {
        check(/^[^/\\\p{C}]+\.md$/u.test(name));
        const body = await read(offset, size);
        hash = crc32(body);
        markdown = utf8.decode(body);
      } else {
        const m = /^(?:照片\/(?:0[2-5]\.\d\d|08\.01)|素材\/05\.03)_(\d+)\.([a-z0-9]+)$/.exec(name);
        const image = name.startsWith('照片/');
        check(
          m &&
            Number(m[1]) === i &&
            (image
              ? /^(jpe?g|jfif|png|apng|webp|gif|heic|heif|avif|bmp|tiff?|dng|img)$/
              : /^(mp4|mov|webm|mp3|wav|m4a|pdf)$/
            ).test(m[2]!),
        );
        for await (const data of createReadStream(path, { start: offset, end: offset + size - 1 }))
          hash = crc32(data as Buffer, hash);
        files.push({
          id: randomUUID(),
          offset,
          path: name,
          size,
          image,
          allowed: false,
          preview: null,
        });
      }
      check(hash === header.readUInt32LE(14));
      pos = offset + size;
      directory += 46 + n;
    }
    check(pos === start && directory === length - 22);
    const answers = parseAnswers(markdown, files);
    const time = /^提交时间（北京时间）\u3000(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/m.exec(markdown);
    const name = answers.find((a) => a.q === '01.01' && a.label === '中文名')?.text;
    check(time && name);
    const submittedAt = new Date(time[1]!.replace(' ', 'T') + '+08:00');
    check(Number.isFinite(+submittedAt));
    return { answers, name, submittedAt, files };
  } finally {
    await file.close();
  }
}
