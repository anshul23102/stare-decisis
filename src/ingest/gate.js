// Jira workflow gate support.
// For every Jira issue whose findings change, Stare Decisis keeps an issue property up to date:
//   stare-decisis-status = { open: <number of unacknowledged conflicts>, updated: <ISO time> }
// The jira:workflowValidator in the manifest is a Jira expression that reads this property, so a
// transition (for example to Done) is blocked while open > 0. Evaluating a property is instant and
// needs no app invocation during the transition.

import { openFindingCount } from '../db/repo.js';
import { JIRA_ENABLED, setGateProperty } from '../jira.js';
import { syncNotice } from './notice.js';

export async function refreshGateStatus(containerKeys) {
  if (!JIRA_ENABLED) return;
  for (const key of new Set(containerKeys.filter((k) => k && k.startsWith('jira:issue:')))) {
    const issueKey = key.split(':')[2];
    try {
      const open = await openFindingCount(key);
      await setGateProperty(issueKey, open);
      await syncNotice(issueKey, open);
    } catch (e) {
      console.warn('gate status update error', issueKey, e?.message || e);
    }
  }
}
