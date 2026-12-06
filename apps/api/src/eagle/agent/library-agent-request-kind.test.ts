import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LibraryAgentRequestKindRegistry,
  type LibraryAgentRequestKind,
} from './library-agent-request-kind';

const kind = (name: string): LibraryAgentRequestKind => ({
  kind: name,
  label: `Kind ${name}`,
  validate: () => undefined,
  apply: async () => undefined,
});

test('a registered kind can be found and listed; nothing is built in', () => {
  const registry = new LibraryAgentRequestKindRegistry();
  assert.deepEqual(registry.list(), []);
  assert.equal(registry.find('set_rating'), undefined);
  registry.register(kind('set_rating'));
  assert.equal(registry.find('set_rating')?.label, 'Kind set_rating');
  assert.deepEqual(
    registry.list().map((entry) => entry.kind),
    ['set_rating'],
  );
});

test('a kind name that the database would reject fails at registration', () => {
  const registry = new LibraryAgentRequestKindRegistry();
  for (const name of ['Set_Rating', '1rating', 'a-b', '', 'x'.repeat(65), '中文'])
    assert.throws(() => registry.register(kind(name)), /Invalid library agent request kind/);
  assert.throws(
    () => registry.register({ ...kind('blank_label'), label: '  ' }),
    /Invalid library agent request kind/,
  );
  assert.deepEqual(registry.list(), []);
});

test('registering the same kind twice is a programming error, not a silent override', () => {
  const registry = new LibraryAgentRequestKindRegistry();
  registry.register(kind('set_rating'));
  assert.throws(
    () => registry.register({ ...kind('set_rating'), label: 'Other' }),
    /Duplicate library agent request kind/,
  );
  assert.equal(registry.find('set_rating')?.label, 'Kind set_rating');
});
