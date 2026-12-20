import { lean } from './shaping.js';
// Pure helpers for the `skills` tool (skills plan 2026-11-27, WP-3): the study workflows the host publishes.
// The host decides which skills exist; nothing here names one. No I/O.

export interface ApiSkillSummary { name: string; title: string; summary: string; revision: number; changedAtUtc: string }
export interface ApiSkills { skills: ApiSkillSummary[] }
export interface ApiSkill extends ApiSkillSummary { body: string }

export const skillsUrl = '/api/agent/v1/skills';
export const skillUrl = (name: string): string => `${skillsUrl}/${encodeURIComponent(name.trim().toLowerCase())}`;

/** What a host without skills answers: an older host has no route (404, empty body), a current one an empty list. */
export const NO_SKILLS = { count: 0, note: 'This host publishes no skills yet. Work from the tool descriptions.' };

/** The list: what each skill is for, and how to get its steps. */
export function shapeSkills(list: ApiSkills): object {
  if (list.skills.length === 0) return NO_SKILLS;
  return {
    count: list.skills.length,
    skills: list.skills.map((s) => ({ name: s.name, title: s.title, summary: s.summary })),
    next: 'skills(name) returns the steps of one skill',
  };
}

/** One skill: the body is the workflow, to follow as written. */
export function shapeSkill(s: ApiSkill): object {
  return lean({ name: s.name, title: s.title, revision: s.revision, changed: s.changedAtUtc?.slice(0, 10), follow: s.body });
}
