import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssetOperationBackground } from './asset-operation-executor';
import { EagleUploadService } from './eagle/eagle-upload.service';

test('standalone recovery assembly wires a single MATERIAL upload lane', () => {
  const host = createAssetOperationBackground({} as never, {} as never);
  // This is the provider topology contract: manually assembled operations must match HTTP extensions.
  const recoveries = Reflect.get(host, 'recoveries') as object[];
  assert.equal(recoveries.length, 1);
  const [recovery] = recoveries;
  assert.equal(Reflect.get(recovery!, 'libraryMode'), 'MATERIAL');
  assert.ok(Reflect.get(recovery!, 'uploads') instanceof EagleUploadService);
});
