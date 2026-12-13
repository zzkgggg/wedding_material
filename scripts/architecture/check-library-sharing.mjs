import { fileURLToPath } from 'node:url';
import { checkLibrarySharing, readLibrarySources, readLibraryTests } from './library-sharing.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const errors = checkLibrarySharing(readLibrarySources(root), readLibraryTests(root));
for (const error of errors)
  process.stderr.write(`${error.file} [${error.rule}] ${error.message}\n`);
if (errors.length) process.exitCode = 1;
else process.stdout.write('Library sharing architecture gate passed.\n');
