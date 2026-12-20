// Builds the Claude Desktop extension (an MCP bundle, .mcpb): the single-file server, a manifest and an icon,
// packed with Anthropic's own CLI so the manifest is validated by the tool that defines the format.
//
//   npm run mcpb                                  -> mcpb-out/poker-cortex-<version>.mcpb for https://poker-cortex.com
//   npm run mcpb -- --host https://other.host     -> the same bundle pointed at another PokerCortex host
//   node scripts/pack-mcpb.mjs --template         -> mcpb/manifest.json with {{BASE_URL}} for the host (part of `npm run build`)
//
// The template travels in the npm package beside the icon: a PokerCortex host takes both out of the tarball, puts
// its own address in and hands the bundle out, so every host's download talks to that host.
//
// The bundle carries no token: Claude Desktop asks for it at install, keeps it in the system's key store and
// hands it to the server as CORTEX_API_TOKEN. The host is fixed inside the bundle, so one file talks to one host.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

/** The CLI that validates and packs; pinned so a bundle is built the same way every time. */
export const MCPB_CLI = '@anthropic-ai/mcpb@2.1.2';
/** Where the server sits inside the bundle. `.mjs`, so Node reads it as a module with no package.json beside it. */
export const ENTRY_POINT = 'server/poker-cortex-mcp.mjs';
export const DEFAULT_HOST = 'https://poker-cortex.com';
/** What stands for the host in the manifest template; the host that hands the bundle out replaces it with its own address. */
export const HOST_PLACEHOLDER = '{{BASE_URL}}';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The first sentence of a tool's description: what the extension's page in Claude Desktop shows per tool.
 * A full stop inside brackets or quotes does not end it.
 */
export function firstSentence(description) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < description.length; i++) {
    const c = description[i];
    if (c === '"') quoted = !quoted;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === '.' && depth === 0 && !quoted && (i + 1 === description.length || description[i + 1] === ' ')) return description.slice(0, i + 1);
  }
  return description.trim();
}

/** The manifest for one host. `tools` is what the server lists: [{ name, description }]. */
export function buildManifest({ version, host, tools }) {
  const base = host.replace(/\/+$/, '');
  return {
    manifest_version: '0.3',
    name: 'poker-cortex',
    display_name: 'PokerCortex',
    version,
    description: 'GTO solver data for Claude: read presolved preflop and postflop solutions, solve boards with your own sizes and ranges, lock nodes and re-solve.',
    long_description: 'PokerCortex gives Claude a poker solver to study with. Claude reads the presolved library, walks preflop and postflop trees, solves boards with your sizes and ranges, locks nodes and solves again, and links every answer to the node in the PokerCortex viewer.\n\nYou need a PokerCortex account with API access and a personal token. Create the token on PokerCortex under Preferences, API access, and paste it when Claude asks for it.\n\nFor study away from the table only.',
    author: { name: 'PokerCortex', url: 'https://poker-cortex.com' },
    homepage: `${base}/get-cortex-api`,
    documentation: `${base}/preferences/api-setup`,
    icon: 'icon.png',
    server: {
      type: 'node',
      entry_point: ENTRY_POINT,
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/' + ENTRY_POINT],
        env: {
          CORTEX_BASE_URL: base,
          CORTEX_API_TOKEN: '${user_config.api_token}',
          CORTEX_READ_ONLY: '${user_config.read_only}',
          // Tells the server's self-test to name the extension's settings in its advice (src/doctor.ts).
          CORTEX_INSTALLED_AS: 'claude-desktop-extension',
        },
      },
    },
    tools: tools.map((t) => ({ name: t.name, description: firstSentence(t.description) })),
    keywords: ['poker', 'gto', 'solver', 'pokercortex'],
    license: 'MIT',
    privacy_policies: [`${base}/legal?tab=privacy`],
    compatibility: { runtimes: { node: '>=20.0.0' } },
    user_config: {
      api_token: {
        type: 'string',
        title: 'PokerCortex API token',
        description: 'Your personal token from PokerCortex: Preferences, API access. It starts with cxa_.',
        sensitive: true,
        required: true,
      },
      read_only: {
        type: 'boolean',
        title: 'Read only',
        description: 'Never start a solve, so no credits are spent. Reading the library and your own solves still works.',
        default: false,
        required: false,
      },
    },
  };
}

/** The tools the built single-file server lists. It starts without a token (in its setup-problem state) and still lists them. */
export async function listServerTools(serverFile) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverFile], env: { PATH: process.env.PATH ?? '' }, stderr: 'ignore' });
  const client = new Client({ name: 'pack-mcpb', version: '0.0.0' });
  await client.connect(transport);
  try {
    return (await client.listTools()).tools.map((t) => ({ name: t.name, description: t.description ?? '' }));
  } finally {
    await client.close();
  }
}

/** Writes the bundle's folder (manifest, server, icon) and returns the manifest. */
export async function stageBundle({ host, stageDir }) {
  const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const serverFile = path.join(root, 'standalone', 'poker-cortex-mcp.mjs');
  const manifest = buildManifest({ version, host, tools: await listServerTools(serverFile) });
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(path.join(stageDir, path.dirname(ENTRY_POINT)), { recursive: true });
  copyFileSync(serverFile, path.join(stageDir, ENTRY_POINT));
  copyFileSync(path.join(root, 'mcpb', 'icon.png'), path.join(stageDir, 'icon.png'));
  writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

/** Writes mcpb/manifest.json: the manifest with HOST_PLACEHOLDER where the host goes. */
export async function writeTemplate(file = path.join(root, 'mcpb', 'manifest.json')) {
  const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const tools = await listServerTools(path.join(root, 'standalone', 'poker-cortex-mcp.mjs'));
  const manifest = buildManifest({ version, host: HOST_PLACEHOLDER, tools });
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

async function main() {
  if (process.argv.includes('--template')) {
    await writeTemplate();
    return;
  }
  const at = process.argv.indexOf('--host');
  const host = at > 0 ? process.argv[at + 1] : DEFAULT_HOST;
  if (!host || !/^https?:\/\//.test(host)) throw new Error(`--host needs a URL like ${DEFAULT_HOST}`);
  const outDir = path.join(root, 'mcpb-out');
  const stageDir = path.join(outDir, 'bundle');
  const manifest = await stageBundle({ host, stageDir });
  const out = path.join(outDir, `poker-cortex-${manifest.version}.mcpb`);
  const cli = (...args) => execFileSync('npx', ['-y', MCPB_CLI, ...args], { stdio: 'inherit', shell: process.platform === 'win32' });
  cli('validate', path.join(stageDir, 'manifest.json'));
  cli('pack', stageDir, out);
  console.log(`\n${out}\nhost: ${manifest.server.mcp_config.env.CORTEX_BASE_URL}, ${manifest.tools.length} tools, version ${manifest.version}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
