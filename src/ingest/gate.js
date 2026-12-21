// Jira workflow gate support.
// For every Jira issue whose findings change, Precedent writes an issue property:
//   precedent-status = { open: <number of unacknowledged conflicts>, updated: <ISO time> }
// The jira:workflowValidator in the manifest is a Jira expression that reads this property, so a
// transition (for example to Done) is blocked while open > 0. Evaluating a property is instant and
// needs no app invocation during the transition.

import api, { route } from '@forge/api';
import { openFindingCount } from '../db/repo.js';
import { JIRA_ENABLED } from '../config.js';

export const GATE_PROPERTY = 'precedent-status';

export async function refreshGateStatus(containerKeys) {
  if (!JIRA_ENABLED) return;
  for (const key of new Set(containerKeys.filter((k) => k && k.startsWith('jira:issue:')))) {
    const issueKey = key.split(':')[2];
    try {
      const open = await openFindingCount(key);
      const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${GATE_PROPERTY}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ open, updated: new Date().toISOString() }),
      });
      if (!res.ok && res.status !== 404) console.warn('gate status update failed', issueKey, res.status);
    } catch (e) {
      console.warn('gate status update error', issueKey, e?.message || e);
    }
  }
}
