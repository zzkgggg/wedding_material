import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageWorkResponseLimit, imageWorkMemoryMiB } from './image-work-budget';
import { mediaMemoryMiB } from './media-resource-budget';
test('rendering keeps the large reservation; palette answers from a bounded thumbnail', () => {
  const browse = { kind: 'GENERATE_RENDITIONS', detailsOnly: false } as const;
  assert.equal(imageWorkResponseLimit(browse), 256 * 1024 ** 2);
  assert.equal(imageWorkMemoryMiB(browse), 768);
  assert.equal(imageWorkResponseLimit({ ...browse, detailsOnly: true }), 256 * 1024 ** 2);
  assert.equal(imageWorkMemoryMiB({ ...browse, detailsOnly: true }), 768);
  assert.equal(
    mediaMemoryMiB('REMOTE_MEDIA', {
      kind: 'GENERATE_RENDITIONS',
      processorVersion: 'rendition-v2',
    }),
    768,
  );
  assert.equal(
    mediaMemoryMiB('REMOTE_MEDIA', {
      kind: 'GENERATE_RENDITIONS',
      processorVersion: 'photo-source-details-v1',
    }),
    768,
  );
  assert.equal(imageWorkResponseLimit({ ...browse, kind: 'EXTRACT_COLOR_PALETTE' }), 2 * 1024 ** 2);
  assert.equal(imageWorkMemoryMiB({ ...browse, kind: 'EXTRACT_COLOR_PALETTE' }), 64);
});

test('initial material video and later playback both use streamed artifact reservations', () => {
  for (const processorVersion of ['camera-video-preview-v2', 'camera-video-playback-v1'])
    assert.equal(
      mediaMemoryMiB('REMOTE_MEDIA', {
        kind: 'GENERATE_RENDITIONS',
        processorVersion,
      }),
      128,
    );
});
