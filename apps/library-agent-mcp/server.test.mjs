import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createLibraryAgentServer, validateLocalBase } from './server.mjs';

const assetId = '00000000-0000-4000-8000-000000000001';
const requestId = '00000000-0000-4000-8000-000000000002';
const toolNames = [
  'library_instructions',
  'library_kinds',
  'library_list',
  'library_preview',
  'library_request_history',
  'library_request_submit',
];
const json = (value) =>
  new globalThis.Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json' },
  });
async function connect(response = () => json({ items: [] })) {
  const calls = [];
  const server = createLibraryAgentServer({
    baseUrl: 'http://127.0.0.1:3000',
    token: 'test-only',
    fetch: async (url, init) => {
      calls.push({ url, init });
      return response(url, init);
    },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await server.connect(a);
  await client.connect(b);
  return {
    calls,
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

test('MCP refuses non-loopback endpoints and URL credentials', () => {
  for (const url of [
    'https://example.org',
    'http://192.168.31.89',
    'http://user:secret@127.0.0.1:3000',
    'http://127.0.0.1:8180/api',
  ])
    assert.throws(() => validateLocalBase(url));
  assert.equal(validateLocalBase('http://127.0.0.1:57894'), 'http://127.0.0.1:57894');
  assert.throws(() => createLibraryAgentServer({ baseUrl: 'http://127.0.0.1:3000', token: '' }));
  assert.throws(() =>
    createLibraryAgentServer({ baseUrl: 'http://127.0.0.1:3000', token: 'a\r\nb' }),
  );
});

test('discovery exposes reads and one proposal tool, never a human decision', async () => {
  const { client, close } = await connect();
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), toolNames);
    assert.ok(
      tools.every(
        (tool) =>
          !/(?:^|_)(delete|trash|apply|accept|approve|undo|cancel|review|send|sql)(?:_|$)/i.test(
            tool.name,
          ),
      ),
    );
    for (const tool of tools) {
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.annotations.readOnlyHint, tool.name !== 'library_request_submit');
      assert.equal(tool.annotations.idempotentHint, tool.name !== 'library_request_submit');
    }
  } finally {
    await close();
  }
});

test('reads use fixed material agent paths with the PAT and drop no owner field', async () => {
  const { calls, client, close } = await connect();
  try {
    for (const [name, args, suffix, method] of [
      ['library_kinds', {}, '/api/eagle/agent/kinds', 'GET'],
      ['library_instructions', {}, '/api/eagle/agent/instructions', 'GET'],
      ['library_list', { limit: 20 }, '/api/eagle/agent/assets?limit=20', 'GET'],
      [
        'library_list',
        { after: assetId },
        `/api/eagle/agent/assets?after=${assetId}&limit=50`,
        'GET',
      ],
      [
        'library_request_history',
        { requestId, after: assetId, limit: 20 },
        `/api/eagle/agent/requests/${requestId}/history?after=${assetId}&limit=20`,
        'GET',
      ],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, undefined, name);
      const call = calls.at(-1);
      assert.ok(call.url.endsWith(suffix), `${call.url} should end with ${suffix}`);
      assert.equal(call.init.method, method);
      assert.equal(call.init.body, undefined);
      assert.equal(call.init.headers.authorization, 'Bearer test-only');
      assert.equal(call.init.redirect, 'error');
    }
    // Neither an owner, a mode, a decision nor a time range exists on the material agent API.
    for (const [name, args] of [
      ['library_list', { limit: 20, ownerId: 'other' }],
      ['library_list', { libraryMode: 'PHOTO' }],
      ['library_list', { from: '2026-01-01T00:00:00Z' }],
      ['library_request_history', { requestId, action: 'ACCEPT' }],
    ]) {
      const before = calls.length;
      assert.equal((await client.callTool({ name, arguments: args })).isError, true);
      assert.equal(calls.length, before);
    }
    assert.equal(
      (await client.callTool({ name: 'library_list', arguments: { limit: 201 } })).isError,
      true,
    );
  } finally {
    await close();
  }
});

test('submit posts exactly the request, adds no per-request item cap and rejects decisions', async () => {
  const { calls, client, close } = await connect(() => json({ id: requestId, status: 'OPEN' }));
  const request = {
    kind: 'archive_duplicates',
    title: 'Archive the duplicates I listed',
    rationale: 'Each pair was compared in the previews.',
    items: [
      {
        assetId,
        value: { folder: 'archive/2026', options: { keepOriginal: true } },
        rationale: 'Same capture as the previous asset.',
      },
      {
        assetId: requestId,
        value: {},
      },
    ],
  };
  try {
    const result = await client.callTool({ name: 'library_request_submit', arguments: request });
    assert.equal(result.isError, undefined);
    assert.deepEqual(
      { url: calls[0].url, method: calls[0].init.method, body: JSON.parse(calls[0].init.body) },
      {
        url: 'http://127.0.0.1:3000/api/eagle/agent/requests',
        method: 'POST',
        body: request,
      },
    );
    assert.equal(calls[0].init.headers['content-type'], 'application/json');
    assert.equal(JSON.parse(result.content[0].text).status, 'OPEN');
    // The API body budget is the only bound; the tool never splits or caps a scope itself.
    const large = {
      kind: 'archive_duplicates',
      title: 'Large scope',
      items: Array.from({ length: 1000 }, (_, index) => ({
        assetId: index === 0 ? assetId : requestId,
        value: {},
      })),
    };
    assert.equal(
      (await client.callTool({ name: 'library_request_submit', arguments: large })).isError,
      undefined,
    );
    assert.equal(JSON.parse(calls[1].init.body).items.length, 1000);
    for (const change of [
      { action: 'ACCEPT' },
      { ownerId: 'other' },
      { status: 'APPROVED' },
      { requestId },
      { kind: 'CITY SEND' },
      { items: [] },
      { items: [{ assetId, value: {}, decision: 'ACCEPT' }] },
      { items: [{ assetId: 'not-a-uuid', value: {} }] },
    ]) {
      const before = calls.length;
      assert.equal(
        (
          await client.callTool({
            name: 'library_request_submit',
            arguments: { ...request, ...change },
          })
        ).isError,
        true,
        JSON.stringify(change),
      );
      assert.equal(calls.length, before);
    }
  } finally {
    await close();
  }
});

test('a failed API call reports the status and never leaks the response body', async () => {
  const { client, close } = await connect(
    () => new globalThis.Response('secret-body', { status: 403 }),
  );
  try {
    const result = await client.callTool({ name: 'library_kinds', arguments: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /403/u);
    assert.ok(!JSON.stringify(result).includes('secret-body'));
  } finally {
    await close();
  }
});

test('preview transport returns bounded image blocks and rejects oversize, unexpected type and HTTP errors', async () => {
  const cases = [
    () => new globalThis.Response('image', { headers: { 'content-type': 'image/webp' } }),
    () => new globalThis.Response('not an image', { headers: { 'content-type': 'text/plain' } }),
    () =>
      new globalThis.Response('x', {
        headers: { 'content-type': 'image/webp', 'content-length': '2097152' },
      }),
    () =>
      new globalThis.Response('x'.repeat(1048577), { headers: { 'content-type': 'image/webp' } }),
    () => new globalThis.Response('secret-body', { status: 403 }),
    () => new globalThis.Response(null),
  ];
  for (const [index, response] of cases.entries()) {
    const { calls, client, close } = await connect(response);
    try {
      const result = await client.callTool({ name: 'library_preview', arguments: { assetId } });
      assert.ok(calls[0].url.endsWith(`/api/eagle/agent/assets/${assetId}/preview`));
      assert.equal(calls[0].init.method, 'GET');
      if (index === 0) {
        assert.equal(result.content[0].type, 'image');
        assert.equal(result.content[0].mimeType, 'image/webp');
      } else {
        assert.equal(result.isError, true);
        assert.ok(!JSON.stringify(result).includes('secret-body'));
      }
    } finally {
      await close();
    }
  }
});

test('stdio entry point completes a real client handshake without starting or connecting to any runtime', async () => {
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [new URL('./main.mjs', import.meta.url).pathname],
    env: { SEKEREAGLE_AGENT_URL: 'http://127.0.0.1:9', SEKEREAGLE_AGENT_PAT: 'test-only' },
  });
  const client = new Client({ name: 'stdio-test', version: '1' });
  try {
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name).sort(), toolNames);
  } finally {
    await client.close();
  }
});
