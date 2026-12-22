// Admin settings (Confluence global settings page), stored in KVS.
//   sensitivity:  strict | balanced | broad   -> minimum score for a conflict to be flagged
//   crossScope:   down-weight | same-scope-only | site-wide
//                 how decisions from another space/project count against new content
//   comments:     true | false  -> one comment on a Jira ticket that starts to contradict a decision
//   excludedScopes: ['space:123', 'project:ABC']  -> never indexed (e.g. help-centre or archive spaces)

import { kvs } from '@forge/kvs';

export const DEFAULT_SETTINGS = { sensitivity: 'balanced', crossScope: 'down-weight', comments: true, excludedScopes: [] };
export const THRESHOLDS = { strict: 0.55, balanced: 0.45, broad: 0.35 };
/** How sure the trained second reader must be before its opinion is shown. On "strict" only the rules speak. */
export const OPINION_LEVELS = { strict: 2, balanced: 0.94, broad: 0.9 };
/**
 * May the second reader speak? When a person or an agent asks about a text: yes, unless "strict". When pages are scanned in the background:
 * only on "broad". On a real site of 642 items it raised 63 findings by itself, nearly all wrong, next to 5 real conflicts found by rules.
 */
export const readerMaySpeak = (settings, { background = false } = {}) => (background ? settings.sensitivity === 'broad' : settings.sensitivity !== 'strict');
const CROSS_SCOPE_FACTOR = { 'down-weight': 0.8, 'same-scope-only': 0, 'site-wide': 1 };
const KEY = 'settings:v1';

// Warm Forge containers keep module state between invocations, and a different container may have saved new
// settings, so the cache is short-lived instead of permanent.
const CACHE_MS = 30_000;
let cached = null;
let cachedAt = 0;
export async function getSettings() {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const stored = await kvs.get(KEY).catch(() => null);
  cached = { ...DEFAULT_SETTINGS, ...(stored || {}) };
  cachedAt = Date.now();
  return cached;
}

export async function saveSettings(input, accountId) {
  const next = {
    sensitivity: THRESHOLDS[input?.sensitivity] ? input.sensitivity : DEFAULT_SETTINGS.sensitivity,
    crossScope: input?.crossScope in CROSS_SCOPE_FACTOR ? input.crossScope : DEFAULT_SETTINGS.crossScope,
    comments: input?.comments !== false,
    excludedScopes: Array.isArray(input?.excludedScopes)
      ? [...new Set(input.excludedScopes.filter((s) => /^(space|project):[\w-]+$/.test(s)))].slice(0, 200) : [],
    updatedBy: accountId, updatedAt: new Date().toISOString(),
  };
  await kvs.set(KEY, next);
  cached = next;
  cachedAt = Date.now();
  return next;
}

const kindOf = (scope) => String(scope).split(':')[0];

/** Score after applying the cross-scope policy; 0 means "do not flag". */
export function scopedScore(score, newScope, decisionScope, settings) {
  if (!newScope || !decisionScope || newScope === decisionScope) return score;
  // Another space, or another project, is often another team. A space and a project are different kinds of place, so a ticket and
  // a page being "apart" says nothing about teams: a ticket against a policy page is the very case this app exists for.
  if (settings.crossScope === 'down-weight' && kindOf(newScope) !== kindOf(decisionScope)) return score;
  return score * (CROSS_SCOPE_FACTOR[settings.crossScope] ?? 0.8);
}

export function isExcluded(scopeKey, settings) {
  return !!scopeKey && settings.excludedScopes.includes(scopeKey);
}
