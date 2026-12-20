import test from 'node:test';
import assert from 'node:assert/strict';
import { lowCreditNote, shapeCapacity, meUrl, LowCreditCarrier } from '../dist/capacity.js';
import { buildServer } from '../dist/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const me = (credits) => ({
  user: { id: 'u', name: 'ann', tier: 'ultimate' },
  token: { id: 't', name: 'claude', handle: 'abcd', scopes: ['read', 'solve'], unmetered: false, createdAtUtc: '2026-12-01T00:00:00+00:00', lastUsedAtUtc: null },
  credits: { allowance: 5000, used: 4800, purchased: 0, remaining: 200, resetsAtUtc: '2026-12-31T00:00:00+00:00', enforced: true, purchaseUrl: 'https://example.test/preferences?tab=api', lowBelow: 250, ...credits },
  limits: { solveBurst: 5, solveRefillMinutes: 10, readPerMinute: 120, inFlightCap: 2, inFlightNow: 0 },
  pools: null,
});

test('under the mark the note names what is left, the reset day and the top-up link, as a suggestion', () => {
  const note = lowCreditNote(me({}));
  assert.equal(note.credits.low, true);
  assert.equal(note.credits.remaining, 200);
  assert.equal(note.credits.resetsOn, '2026-12-31');
  assert.equal(note.credits.topUp, 'https://example.test/preferences?tab=api');
  assert.match(note.credits.say, /once.*200 solve credits.*2026-12-31.*top up here: https:\/\/example\.test.*do not press/);
});

test('no note at or above the mark, without a mark, with unlimited credits, or when nothing is left', () => {
  assert.equal(lowCreditNote(me({ remaining: 250 })), null, 'the mark itself is not low');
  assert.equal(lowCreditNote(me({ lowBelow: undefined })), null, 'a plan that cannot top up has no mark');
  assert.equal(lowCreditNote(me({ allowance: null, remaining: null })), null);
  assert.equal(lowCreditNote(me({ remaining: 0 })), null, 'an empty balance is the 402 stop\'s business');
});

test('without a shop the note has no link and does not mention a top-up', () => {
  const note = lowCreditNote(me({ purchaseUrl: undefined }));
  assert.ok(!('topUp' in note.credits));
  assert.doesNotMatch(note.credits.say, /top up/);
});

test('check_capacity says so in its advice when credits are under the mark', () => {
  assert.match(JSON.stringify(shapeCapacity(me({}))), /credits are running low \(under 250\).*top-up link https:\/\/example\.test/);
  assert.doesNotMatch(JSON.stringify(shapeCapacity(me({ remaining: 900 }))), /running low/);
});

test('the carrier tells once, never on an error, and stops reading the standing afterwards', async () => {
  let reads = 0;
  let remaining = 900;
  const carrier = new LowCreditCarrier(async () => { reads++; return me({ remaining }); });
  const ok = { content: [{ type: 'text', text: '{}' }] };
  assert.equal((await carrier.attach(ok)).content.length, 1, 'plenty left');
  remaining = 100;
  assert.equal((await carrier.attach({ isError: true, content: [{ type: 'text', text: 'x' }] })).content.length, 1);
  const told = await carrier.attach(ok);
  assert.equal(told.content.length, 2);
  assert.equal(JSON.parse(told.content[1].text).credits.remaining, 100);
  assert.equal((await carrier.attach(ok)).content.length, 1, 'once per process');
  assert.equal(reads, 2, 'an error result reads nothing, and nothing is read after the note');

  const broken = new LowCreditCarrier(async () => { throw new Error('down'); });
  assert.equal((await broken.attach(ok)).content.length, 1, 'a failed read changes nothing');
});

test('only the tools that can spend look at the standing', async () => {
  const asked = [];
  const fake = {
    get: async (url) => { asked.push(url); return url === meUrl ? me({}) : { skills: [] }; },
    post: async () => { throw new Error('no welcome on this host'); },
  };
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer(fake);
  const client = new Client({ name: 'low', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const read = await client.callTool({ name: 'skills', arguments: {} });
  assert.equal(read.content.length, 1);
  assert.ok(!asked.includes(meUrl), 'a read does not check the credits');
  // A spending tool that fails its own argument check answers an error: still no read of the standing.
  const refused = await client.callTool({ name: 'solve_board', arguments: { simId: 's', board: 'AsQc3d' } });
  assert.equal(refused.isError, true);
  assert.ok(!asked.includes(meUrl));
  await client.close();
});
