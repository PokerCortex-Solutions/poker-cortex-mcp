import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { INSTALLED_AS_EXTENSION } from '../dist/doctor.js';
import { ENTRY_POINT, HOST_PLACEHOLDER, buildManifest, firstSentence, stageBundle } from '../scripts/pack-mcpb.mjs';

// The Claude Desktop extension (.mcpb): what the pack script stages, before Anthropic's CLI validates and zips it.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

test('the staged bundle is the built server, a manifest for the host, and an icon', async () => {
  const stageDir = mkdtempSync(path.join(os.tmpdir(), 'cortex-mcpb-'));
  try {
    const manifest = await stageBundle({ host: 'https://cortex.example/', stageDir });
    assert.deepEqual(JSON.parse(readFileSync(path.join(stageDir, 'manifest.json'), 'utf8')), manifest);
    assert.ok(existsSync(path.join(stageDir, manifest.icon)));
    assert.deepEqual(readFileSync(path.join(stageDir, ENTRY_POINT)), readFileSync(path.join(root, 'standalone', 'poker-cortex-mcp.mjs')));

    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.server.type, 'node');
    assert.equal(manifest.server.entry_point, ENTRY_POINT);
    assert.deepEqual(manifest.server.mcp_config.args, ['${__dirname}/' + ENTRY_POINT]);
    assert.deepEqual(manifest.server.mcp_config.env, {
      CORTEX_BASE_URL: 'https://cortex.example',
      CORTEX_API_TOKEN: '${user_config.api_token}',
      CORTEX_READ_ONLY: '${user_config.read_only}',
      CORTEX_INSTALLED_AS: INSTALLED_AS_EXTENSION,
    });
    assert.deepEqual(manifest.privacy_policies, ['https://cortex.example/legal?tab=privacy']);

    // Every tool the server registers, each with a line of description.
    const registered = [...readFileSync(path.join(root, 'src', 'server.ts'), 'utf8').matchAll(/registerTool\('([a-z_]+)'/g)].map((m) => m[1]);
    // The two preflop solver beta tools are in the source but switched off (ServerOptions.preflopBeta).
    const live = registered.filter((n) => n !== 'solve_preflop' && n !== 'check_preflop_solve');
    assert.deepEqual(manifest.tools.map((t) => t.name).sort(), live.sort());
    for (const t of manifest.tools) assert.match(t.description, /\S.*\.$/, `${t.name} has a sentence`);
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
});

test('the build leaves a manifest template in the package, with a placeholder where the host goes', () => {
  // `npm test` builds first, so the file is the one this build wrote.
  const template = JSON.parse(readFileSync(path.join(root, 'mcpb', 'manifest.json'), 'utf8'));
  assert.equal(template.version, pkg.version);
  assert.equal(template.server.mcp_config.env.CORTEX_BASE_URL, HOST_PLACEHOLDER);
  assert.equal(template.homepage, `${HOST_PLACEHOLDER}/get-cortex-api`);
  assert.deepEqual(template.privacy_policies, [`${HOST_PLACEHOLDER}/legal?tab=privacy`]);
  assert.equal(template.tools.length, 25);
  assert.ok(pkg.files.includes('mcpb'), 'the template and the icon travel in the npm package');
  assert.match(pkg.scripts.build, /pack-mcpb\.mjs --template$/);
});

test('the token is asked for at install, kept secret, and never inside the bundle', () => {
  const manifest = buildManifest({ version: '1.2.3', host: 'https://cortex.example', tools: [] });
  assert.equal(manifest.user_config.api_token.sensitive, true);
  assert.equal(manifest.user_config.api_token.required, true);
  assert.equal(manifest.user_config.read_only.default, false);
  const text = JSON.stringify(manifest);
  assert.doesNotMatch(text, /cxa_[A-Za-z0-9_-]{8,}/);
  assert.doesNotMatch(text, /[–—]/, 'hyphens only in what the user reads');
});

test('a tool is described by its first sentence; a full stop in brackets or quotes does not end it', () => {
  assert.equal(firstSentence('One sim: its root node (first seat to act). Call it after list_sims.'), 'One sim: its root node (first seat to act).');
  assert.equal(firstSentence('The range string ("AhKh: 0.907. more"), for pasting. Then more.'), 'The range string ("AhKh: 0.907. more"), for pasting.');
  assert.equal(firstSentence('No full stop'), 'No full stop');
});
