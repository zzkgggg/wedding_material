import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { LibraryAgentQueryDto, SubmitLibraryAgentRequestDto } from './library-agent.dto';

/** The API validates what plainToInstance produced, so this is the shape a real query string arrives in. */
const problems = (instance: object) =>
  validate(instance, { whitelist: true, forbidNonWhitelisted: true }).then((errors) => {
    const messages: string[] = [];
    const collect = (list: typeof errors) => {
      for (const error of list) {
        messages.push(...Object.values(error.constraints ?? {}));
        collect(error.children ?? []);
      }
    };
    collect(errors);
    return messages;
  });

test('a page size from the query string is read as a number, not rejected as text', async () => {
  const query = plainToInstance(LibraryAgentQueryDto, { limit: '2', after: randomUUID() });
  assert.equal(query.limit, 2);
  assert.deepEqual(await problems(query), []);
});

test('page sizes outside the bounded range and unknown query parameters are rejected', async () => {
  for (const limit of ['0', '201', '2.5']) {
    const query = plainToInstance(LibraryAgentQueryDto, { limit });
    assert.ok((await problems(query)).length > 0, `limit ${limit}`);
  }
  const unknown = plainToInstance(LibraryAgentQueryDto, { offset: '10' });
  assert.ok((await problems(unknown)).some((message) => /offset/.test(message)));
});

test('a request with an unknown property or a non-object value never reaches the service', async () => {
  const extra = plainToInstance(SubmitLibraryAgentRequestDto, {
    kind: 'set_rating',
    title: 'Tidy',
    ownerId: 'someone-else',
    items: [],
  });
  assert.ok((await problems(extra)).some((message) => /ownerId/.test(message)));
  const arrayValue = plainToInstance(SubmitLibraryAgentRequestDto, {
    kind: 'set_rating',
    title: 'Tidy',
    items: [{ assetId: randomUUID(), value: [1, 2] }],
  });
  assert.ok((await problems(arrayValue)).some((message) => /value/.test(message)));
});
