import { checkRuntimeBoundaries } from './library-runtime-boundaries.mjs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { join, relative } from 'node:path';

const isTestFile = (name) => /\.test\./.test(name);

function readSources(root, accept) {
  const sources = new Map();
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && !['dist', 'node_modules'].includes(entry.name)) visit(path);
      else if (/\.(ts|tsx|css|mjs|cjs)$/.test(entry.name) && accept(entry.name)) {
        sources.set(relative(root, path).replaceAll('\\', '/'), readFileSync(path, 'utf8'));
      }
    }
  }
  const directories = [
    'apps/web/src',
    'apps/api/src',
    'apps/worker/src',
    ...readdirSync(join(root, 'packages')).map((name) => `packages/${name}/src`),
  ];
  for (const directory of directories)
    if (existsSync(join(root, directory))) visit(join(root, directory));
  return sources;
}

export function readLibrarySources(root) {
  const sources = readSources(root, (name) => !isTestFile(name));
  sources.set(schemaFile, readFileSync(join(root, schemaFile), 'utf8'));
  return sources;
}

// Tests sit outside every rule below but one: a removed native client has no legitimate
// place in them either, and a stale bridge stub keeps the old contract alive.
export function readLibraryTests(root) {
  return readSources(root, isTestFile);
}

const schemaFile = 'apps/api/prisma/schema.prisma';
const eagleModule = 'apps/api/src/eagle/eagle.module.ts';
const executor = 'apps/api/src/asset-operation-executor.ts';
const agentEntries = [
  'apps/api/src/eagle/agent/library-agent.controller.ts',
  'apps/api/src/eagle/agent/library-agent-request-kind.ts',
  'apps/api/src/eagle/agent/library-agent.service.ts',
];
// Only the registered persistence paths use this work-target protocol. Decoder
// slots, S3 parts and unrelated product pagination retain their own contracts.
const databaseBatchPaths = new Set(
  [
    'eagle-asset-operations.service.ts',
    'eagle-duplicates.service.ts',
    'eagle-duplicate-cleanup.ts',
    'eagle-duplicate-index.ts',
    'eagle-duplicate-verification.ts',
  ].map((name) => `apps/api/src/eagle/${name}`),
);
const backgroundApiClasses = new Map([
  ['apps/api/src/eagle/eagle-maintenance.service.ts', 'EagleMaintenanceService'],
  ['apps/api/src/eagle/eagle-upload-recovery.service.ts', 'EagleUploadRecoveryService'],
]);
// A rule whose target disappears must fail, never pass by skipping.
const weddingController = 'apps/api/src/wedding/wedding.controller.ts';
const requiredSources = [
  weddingController,
  'apps/api/src/wedding-worker.ts',
  'apps/api/src/wedding/workflow.ts',
  'apps/api/src/wedding/interview-v2.ts',
  'apps/api/src/wedding/sync.ts',
  schemaFile,
  eagleModule,
  executor,
  ...agentEntries,
  ...backgroundApiClasses.keys(),
  ...databaseBatchPaths,
];
// The test scan needs its own anchor: a moved test tree must not pass by being empty.
const requiredTests = ['apps/web/src/components/media/photo-editor/photo-editor-export.test.ts'];

// The photo library is retired. Its mode value, routes, token scopes and module paths must not
// come back through a side door; the database enum keeps the value for existing rows.
const retiredModels =
  /^EaglePhoto(?:Metadata|Person|Face|Group|GroupMember|PersonSeparation|AgentPreference|AgentTask|AgentEvent|AgentSuggestion|Location|MapState|MapSnapshot|MapPoint|MapCell)$|^EagleLibraryTransfer$|^EagleAssetTransferFacts$/u;
const retiredPaths = /^\/(?:api\/)?photos(?:[/?#]|$)/u;
const photoModule = /(?:^|\/)photos(?:\/|$)|photo-management-api/u;
const retiredScopes = new Set(['photo:read', 'photo:suggest']);

// Native clients are retired: the web app is the only client. Their in-page bridge,
// media scheme, bootstrap route and runtime dependency must not come back into the
// shared sources.
const retiredClientText =
  /^sekerDesktop$|^sekereagle-media:|^sekereagle:back$|^(?:\/?api\/)?desktop\/bootstrap$|SekerEagleAndroid|X-SekerEagle-Desktop-Cache$|^data-mobile-back$|^electron(?:\/|$)/u;
const retiredClientIdentifiers = new Set([
  'sekerDesktop',
  'useMobileBack',
  'consumeMobileBack',
  'registerMobileBack',
]);

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}
function dependency(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      node.expression.getText() === 'require')
  )
    return node.arguments[0];
}
function importedIdentity(tree, local, canonical, module) {
  return tree.statements.some(
    (node) =>
      ts.isImportDeclaration(node) &&
      node.moduleSpecifier.text === module &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings) &&
      node.importClause.namedBindings.elements.some(
        (binding) =>
          binding.name.text === local && (binding.propertyName ?? binding.name).text === canonical,
      ),
  );
}

function checkRetiredPhotoLibrary(file, tree, report) {
  const retired = (message) => report(file, 'retired-photo-library', message);
  walk(tree, (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (node.text === 'PHOTO')
        retired('The photo library is retired: code has no second mode any more.');
      if (retiredPaths.test(node.text))
        retired(`"${node.text}" is a route of the retired photo library.`);
      if (retiredScopes.has(node.text))
        retired(
          `"${node.text}" is a token scope of the retired photo library; agents use agent:read and agent:suggest.`,
        );
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.getText(tree) === 'LibraryMode' &&
      node.name.text === 'PHOTO'
    )
      retired('LibraryMode.PHOTO is retired; the database keeps the value only for existing rows.');
    const specifier = dependency(node);
    if (specifier && ts.isStringLiteral(specifier) && photoModule.test(specifier.text))
      retired(`${specifier.text} belongs to the removed photo module.`);
  });
}

function checkRetiredClients(file, tree, report) {
  const retired = (value) =>
    report(
      file,
      'retired-native-clients',
      `"${value}" belongs to a removed native client; the web app is the only client.`,
    );
  walk(tree, (node) => {
    const literal = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
    if (literal && retiredClientText.test(node.text)) retired(node.text);
    // A template such as `sekereagle-media://tile/${id}` carries its scheme in the head.
    if (ts.isTemplateHead(node) && retiredClientText.test(node.text)) retired(node.text);
    if (ts.isIdentifier(node) && retiredClientIdentifiers.has(node.text)) retired(node.text);
    if (ts.isJsxAttribute(node) && node.name.getText(tree) === 'data-mobile-back')
      retired('data-mobile-back');
    if (
      ts.isDecorator(node) &&
      ts.isCallExpression(node.expression) &&
      node.expression.expression.getText(tree) === 'Controller' &&
      node.expression.arguments.some(
        (argument) => ts.isStringLiteral(argument) && argument.text === 'desktop',
      )
    )
      retired("@Controller('desktop')");
  });
}

function checkSchema(source, report) {
  // Ignore comments so examples cannot masquerade as live models.
  const text = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
  for (const model of text.matchAll(/\bmodel\s+(\w+)\s*\{/gu))
    if (retiredModels.test(model[1]))
      report(
        schemaFile,
        'retired-photo-library',
        `Model ${model[1]} belongs to the retired photo library.`,
      );
  const values = text.match(/\benum\s+LibraryMode\s*\{([^}]*)\}/u)?.[1] ?? '';
  const modes = values.split(/[,\s]+/u).filter(Boolean);
  if (modes.length !== 2 || !modes.includes('MATERIAL') || !modes.includes('PHOTO'))
    report(
      schemaFile,
      'library-mode-enum',
      'The database keeps LibraryMode { MATERIAL PHOTO }: existing rows and the cleanup tool read PHOTO.',
    );
}

function checkDatabaseBatchBudget(file, tree, report) {
  if (!databaseBatchPaths.has(file)) return;
  const rawTargets = new Set();
  const literalTarget = (node) =>
    ts.isNumericLiteral(node) && [500, 512].includes(Number(node.text));
  walk(tree, (node) => {
    if (
      ts.isImportSpecifier(node) &&
      (node.propertyName ?? node.name).text === 'OPERATION_DB_BATCH_SIZE'
    )
      rawTargets.add(node.name.text);
  });
  // Follow simple local aliases, not arbitrary data flow or unrelated slice policies.
  let changed;
  do {
    changed = false;
    walk(tree, (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        (literalTarget(node.initializer) ||
          (ts.isIdentifier(node.initializer) && rawTargets.has(node.initializer.text))) &&
        !rawTargets.has(node.name.text)
      ) {
        rawTargets.add(node.name.text);
        changed = true;
      }
    });
  } while (changed);
  const containsRawTarget = (node) => {
    let found = false;
    walk(node, (child) => {
      found ||= literalTarget(child) || (ts.isIdentifier(child) && rawTargets.has(child.text));
    });
    return found;
  };
  walk(tree, (node) => {
    const rawIncrement =
      ts.isForStatement(node) && node.incrementor && containsRawTarget(node.incrementor);
    const rawSlice =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'slice' &&
      node.arguments.some(containsRawTarget);
    if (rawIncrement || rawSlice)
      report(
        file,
        'database-batch-budget',
        'Use a registered database statement budget for persistence batches.',
      );
  });
}

/** There is one library: its maintenance and upload recovery run only in the operations host. */
function checkOperationsBackground(file, tree, report) {
  const reject = () =>
    report(
      file,
      'operations-background-host',
      'Maintenance and upload recovery for the one library run only in the explicitly assembled operations host.',
    );
  const apiClass = backgroundApiClasses.get(file);
  if (apiClass)
    walk(tree, (node) => {
      if (!ts.isClassDeclaration(node) || node.name?.text !== apiClass) return;
      for (const member of node.members) {
        const lifecycle =
          ts.isMethodDeclaration(member) &&
          ['onModuleInit', 'onApplicationBootstrap'].includes(member.name.getText(tree));
        if (lifecycle) reject();
        if (ts.isConstructorDeclaration(member) && member.body)
          walk(member.body, (child) => {
            if (!ts.isCallExpression(child)) return;
            const callee = child.expression;
            const callsWork =
              ts.isPropertyAccessExpression(callee) &&
              callee.expression.kind === ts.SyntaxKind.ThisKeyword;
            const startsTimer =
              ts.isIdentifier(callee) &&
              (['setInterval', 'setTimeout'].includes(callee.text) ||
                ['setInterval', 'setTimeout'].some((name) =>
                  importedIdentity(tree, callee.text, name, 'node:timers'),
                ));
            if (callsWork || startsTimer) reject();
          });
      }
    });
  if (file !== executor) return;
  const factory = tree.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === 'createAssetOperationBackground',
  );
  const required = [
    ['EagleUploadRecoveryService', './eagle/eagle-upload-recovery.service'],
    ['EagleMaintenanceService', './eagle/eagle-maintenance.service'],
    ['AssetOperationBackground', './asset-operation-background'],
  ];
  const constructed = new Set();
  const propertyName = (property) => property.name.getText(tree).replace(/^['"]|['"]$/gu, '');
  let materialLibrary = false;
  let anotherLibrary = false;
  if (factory)
    walk(factory, (node) => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression))
        for (const [name, module] of required)
          if (importedIdentity(tree, node.expression.text, name, module)) constructed.add(name);
      if (ts.isObjectLiteralExpression(node)) {
        const names = node.properties.map(propertyName);
        // The per-library upload services: exactly one entry, keyed by the one mode.
        if (
          names.length === 1 &&
          names[0] === 'MATERIAL' &&
          ts.isPropertyAssignment(node.properties[0]) &&
          ts.isNewExpression(node.properties[0].initializer)
        )
          materialLibrary = true;
        if (names.includes('PHOTO')) anotherLibrary = true;
      }
      if (
        ts.isArrayLiteralExpression(node) &&
        node.elements.some(
          (item) => ts.isStringLiteral(item) && ['MATERIAL', 'PHOTO'].includes(item.text),
        ) &&
        !node.elements.every((item) => ts.isStringLiteral(item) && item.text === 'MATERIAL')
      )
        anotherLibrary = true;
    });
  const hosts = new Set();
  walk(tree, (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      ts.isCallExpression(node.right) &&
      ts.isIdentifier(node.right.expression) &&
      node.right.expression.text === factory?.name?.text
    )
      hosts.add(node.left.text);
  });
  let started = false;
  walk(tree, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      hosts.has(node.expression.expression.text) &&
      node.expression.name.text === 'start'
    )
      started = true;
  });
  if (
    !factory ||
    constructed.size !== required.length ||
    !materialLibrary ||
    anotherLibrary ||
    !started
  )
    reject();
}

/** Controllers are composed once; a second library used to inherit them and no longer exists. */
function checkInheritedControllers(file, tree, report) {
  if (!file.startsWith('apps/api/src/')) return;
  walk(tree, (node) => {
    if (!ts.isClassDeclaration(node)) return;
    const parent = node.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
    );
    if (parent?.types.some((type) => /Controller$/u.test(type.expression.getText(tree))))
      report(
        file,
        'inherited-controllers',
        `${node.name?.text} extends a controller: routes are declared once and not subclassed.`,
      );
  });
}

/** Structural contracts, not a claim to prove arbitrary program equivalence. */
export function checkLibrarySharing(sources, tests = new Map()) {
  const errors = [];
  const report = (file, rule, message) => errors.push({ file, rule, message });
  // Browser adapters cannot grow a second pixel/crop/watermark implementation.
  for (const name of [
    'photo-editor-photon',
    'photo-editor-watermark',
    'photo-editor-model',
    'photo-editor-color-mixer',
  ]) {
    const file = `apps/web/src/components/media/photo-editor/${name}.ts`;
    const source = sources.get(file) ?? '';
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    if (
      tree.statements.length !== 1 ||
      !ts.isExportDeclaration(tree.statements[0]) ||
      tree.statements[0].moduleSpecifier?.text !== `@sekereagle/photo-render-core/${name}`
    )
      report(
        file,
        'shared-photo-render',
        'Browser and server must use the canonical photo-render-core implementation.',
      );
  }
  for (const file of requiredSources)
    if (!sources.has(file))
      report(
        file,
        'required-source',
        'Required source is missing; review architecture before moving it.',
      );
  const schema = sources.get(schemaFile);
  if (schema) checkSchema(schema, report);
  const trees = new Map();
  for (const [file, source] of sources) {
    if (!/\.tsx?$/.test(file)) continue;
    const tree = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    trees.set(file, tree);
    for (const error of tree.parseDiagnostics)
      report(file, 'parse-error', ts.flattenDiagnosticMessageText(error.messageText, ' '));
    checkRetiredPhotoLibrary(file, tree, report);
    checkRetiredClients(file, tree, report);
    checkDatabaseBatchBudget(file, tree, report);
    checkOperationsBackground(file, tree, report);
    if (file === weddingController || file === 'apps/api/src/app.module.ts')
      walk(tree, (node) => {
        const spec = dependency(node);
        if (
          (spec &&
            ts.isStringLiteral(spec) &&
            /(?:^|\/)(?:wedding-worker|sync|workflow|interview-v2|providers)$/.test(spec.text)) ||
          (ts.isCallExpression(node) && node.expression.getText(tree) === 'setInterval')
        )
          report(
            file,
            'wedding-process',
            'Wedding jobs and model transports belong in the independent worker.',
          );
      });
    checkInheritedControllers(file, tree, report);
    if (file.startsWith('apps/web/src/') || file.startsWith('packages/library-core/src/'))
      walk(tree, (node) => {
        const specifier = dependency(node);
        if (
          specifier &&
          ts.isStringLiteral(specifier) &&
          /(?:library-persistence|@prisma\/client)/.test(specifier.text)
        )
          report(
            file,
            'server-persistence-boundary',
            'Browser and pure library-core must not depend on database persistence.',
          );
      });
  }
  // Only the native-client rule reads tests; the rest describe shipped code.
  for (const file of requiredTests)
    if (!tests.has(file))
      report(
        file,
        'required-source',
        'Required test is missing; review architecture before moving it.',
      );
  for (const [file, source] of tests) {
    if (!/\.(?:[cm]?js|tsx?)$/.test(file)) continue;
    const kind = file.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : /\.[cm]js$/u.test(file)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
    for (const error of tree.parseDiagnostics)
      report(file, 'parse-error', ts.flattenDiagnosticMessageText(error.messageText, ' '));
    checkRetiredClients(file, tree, report);
  }
  return [...errors, ...checkRuntimeBoundaries(sources, trees)];
}
