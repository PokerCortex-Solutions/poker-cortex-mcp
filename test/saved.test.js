import test from 'node:test';
import assert from 'node:assert/strict';
import {
  savedRangesUrl, savedRangeUrl, presetsUrl, presetUrl, presetDefaultUrl, savedSolvesUrl, savedSolveUrl,
  shapeSavedRanges, shapeSavedRange, shapePresets, shapePreset, shapeSavedSolves, shapeSavedSolve,
} from '../dist/saved.js';

test('saved-item URLs map onto the agent routes', () => {
  assert.equal(savedRangesUrl, '/api/agent/v1/ranges');
  assert.equal(savedRangeUrl('r 1'), '/api/agent/v1/ranges/r%201');
  assert.equal(presetsUrl, '/api/agent/v1/size-presets');
  assert.equal(presetUrl('p1'), '/api/agent/v1/size-presets/p1');
  assert.equal(presetDefaultUrl('p1'), '/api/agent/v1/size-presets/p1/default');
  assert.equal(savedSolvesUrl, '/api/agent/v1/postflop/saved');
  assert.equal(savedSolveUrl('pin1'), '/api/agent/v1/postflop/saved/pin1');
});

test('the libraries come back lean: no prose, no empty fields, the pins as a table', () => {
  const ranges = shapeSavedRanges([{ id: 'r1', name: 'BTN 3bet call', notation: 'QQ+,AKs', position: 'BTN', potType: '3bet' }]);
  assert.equal(ranges.count, 1);
  assert.equal(ranges.ranges[0].name, 'BTN 3bet call');
  assert.equal(ranges.next, undefined);
  assert.deepEqual(shapeSavedRange({ id: 'r1', name: 'x', notation: 'AA', position: null, potType: null }), { id: 'r1', name: 'x', notation: 'AA' });

  const presets = shapePresets([{ id: 'p1', name: 'two bets', row: 'bets', sizes: [0.33, 0.75], street: 'flop', side: 'ip', isDefault: true }]);
  assert.deepEqual(presets.presets[0].sizes, [0.33, 0.75]);
  assert.equal(presets.presets[0].isDefault, true);
  assert.deepEqual(shapePreset({ id: 'p1', name: 'x', row: 'raises', sizes: [1], street: null, side: null, isDefault: false }), { id: 'p1', name: 'x', row: 'raises', sizes: [1] });

  const saved = shapeSavedSolves([{
    pinId: 'pin1', solveId: 'flop-1', configHash: 'h', tag: 'c-bet', note: null, board: 'AsQc3d', betSizes: [0.33], raiseSizes: [1],
    viewCount: 2, lastViewedAt: null, createdAt: '2026-11-01T00:00:00Z', lineSolveIds: ['flop-1'], preflopSolveId: 'sim-1', preflopNodeId: 'n1',
  }]);
  assert.deepEqual(saved.columns, ['pinId', 'solveId', 'board', 'tag', 'betSizes', 'raiseSizes', 'viewCount', 'createdAt']);
  assert.deepEqual(saved.rows[0], ['pin1', 'flop-1', 'AsQc3d', 'c-bet', [0.33], [1], 2, '2026-11-01']);
  // A pin over a solve whose files are gone is marked; the column is there only when a row needs it.
  const dead = shapeSavedSolves([{ pinId: 'pin2', solveId: 'flop-2', configHash: 'h2', tag: null, note: null, board: 'Kh7d2c', betSizes: [], raiseSizes: [],
    viewCount: 0, lastViewedAt: null, createdAt: null, lineSolveIds: [], preflopSolveId: null, preflopNodeId: null, evicted: true }]);
  assert.deepEqual(dead.columns, ['pinId', 'solveId', 'board', 'viewCount', 'evicted']);
  assert.deepEqual(dead.rows[0], ['pin2', 'flop-2', 'Kh7d2c', 0, true]);
  assert.equal(shapeSavedSolve({ pinId: 'pin1', solveId: 'flop-1', configHash: 'h', tag: null, note: null, board: 'AsQc3d', betSizes: [], raiseSizes: [], viewCount: 0, lastViewedAt: null, createdAt: null, lineSolveIds: [], preflopSolveId: null, preflopNodeId: null }).pinId, 'pin1');
});
