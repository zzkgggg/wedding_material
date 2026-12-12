import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaCacheController } from '../src/main/media-cache-controller';
import {
  buildCacheIdentity,
  buildNamespaceId,
  createDesktopMediaUrl,
  parseDesktopMediaUrl,
} from '../src/shared/media-identity';
import { CacheEngine } from '../src/utility/cache/cache-engine';

const assetId = '00000000-0000-4000-8000-000000000001';
const renditionId = '00000000-0000-4000-8000-000000000002';
const deploymentId = 'd'.repeat(64);
const scopedUrl = (mode: string) =>
  `sekereagle-media://rendition/${mode}/thumbnail/${assetId}/${renditionId}`;

describe('mode-scoped desktop media cache', () => {
  let root: string;
  let engine: CacheEngine;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'sekereagle-cache-scope-'));
    engine = new CacheEngine({ cacheRoot: root, limitBytes: 1024 ** 2, enforceDiskSafety: false });
    await engine.initialize();
  });
  afterEach(async () => {
    await engine.close();
    await rm(root, { recursive: true, force: true });
  });

  it('round trips the material scope and preserves legacy unscoped material keys', () => {
    const material = parseDesktopMediaUrl(scopedUrl('material'));
    const legacy = parseDesktopMediaUrl(
      `sekereagle-media://rendition/thumbnail/${assetId}/${renditionId}`,
    );
    expect(material.libraryMode).toBe('MATERIAL');
    expect(createDesktopMediaUrl(material)).toBe(scopedUrl('material'));
    expect(buildCacheIdentity('owner', deploymentId, material)).toBe(
      buildCacheIdentity('owner', deploymentId, legacy),
    );
    // The retired photo scope shares the material namespace now; one library owns the cache.
    expect(() => parseDesktopMediaUrl(scopedUrl('photo'))).toThrow();
    expect(buildNamespaceId('owner', deploymentId, 'MATERIAL')).toBe(
      buildNamespaceId('owner', deploymentId),
    );
  });

  it.each(['unknown', '..', 'PHOTO%2fmaterial'])('rejects an invalid mode segment %s', (mode) => {
    expect(() => parseDesktopMediaUrl(scopedUrl(mode))).toThrow();
  });

  it('counts one network miss and one optimistic local hit, without counting internal file acquisitions', async () => {
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(eligible('material'))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 304,
          headers: { etag: '"media"', 'x-sekereagle-desktop-cache': 'public-derived-v1' },
        }),
      );
    const controller = makeController(upstream);
    const namespace = buildNamespaceId('owner', deploymentId, 'MATERIAL');
    const first = await controller.resolve(scopedUrl('material'));
    if (first.source !== 'cache') throw new Error('Expected cache');
    await engine.release(first.leaseId);
    expect(controller.getRequestStats(namespace)).toMatchObject({
      localHitCount: 0,
      revalidatedHitCount: 0,
      missCount: 1,
      savedBytes: 0,
    });
    const second = await controller.resolve(scopedUrl('material'));
    expect(second).toMatchObject({ source: 'cache', cacheResult: 'OPTIMISTIC' });
    if (second.source !== 'cache') throw new Error('Expected cache');
    await engine.release(second.leaseId);
    await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(2));
    expect(controller.getRequestStats(namespace)).toMatchObject({
      localHitCount: 1,
      revalidatedHitCount: 0,
      missCount: 1,
      savedBytes: 8,
    });
  });

  it('does not store private responses and withdraws an optimistic entry after a 404', async () => {
    const privateResponse = new Response('private', {
      headers: { 'content-type': 'image/webp', 'content-length': '7' },
    });
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(privateResponse)
      .mockResolvedValueOnce(eligible('material'))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const controller = makeController(upstream);
    expect((await controller.resolve(scopedUrl('material'))).source).toBe('upstream');
    expect(engine.getStats().entryCount).toBe(0);
    const cached = await controller.resolve(scopedUrl('material'));
    if (cached.source !== 'cache') throw new Error('Expected cache');
    await engine.release(cached.leaseId);
    const revoked = await controller.resolve(scopedUrl('material'));
    expect(revoked).toMatchObject({ source: 'cache', cacheResult: 'OPTIMISTIC' });
    if (revoked.source === 'cache') engine.release(revoked.leaseId);
    await vi.waitFor(() => expect(engine.getStats().entryCount).toBe(0));
    const after = await controller.resolve(scopedUrl('material'));
    expect(after.source).toBe('upstream');
    if (after.source === 'upstream') expect(after.response.status).toBe(404);
  });

  it('serves a file cached through one origin to another origin without a download', async () => {
    const firstOrigin = vi.fn(async () => eligible('shared'));
    const first = makeController(firstOrigin, () => true);
    const cached = await first.resolve(scopedUrl('material'));
    if (cached.source !== 'cache') throw new Error('Expected cache');
    expect(cached.cacheResult).toBe('MISS');
    await engine.release(cached.leaseId);

    const secondOrigin = vi.fn(async () => eligible('other'));
    const second = makeController(secondOrigin, () => true);
    const reused = await second.resolve(scopedUrl('material'));
    expect(reused).toMatchObject({ source: 'cache', cacheResult: 'LOCAL' });
    if (reused.source === 'cache') engine.release(reused.leaseId);
    expect(secondOrigin).not.toHaveBeenCalled();
  });

  function makeController(
    fetchUpstream: (url: string) => Promise<Response>,
    canReadLocal?: () => boolean,
  ) {
    return new MediaCacheController({
      cache: engine,
      authenticatedOwner: async () => ({ ownerId: 'owner', deploymentId }),
      fetchUpstream,
      now: () => 1000,
      ...(canReadLocal ? { canReadLocal } : {}),
    });
  }
});

function eligible(body: string) {
  return new Response(body, {
    headers: {
      'content-type': 'image/webp',
      'content-length': String(Buffer.byteLength(body)),
      etag: '"media"',
      'x-sekereagle-desktop-cache': 'public-derived-v1',
    },
  });
}
