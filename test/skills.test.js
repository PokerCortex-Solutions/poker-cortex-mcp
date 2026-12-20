import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_SKILLS, shapeSkill, shapeSkills, skillUrl, skillsUrl } from '../dist/skills.js';
import { buildServer } from '../dist/server.js';
import { CortexApiError } from '../dist/cortex-client.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const summary = { name: 'spot-review', title: 'Spot review', summary: 'Compare a played hand with the solver.', revision: 3, changedAtUtc: '2026-11-27T10:00:00+00:00' };

test('skill URLs map onto the agent routes, names in lower case', () => {
  assert.equal(skillsUrl, '/api/agent/v1/skills');
  assert.equal(skillUrl(' Spot-Review '), '/api/agent/v1/skills/spot-review');
  assert.equal(skillUrl('a b'), '/api/agent/v1/skills/a%20b');
});

test('the list names each skill and says how to get its steps; an empty list says there are none', () => {
  const out = shapeSkills({ skills: [summary] });
  assert.deepEqual(out, {
    count: 1,
    skills: [{ name: 'spot-review', title: 'Spot review', summary: 'Compare a played hand with the solver.' }],
    next: 'skills(name) returns the steps of one skill',
  });
  assert.equal(shapeSkills({ skills: [] }), NO_SKILLS);
});

test('one skill carries its steps as `follow`, with the revision and the day it changed', () => {
  assert.deepEqual(shapeSkill({ ...summary, body: '# Spot review\n\n1. Find the sim.' }), {
    name: 'spot-review', title: 'Spot review', revision: 3, changed: '2026-11-27', follow: '# Spot review\n\n1. Find the sim.',
  });
});

async function call(get, args) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer({ get });
  const client = new Client({ name: 'skills', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const result = await client.callTool({ name: 'skills', arguments: args });
  await client.close();
  return result;
}

test('the tool lists without a name and reads one skill with a name', async () => {
  const asked = [];
  const get = async (url) => { asked.push(url); return url === skillsUrl ? { skills: [summary] } : { ...summary, body: 'steps' }; };
  const list = JSON.parse((await call(get, {})).content[0].text);
  assert.equal(list.count, 1);
  const one = JSON.parse((await call(get, { name: 'Spot-Review' })).content[0].text);
  assert.equal(one.follow, 'steps');
  assert.deepEqual(asked, ['/api/agent/v1/skills', '/api/agent/v1/skills/spot-review']);
});

test('a host without the route answers "no skills"; an unknown name says so and points at the list', async () => {
  const older = await call(async (url) => { throw new CortexApiError(404, '', url); }, {});
  assert.ok(!older.isError);
  assert.deepEqual(JSON.parse(older.content[0].text), NO_SKILLS);

  const unknown = await call(async (url) => { throw new CortexApiError(404, '{"reason":"skill"}', url); }, { name: 'nope' });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /no skill named "nope".*without a name/);
});
