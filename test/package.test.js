import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The published identity, pinned so a rename or a version bump cannot drift between package.json,
// the server's self-description, the registry manifest and the public README.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(root, f), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('the package is poker-cortex-mcp with its binary of the same name', () => {
  assert.equal(pkg.name, 'poker-cortex-mcp');
  assert.deepEqual(pkg.bin, { 'poker-cortex-mcp': 'dist/server.js' });
  assert.equal(pkg.license, 'MIT');
  assert.ok(pkg.keywords.includes('poker-mcp') && pkg.keywords.includes('solver-mcp') && pkg.keywords.includes('poker-ai'));
  assert.ok(pkg.files.includes('README.md') && pkg.files.includes('LICENSE'));
});

test('the server, the registry manifest and the lock carry the package version', () => {
  const server = read('src/server.ts');
  assert.match(server, /name: 'poker-cortex-mcp', version: VERSION/);
  assert.ok(read('src/cortex-client.ts').includes(`export const VERSION = '${pkg.version}'`), 'the client names the package version');
  const manifest = JSON.parse(read('server.json'));
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.packages[0].identifier, pkg.name);
  assert.equal(manifest.packages[0].version, pkg.version);
  assert.equal(manifest.name, pkg.mcpName);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});

test('the README sends readers to PokerCortex with a tagged link and the npx install', () => {
  const readme = read('README.md');
  assert.match(readme, /https:\/\/poker-cortex\.com\/get-cortex-api\?utm_source=github&utm_medium=readme&utm_campaign=mcp/);
  assert.match(readme, /npx -y poker-cortex-mcp/);
  assert.doesNotMatch(readme, /localhost:\d+/, "the public README never names a local host");
  assert.doesNotMatch(readme, /cxa_[A-Za-z0-9_-]{8,}/);
});

test('the changelog starts with the package version', () => {
  assert.match(read('CHANGELOG.md'), new RegExp(`## ${pkg.version.replace(/\\./g, '\\\\.')} - \\d{4}-\\d{2}-\\d{2}`));
});

test('every registered tool is in the README table and the count is what the texts say', () => {
  const server = read('src/server.ts');
  // The two preflop solver beta tools are in the source but switched off (ServerOptions.preflopBeta): no README row yet.
  const tools = [...server.matchAll(/registerTool\('([a-z_]+)'/g)].map((m) => m[1])
    .filter((n) => n !== 'solve_preflop' && n !== 'check_preflop_solve');
  assert.equal(tools.length, 25, 'the public texts say twenty-five');
  assert.equal(new Set(tools).size, tools.length);
  const readme = read('README.md');
  for (const t of tools) assert.match(readme, new RegExp('\\| `' + t + '` \\|'), `${t} has a README row`);
  assert.doesNotMatch(readme, /solve_preflop|check_preflop_solve/, 'the beta tools are not announced yet');
  assert.match(readme, /Twenty-two of the twenty-five tools/);
  assert.match(server, /Twenty-five tools/);
});

// What every session pays before its first call: the tool list and the instructions. 0.8.0 sent 35 KB of tools;
// the merge to 21 tools brought it to 22 KB, and the parameters that save calls (row selection, the formation
// query, the line, the catalog filters) put 3 KB back. The ceilings sit a little above today's size, so a
// description that grows back shows up here. 0.14.0 added the skills tool (22 tools) and the study-only line of the
// instructions, and raised the ceilings for them: the tool list from 25,500 to 26,100, the instructions from 2,600 to 2,800.
// 0.16.0 added check_setup (23 tools): the tool list from 26,100 to 26,700.
// 0.17.0 added the first-contact line: the instructions from 2,800 to 3,100.
// 0.18.0 added welcome (24 tools): the tool list from 26,700 to 27,200.
// 0.21.0 added locks, scope and lockFrom to solve_custom and lockFrom to lock_and_solve: the tool list from 27,200 to 28,800.
// 1.1.0 added group_combos (25 tools), whose groupBy lists every feature with its values: the tool list from 28,800 to 31,800.
// The preflop solver beta added solve_preflop (eleven game parameters) and check_preflop_solve (27 tools): from 31,800 to 34,100.
// The re-raise lists of solve_custom (USERFEATRE-21, two size arrays): from 34,100 to 34,400.
async function listed(options) {
  const { buildServer } = await import('../dist/server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer({}, options);
  const client = new Client({ name: 'budget', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  const instructions = client.getInstructions() ?? '';
  await client.close();
  return { tools, instructions };
}

test('the tool list and the instructions stay inside their size budget', async () => {
  const { tools, instructions } = await listed();
  assert.equal(tools.length, 25);
  const size = JSON.stringify(tools).length;
  assert.ok(size <= 34_400, `the tool list is ${size} characters; the budget is 34,400`);
  assert.ok(instructions.length > 0 && instructions.length <= 3_100, `the instructions are ${instructions.length} characters; the budget is 3,100`);
  for (const t of tools) {
    assert.ok(t.description.length <= 450, `${t.name}: the description is ${t.description.length} characters; keep it under 450`);
    for (const word of ['view', 'fields', 'hands', 'format'])
      if (t.inputSchema.properties[word]) assert.ok(t.inputSchema.properties[word].description, `${t.name}.${word} explains itself without the instructions`);
  }
});

test('a read-only server leaves out the three tools that can spend', async () => {
  const { tools } = await listed({ readOnly: true });
  const names = tools.map((t) => t.name);
  assert.equal(names.length, 22);
  for (const spending of ['solve_board', 'solve_custom', 'lock_and_solve']) assert.ok(!names.includes(spending), `${spending} is hidden`);
  assert.ok(names.includes('check_solve') && names.includes('read_postflop_nodes'));
});

test('the preflop solver beta tools are off until the beta is released, and still fit the budget when on', async () => {
  const off = (await listed()).tools.map((t) => t.name);
  assert.ok(!off.includes('solve_preflop') && !off.includes('check_preflop_solve'));

  const on = (await listed({ preflopBeta: true })).tools;
  assert.equal(on.length, 27);
  assert.ok(JSON.stringify(on).length <= 34_400);
  const readOnly = (await listed({ preflopBeta: true, readOnly: true })).tools.map((t) => t.name);
  assert.equal(readOnly.length, 23);
  assert.ok(readOnly.includes('check_preflop_solve') && !readOnly.includes('solve_preflop'));
});

// ---- the session start (0.17.0 instructions and prompt, 0.18.0 welcome)

test('the instructions tell the agent to call welcome, and the get_started prompt asks for the same', async () => {
  const { buildServer, GET_STARTED } = await import('../dist/server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer({});
  const client = new Client({ name: 'first', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);

  assert.match(client.getInstructions(), /Start: call welcome once when a session starts.*`welcome` block.*Never start a solve as part of a greeting\./);
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ['get_started']);
  const prompt = await client.getPrompt({ name: 'get_started' });
  assert.equal(prompt.messages[0].content.text, GET_STARTED);
  assert.match(GET_STARTED, /welcome tool/);
  assert.match(GET_STARTED, /check_capacity/);
  assert.match(GET_STARTED, /Do not start a solve/);
  await client.close();
});
