import test from 'node:test';
import assert from 'node:assert/strict';
import { shapeWelcome, welcomeUrl, WelcomeCarrier } from '../dist/welcome.js';
import { buildServer } from '../dist/server.js';
import { CortexApiError } from '../dist/cortex-client.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const skill = { name: 'spot-review', title: 'Spot review', summary: 'Compare a played hand with the solver.', revision: 3, changedAtUtc: '2026-11-27T10:00:00+00:00' };
const first = { greet: 'first', daysAway: null, skills: [skill], say: 'Welcome them.' };
const quiet = { greet: null, daysAway: null, skills: [skill], say: 'No greeting is due.' };

test('the welcome is shaped for an agent: whether to greet, what to do, what to offer', () => {
  assert.equal(welcomeUrl, '/api/agent/v1/welcome');
  assert.deepEqual(shapeWelcome({ ...first, greet: 'returning', daysAway: 21 }), {
    greet: 'returning', daysAway: 21, do: 'Welcome them.',
    try: [{ name: 'spot-review', title: 'Spot review', summary: 'Compare a played hand with the solver.' }],
    next: 'skills(name) returns the steps of one of these',
  });
  assert.deepEqual(shapeWelcome({ ...quiet, skills: [] }), { greet: 'no', do: 'No greeting is due.' });
});

// A server over a fake host: every read answers the skills list, the welcome call answers `welcome` (a value, or a function that throws).
async function session(welcome, options) {
  const calls = [];
  const fake = {
    get: async (url) => { calls.push('GET ' + url); return { skills: [skill] }; },
    post: async (url) => { calls.push('POST ' + url); return { status: 200, data: typeof welcome === 'function' ? await welcome() : welcome }; },
  };
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer(fake, options);
  const client = new Client({ name: 'welcome', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  return { call, calls, close: () => client.close() };
}

const posts = (calls) => calls.filter((c) => c === 'POST ' + welcomeUrl).length;

test('a greeting that is due rides on the first tool result, once, whatever was asked', async () => {
  const s = await session(first);
  const one = await s.call('skills');
  assert.equal(one.content.length, 2, 'the answer, then the note');
  assert.ok(!('welcome' in JSON.parse(one.content[0].text)), 'the answer itself is unchanged');
  const note = JSON.parse(one.content[1].text);
  assert.equal(note.welcome.greet, 'first');
  assert.equal(note.welcome.try[0].name, 'spot-review');

  const two = await s.call('skills');
  assert.equal(two.content.length, 1, 'one note per process');
  assert.equal(posts(s.calls), 1, 'one welcome call per process');
  await s.close();
});

test('no greeting due: the results carry nothing, and the host is asked once', async () => {
  const s = await session(quiet);
  assert.equal((await s.call('skills')).content.length, 1);
  assert.equal((await s.call('skills')).content.length, 1);
  assert.equal(posts(s.calls), 1);
  await s.close();
});

test('the welcome tool answers itself and counts as the visit: no note follows', async () => {
  const s = await session(first);
  const asked = await s.call('welcome');
  assert.equal(asked.content.length, 1);
  assert.deepEqual(JSON.parse(asked.content[0].text).greet, 'first');
  assert.equal((await s.call('skills')).content.length, 1);
  assert.equal(posts(s.calls), 1);
  await s.close();
});

test('a host without the route: the tools work as before and the welcome tool says there is none', async () => {
  const s = await session(() => { throw new CortexApiError(404, '', welcomeUrl); });
  const one = await s.call('skills');
  assert.ok(!one.isError);
  assert.equal(one.content.length, 1);
  const asked = await s.call('welcome');
  assert.ok(!asked.isError);
  assert.equal(JSON.parse(asked.content[0].text).greet, 'no');
  await s.close();
});

test('a slow welcome call does not hold the first answer; the note rides on a later one', async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const carrier = new WelcomeCarrier(async () => { await sleep(80); return first; }, 10);
  const result = { content: [{ type: 'text', text: '{}' }] };
  carrier.begin();
  assert.equal((await carrier.attach(result)).content.length, 1, 'not ready after the wait: the answer goes out alone');
  await sleep(120);
  assert.equal((await carrier.attach({ isError: true, content: [{ type: 'text', text: 'x' }] })).content.length, 1, 'never on an error');
  assert.equal((await carrier.attach(result)).content.length, 2);
  assert.equal((await carrier.attach(result)).content.length, 1);
});
