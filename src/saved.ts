import { lean, toTable } from './shaping.js';
// Pure helpers for the saved-items tools (viewer-parity WP-4 / WP-5): the user's saved ranges, size presets and
// saved solves (the viewer's pins) — URLs and the shaping of what an agent should read. No I/O.

export interface ApiSavedRange { id: string; name: string; notation: string; position: string | null; potType: string | null }
export interface ApiSizePreset { id: string; name: string; row: string; sizes: number[]; street: string | null; side: string | null; isDefault: boolean }
export interface ApiSavedSolve {
  pinId: string; solveId: string | null; configHash: string; tag: string | null; note: string | null; board: string;
  betSizes: number[]; raiseSizes: number[]; viewCount: number; lastViewedAt: string | null; createdAt: string | null;
  lineSolveIds: string[]; preflopSolveId: string | null; preflopNodeId: string | null;
  /** The solve's files are gone: the pin keeps nothing, and reading the solve stops with `evicted`. */
  evicted?: boolean;
}

export const savedRangesUrl = '/api/agent/v1/ranges';
export const savedRangeUrl = (id: string): string => `${savedRangesUrl}/${encodeURIComponent(id)}`;
export const presetsUrl = '/api/agent/v1/size-presets';
export const presetUrl = (id: string): string => `${presetsUrl}/${encodeURIComponent(id)}`;
export const presetDefaultUrl = (id: string): string => `${presetUrl(id)}/default`;
export const savedSolvesUrl = '/api/agent/v1/postflop/saved';
export const savedSolveUrl = (pinId: string): string => `${savedSolvesUrl}/${encodeURIComponent(pinId)}`;

export function shapeSavedRanges(rows: ApiSavedRange[]): object {
  return { count: rows.length, ranges: rows.map(shapeSavedRange) };
}

export function shapeSavedRange(r: ApiSavedRange): object {
  return lean({ id: r.id, name: r.name, notation: r.notation, position: r.position, potType: r.potType });
}

/** Sizes are pot fractions (0.33 = 33% pot); one default per row kind auto-applies in the viewer's config panel. */
export function shapePresets(rows: ApiSizePreset[]): object {
  return { count: rows.length, presets: rows.map(shapePreset) };
}

export function shapePreset(p: ApiSizePreset): object {
  return lean({ id: p.id, name: p.name, row: p.row, sizes: p.sizes, street: p.street, side: p.side, ...(p.isDefault ? { isDefault: true } : {}) });
}

/** `saved_solves` list as a table; `line` is the street chain, flop first. */
export function shapeSavedSolves(rows: ApiSavedSolve[]): object {
  return {
    count: rows.length,
    ...toTable(rows, [
      ['pinId', (s) => s.pinId], ['solveId', (s) => s.solveId], ['board', (s) => s.board], ['tag', (s) => s.tag], ['note', (s) => s.note],
      ['betSizes', (s) => s.betSizes], ['raiseSizes', (s) => s.raiseSizes], ['viewCount', (s) => s.viewCount],
      ['lastViewedAt', (s) => s.lastViewedAt?.slice(0, 10)], ['createdAt', (s) => s.createdAt?.slice(0, 10)],
      ['line', (s) => (s.lineSolveIds.length > 1 ? s.lineSolveIds : null)],
      ['evicted', (s) => (s.evicted ? true : null)],
    ]),
  };
}

export function shapeSavedSolve(s: ApiSavedSolve): object {
  return lean({ pinId: s.pinId, solveId: s.solveId, board: s.board, tag: s.tag, note: s.note, line: s.lineSolveIds.length > 1 ? s.lineSolveIds : null, evicted: s.evicted ? true : null });
}
