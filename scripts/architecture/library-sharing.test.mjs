import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkLibrarySharing, readLibrarySources, readLibraryTests } from './library-sharing.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = readLibrarySources(root);
const baselineTests = readLibraryTests(root);
const guardedTest = 'apps/web/src/components/media/photo-editor/photo-editor-export.test.ts';
const schema = 'apps/api/prisma/schema.prisma';
const executor = 'apps/api/src/asset-operation-executor.ts';
const registry = 'apps/api/src/eagle/library-capabilities.ts';
const has = (errors, rule, file) =>
  errors.some((error) => error.rule === rule && (file === undefined || error.file === file));
// In-memory mutations always run against the real test tree.
const check = (sources) => checkLibrarySharing(sources, baselineTests);
function rejectsMutation(file, mutate, rule) {
  const sources = new Map(baseline);
  const before = sources.get(file);
  const after = mutate(before);
  assert.notEqual(after, before, 'mutation must change the fixture');
  sources.set(file, after);
  const errors = check(sources);
  if (rule !== 'parse-error')
    assert.ok(!has(errors, 'parse-error'), 'mutation must remain valid syntax');
  assert.ok(has(errors, rule, file), rule);
  return errors;
}
function rejectsSource(file, source, rule) {
  const sources = new Map(baseline);
  sources.set(file, source);
  const errors = check(sources);
  assert.ok(!has(errors, 'parse-error'), 'fixture must be valid syntax');
  assert.ok(has(errors, rule, file), rule);
  return errors;
}
function rejectsTest(file, source, rule) {
  const tests = new Map(baselineTests);
  tests.set(file, source);
  const errors = checkLibrarySharing(baseline, tests);
  assert.ok(!has(errors, 'parse-error'), 'fixture must be valid syntax');
  assert.ok(has(errors, rule, file), rule);
  return errors;
}

test('the current architecture is one material library', () => {
  assert.ok(baselineTests.has(guardedTest), 'the test scan must read the real test tree');
  assert.deepEqual(checkLibrarySharing(baseline, baselineTests), []);
});

for (const [file, code] of [
  ['apps/api/src/eagle/new-mode.ts', "const mode = 'PHOTO';"],
  ['apps/api/src/eagle/new-mode.ts', 'const mode = LibraryMode.PHOTO;'],
  ['apps/api/src/eagle/new-mode.ts', 'const mode: LibraryMode = `PHOTO`;'],
  ['apps/worker/src/new-job.ts', "if (job.libraryMode === 'PHOTO') continue;"],
  ['packages/library-core/src/new-rule.ts', "export const OTHER = 'PHOTO' as const;"],
  ['apps/web/src/lib/new-api.ts', "fetch('/api/photos/assets')"],
  ['apps/web/src/lib/new-api.ts', "navigate('/photos')"],
  ['apps/worker/src/new-job.ts', "const base = '/api/photos';"],
  ['apps/web/src/components/account/new.tsx', "scopes: ['photo:read']"],
  ['apps/api/src/auth/new-scope.ts', "const scope = 'photo:suggest';"],
  ['apps/api/src/eagle/new-import.ts', "import { x } from '../photos/x';"],
  ['apps/web/src/components/eagle/new-import.tsx', "export { x } from '../photos/x';"],
  ['apps/web/src/components/eagle/new-import.tsx', "const x = () => import('../photos/x');"],
  ['apps/api/src/eagle/new-import.ts', "const x = require('../photos/x');"],
  ['apps/web/src/lib/new-api.ts', "import { photoApi } from '../photos/photo-management-api';"],
]) {
  test(`rejects the retired photo library in ${file}: ${code}`, () => {
    const errors = rejectsSource(file, code, 'retired-photo-library');
    assert.equal(has(errors, 'retired-photo-library'), true);
  });
}

test('does not mistake comments, job kinds, kept processor names or captions for the retired mode', () => {
  const sources = new Map(baseline);
  sources.set(
    'apps/worker/src/new-job.ts',
    [
      "// The photo library ('PHOTO') is gone; this job kind stays for historical rows.",
      "const kind = 'ANALYZE_PHOTO_FACES';",
      "import { PHOTO_SOURCE_DETAILS_PROCESSOR_VERSION } from '@sekereagle/library-core';",
      "const version = 'photo-source-details-v1';",
      'const caption = `a photo caption`;',
      "const label = '照片';",
      "const readme = '../PHOTOGRAPHS/notes.md';",
    ].join('\n'),
  );
  assert.deepEqual(check(sources), []);
});

for (const [file, code] of [
  ['apps/web/src/lib/new-bridge.ts', '(globalThis as { sekerDesktop?: object }).sekerDesktop;'],
  ['apps/web/src/lib/new-media.ts', "fetch('sekereagle-media://rendition/thumb/a/b')"],
  ['apps/web/src/lib/new-media.ts', 'const url = `sekereagle-media://tile/${id}/${level}`;'],
  ['apps/web/src/lib/new-media.ts', "fetch('/api/desktop/bootstrap')"],
  ['apps/web/src/lib/new-client.ts', "navigator.userAgent.includes('SekerEagleAndroid/')"],
  ['apps/api/src/eagle/new-media.ts', "response.setHeader('X-SekerEagle-Desktop-Cache', 'v1');"],
  ['apps/api/src/auth/new-controller.ts', "@Controller('desktop')\nexport class Boot {}"],
  ['apps/web/src/lib/new-client.ts', "import { app } from 'electron';"],
  ['apps/worker/src/new-client.ts', "const app = require('electron/main');"],
  ['apps/web/src/lib/new-back.ts', "window.addEventListener('sekereagle:back', () => {});"],
  ['apps/web/src/lib/new-back.ts', 'useMobileBack(() => false);'],
  ['apps/web/src/components/NewModal.tsx', 'export const M = () => <button data-mobile-back />;'],
]) {
  test(`rejects a removed native client coming back in ${file}: ${code}`, () => {
    rejectsSource(file, code, 'retired-native-clients');
  });
}
for (const [file, code] of [
  ['apps/web/src/lib/new-bridge.test.ts', "vi.stubGlobal('sekerDesktop', {});"],
  [guardedTest, "const source = 'sekereagle-media://rendition/photo/preview/image/full';"],
  ['apps/web/src/nginx-cache-policy.test.mjs', "const header = 'X-SekerEagle-Desktop-Cache';"],
]) {
  test(`rejects a removed native client coming back in ${file}: ${code}`, () => {
    rejectsTest(file, code, 'retired-native-clients');
  });
}
test('reads tests with the native-client rule only', () => {
  const tests = new Map(baselineTests);
  tests.set('apps/api/src/eagle/new-mode.test.ts', "const mode = 'PHOTO';");
  assert.deepEqual(checkLibrarySharing(baseline, tests), []);
});
test('fails when the guarded test file moves away', () => {
  const tests = new Map(baselineTests);
  tests.delete(guardedTest);
  assert.ok(has(checkLibrarySharing(baseline, tests), 'required-source', guardedTest));
});
test('does not mistake layout terms or similarly named packages for a native client', () => {
  const sources = new Map(baseline);
  sources.set(
    'apps/web/src/lib/layout.ts',
    [
      "const breakpoint = 'desktop';",
      "const className = 'desktop-connection-controls';",
      "import { versions } from 'electron-to-chromium';",
      "fetch('/api/eagle/assets/desktop-wallpaper/renditions/thumb');",
    ].join('\n'),
  );
  sources.set(
    'apps/api/src/eagle/wallpapers.controller.ts',
    "@Controller('eagle/desktop-wallpapers')\nexport class Wallpapers {}",
  );
  assert.deepEqual(check(sources), []);
});

test('a non-controller base class is not a subclassed route set', () => {
  const sources = new Map(baseline);
  sources.set(
    'apps/api/src/eagle/plain.ts',
    "import { EventEmitter } from 'node:events';\nexport class Plain extends EventEmitter {}",
  );
  assert.deepEqual(check(sources), []);
});
test('rejects a controller subclass anywhere in the API', () => {
  for (const code of [
    'class ExtraController extends EagleController { listAssets() { return []; } }',
    'export class Extra extends LibraryAgentController {}',
  ])
    rejectsSource('apps/api/src/eagle/extra.controller.ts', code, 'inherited-controllers');
});

test('rejects a retired photo model coming back through the schema', () => {
  for (const model of [
    'EaglePhotoFace',
    'EaglePhotoAgentEvent',
    'EagleLibraryTransfer',
    'EagleAssetTransferFacts',
  ])
    rejectsMutation(
      schema,
      (source) => source + `\nmodel ${model} {\n  id String @id\n}\n`,
      'retired-photo-library',
    );
});
test('the database keeps both enum values: existing rows and the cleanup tool still read PHOTO', () => {
  for (const replacement of [
    'enum LibraryMode {\n  MATERIAL\n}',
    'enum LibraryMode {\n  PHOTO\n}',
    'enum LibraryMode {\n  MATERIAL\n  PHOTO\n  ARCHIVE\n}',
  ])
    rejectsMutation(
      schema,
      (source) => source.replace('enum LibraryMode {\n  MATERIAL\n  PHOTO\n}', replacement),
      'library-mode-enum',
    );
});

for (const file of [
  executor,
  'apps/api/src/eagle/eagle.module.ts',
  'apps/api/src/eagle/eagle-maintenance.service.ts',
  'apps/api/src/eagle/eagle-upload-recovery.service.ts',
  'apps/api/src/eagle/eagle-asset-operations.service.ts',
  'apps/api/src/eagle/eagle-duplicate-index.ts',
  'apps/api/src/eagle/agent/library-agent.controller.ts',
  'apps/api/src/eagle/agent/library-agent-request-kind.ts',
]) {
  test(`rejects a missing guarded source instead of silently skipping it: ${file}`, () => {
    const sources = new Map(baseline);
    sources.delete(file);
    assert.ok(has(check(sources), 'required-source', file));
  });
}
test('rejects a missing schema instead of passing without it', () => {
  const sources = new Map(baseline);
  sources.delete(schema);
  assert.ok(has(check(sources), 'required-source', schema));
});

for (const file of ['apps/web/src/App.tsx', 'packages/library-core/src/index.ts']) {
  test(`rejects backend persistence import from ${file}`, () => {
    rejectsMutation(
      file,
      (source) => "import { syncAssetPrivacy } from '@sekereagle/library-persistence';\n" + source,
      'server-persistence-boundary',
    );
  });
}
test('rejects dynamic Prisma import from browser code', () => {
  rejectsMutation(
    'apps/web/src/App.tsx',
    (source) => "const db = import('@prisma/client');\n" + source,
    'server-persistence-boundary',
  );
});
test('rejects a browser-only pixel kernel replacing the shared server renderer', () => {
  rejectsMutation(
    'apps/web/src/components/media/photo-editor/photo-editor-photon.ts',
    () => 'export function processPhotoPixels() { return new Uint8Array(); }',
    'shared-photo-render',
  );
});

for (const [file, source] of [
  ['packages/library-core/src/new-rule.ts', "import { readFile } from 'node:fs/promises';"],
  [
    'apps/web/src/lib/new-transport.ts',
    "const server = import('@sekereagle/photo-render-core/server');",
  ],
  [
    'packages/library-persistence/src/new-adapter.ts',
    "import { EagleService } from '../../../apps/api/src/eagle/eagle.service';",
  ],
  [
    'apps/worker/src/new-job.ts',
    "import { EagleService } from '../../api/src/eagle/eagle.service';",
  ],
]) {
  test(`rejects runtime dependency leaks in ${file}`, () => {
    rejectsSource(file, source, 'runtime-boundary');
  });
}

test('rejects an Injectable without a capability owner', () => {
  rejectsSource(
    'apps/api/src/eagle/new-unowned.service.ts',
    '@Injectable() export class UnownedService {}',
    'capability-ownership',
  );
});
test('rejects optional mode injection rather than permitting a silent fallback', () => {
  rejectsMutation(
    'apps/api/src/eagle/eagle-image-search.service.ts',
    (source) => source.replace('@Inject(LIBRARY_MODE)', '@Optional() @Inject(LIBRARY_MODE)'),
    'mode-assembly',
  );
});
test('rejects a capability that serves another mode or none', () => {
  const errors = rejectsMutation(
    registry,
    (source) => source.replace("modes: ['MATERIAL'],", "modes: ['MATERIAL', 'PHOTO'],"),
    'capability-ownership',
  );
  assert.ok(has(errors, 'retired-photo-library', registry));
  const none = rejectsMutation(
    registry,
    (source) => source.replace("modes: ['MATERIAL'],", 'modes: [],'),
    'capability-ownership',
  );
  assert.ok(!has(none, 'retired-photo-library', registry));
});
test('rejects duplicate provider and table ownership in the capability registry', () => {
  rejectsMutation(
    registry,
    (source) =>
      source.replace(
        /providers: \[\s*EagleImageSearchService/u,
        'providers: [EagleService, EagleImageSearchService',
      ),
    'capability-ownership',
  );
  rejectsMutation(
    registry,
    (source) =>
      source.replace(
        "tables: ['EagleAssetOperation', 'EagleAssetOperationItem']",
        "tables: ['EagleAssetOperation', 'EagleAssetOperationItem', 'EagleAsset']",
      ),
    'capability-ownership',
  );
});
test('rejects removing a persisted model from its registered capability', () => {
  // The unowned model is reported against the schema, not against the registry.
  const sources = new Map(baseline);
  const before = sources.get(registry);
  const after = before.replace(
    "tables: ['EagleAssetOperation', 'EagleAssetOperationItem']",
    "tables: ['EagleAssetOperation']",
  );
  assert.notEqual(after, before, 'mutation must change the fixture');
  sources.set(registry, after);
  assert.ok(
    check(sources).some(
      (error) =>
        error.rule === 'capability-ownership' && error.message.includes('EagleAssetOperationItem'),
    ),
  );
});
for (const name of ['EagleUnownedFeature', 'EaglePhotoUnownedFeature', 'UnownedSession']) {
  test(`rejects a new persisted model without an owner: ${name}`, () => {
    rejectsMutation(
      schema,
      (source) => source + `\nmodel ${name} {\n id String @id\n}\n`,
      'capability-ownership',
    );
  });
}

test('database batching forbids raw work targets in the covered persistence paths', () => {
  for (const file of [
    'eagle-asset-operations.service.ts',
    'eagle-duplicates.service.ts',
    'eagle-duplicate-cleanup.ts',
    'eagle-duplicate-index.ts',
    'eagle-duplicate-verification.ts',
  ]) {
    for (const source of [
      '\nfunction bypass(rows: unknown[]) { for (let offset = 0; offset < rows.length; offset += 500) {} }',
      '\nfunction bypass(rows: unknown[], offset: number) { return rows.slice(offset, offset + 512); }',
      '\nfunction bypass(rows: unknown[], offset: number) { const BATCH = 500; return rows.slice(offset, offset + BATCH); }',
    ])
      rejectsMutation(
        `apps/api/src/eagle/${file}`,
        (before) => before + source,
        'database-batch-budget',
      );
  }
});
test('database batching gate permits preview decoder slots and unrelated protocol chunk sizes', () => {
  for (const [file, source] of [
    [
      'apps/api/src/eagle/eagle-duplicate-index.ts',
      '\nfunction preview(rows: unknown[]) { for (let offset=0; offset<rows.length; offset+=2) { rows.slice(offset, offset+2); } }',
    ],
    [
      'apps/api/src/eagle/eagle-trash-purge.ts',
      '\nfunction objectProtocol(rows: unknown[]) { return rows.slice(0, 500); }',
    ],
  ]) {
    const sources = new Map(baseline);
    sources.set(file, sources.get(file) + source);
    assert.ok(!has(check(sources), 'database-batch-budget'));
  }
});
test('database batching rejects the imported legacy target and its local alias', () => {
  for (const code of [
    'return rows.slice(0, LEGACY_DB_TARGET);',
    'const width = LEGACY_DB_TARGET; return rows.slice(0, width);',
  ])
    rejectsMutation(
      'apps/api/src/eagle/eagle-duplicate-index.ts',
      (before) =>
        before +
        `\nimport { OPERATION_DB_BATCH_SIZE as LEGACY_DB_TARGET } from './eagle-operation-settings';\nfunction legacy(rows: unknown[]) { ${code} }`,
      'database-batch-budget',
    );
});

test('maintenance and upload recovery cannot restart themselves through API lifecycle hooks', () => {
  for (const [file, name] of [
    ['eagle-maintenance.service.ts', 'EagleMaintenanceService'],
    ['eagle-upload-recovery.service.ts', 'EagleUploadRecoveryService'],
  ]) {
    for (const hook of ['onModuleInit', 'onApplicationBootstrap'])
      rejectsMutation(
        `apps/api/src/eagle/${file}`,
        (source) =>
          source.replace(
            `class ${name} {`,
            `class ${name} { ${hook}() { setInterval(() => this.runBackground(), 1000); }`,
          ),
        'operations-background-host',
      );
    rejectsMutation(
      `apps/api/src/eagle/${file}`,
      (source) => source.replace('  ) {}', '  ) { this.startBackground(); }'),
      'operations-background-host',
    );
    rejectsMutation(
      `apps/api/src/eagle/${file}`,
      (source) => source.replace('  ) {}', '  ) { setInterval(() => undefined, 1000); }'),
      'operations-background-host',
    );
  }
});
test('operations host must assemble the one library and its maintenance before starting', () => {
  rejectsMutation(
    executor,
    (source) => source.replaceAll('createAssetOperationBackground', 'other'),
    'operations-background-host',
  );
  for (const mutate of [
    (source) => source.replace('new EagleMaintenanceService(prisma, imports)', 'undefined'),
    (source) => source.replace('new EagleUploadRecoveryService(', 'new OtherRecoveryService('),
    (source) => source.replace('new AssetOperationBackground(', 'new OtherBackground('),
    (source) => source.replace('    background.start();', ''),
    // The per-library upload services lose their only key.
    (source) =>
      source.replace(
        '    MATERIAL: new EagleUploadService(',
        '    upload: new EagleUploadService(',
      ),
    // A second library is assembled again.
    (source) =>
      source.replace(
        "    MATERIAL: new EagleUploadService(prisma, storage, capabilities, inspection, 'MATERIAL'),",
        "    MATERIAL: new EagleUploadService(prisma, storage, capabilities, inspection, 'MATERIAL'),\n    ARCHIVE: new EagleUploadService(prisma, storage, capabilities, inspection, 'MATERIAL'),",
      ),
  ])
    rejectsMutation(executor, mutate, 'operations-background-host');
});

test('wedding HTTP cannot start job processing, and moving the worker requires registration', () => {
  const worker = 'apps/api/src/wedding-worker.ts';
  const sources = new Map(baseline);
  sources.delete('apps/api/src/wedding/interview-v2.ts');
  assert.ok(has(check(sources), 'required-source', 'apps/api/src/wedding/interview-v2.ts'));
  rejectsMutation(
    'apps/api/src/wedding/wedding.controller.ts',
    (s) => s + "\nimport './interview-v2';",
    'wedding-process',
  );
  sources.delete(worker);
  assert.ok(has(check(sources), 'required-source', worker));
  rejectsMutation(
    'apps/api/src/wedding/wedding.controller.ts',
    (s) => s + "\nimport './workflow';",
    'wedding-process',
  );
});
