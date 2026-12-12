import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLibraryScope, parseLibraryMode, libraryScopeKey, sameLibraryScope } from './index';

test('scope is material, with a frozen owner and mode', () => {
  const scope = createLibraryScope('owner-a');
  assert.deepEqual(scope, { ownerId: 'owner-a', libraryMode: 'MATERIAL' });
  assert.equal(Object.isFrozen(scope), true);
  assert.equal(sameLibraryScope(scope, createLibraryScope('owner-a')), true);
  assert.equal(sameLibraryScope(scope, createLibraryScope('owner-b')), false);
  assert.notEqual(
    libraryScopeKey(createLibraryScope('a')),
    libraryScopeKey(createLibraryScope('a:b')),
  );
});

test('invalid explicit modes fail closed rather than falling back to material', () => {
  for (const value of ['', 'photo', 'ALL', null, {}, []]) {
    assert.throws(() => parseLibraryMode(value));
  }
  assert.equal(parseLibraryMode(undefined), 'MATERIAL');
  assert.equal(parseLibraryMode('MATERIAL'), 'MATERIAL');
});

test('empty owner is rejected and incoming scope cannot be mutated', () => {
  assert.throws(() => createLibraryScope(''));
  const scope = createLibraryScope('owner-a');
  assert.throws(() => Object.assign(scope, { libraryMode: 'MATERIAL' }));
  assert.equal(scope.libraryMode, 'MATERIAL');
});
