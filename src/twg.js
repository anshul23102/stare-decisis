// Teamwork Graph context for a decision, read AS THE USER (results are permission-filtered by Atlassian).
//
// For each decision we answer "who is behind this and what does it serve?":
//   - the decision owner's teams                (atlassianUserInTeams)
//   - people who contributed to the source page (confluencePageContributors)
//   - goals linked to the source work item      (jiraWorkItemGoals)
// These are curated queries, so no Cypher or query registration is needed. Each call is independent
// and failures degrade to "no context" rather than breaking the panel (missing scopes return empty data).

import api from '@forge/api';

const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;
const pageAri = (cloudId, pageId) => `ari:cloud:confluence:${cloudId}:page/${pageId}`;
const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

async function twg(query, variables) {
  try {
    const res = await api.asUser().requestTeamworkGraph(query, variables);
    const body = await res.json();
    if (body.errors?.length) console.warn('TWG query error:', body.errors[0]?.message);
    return body.data || {};
  } catch (e) {
    console.warn('TWG unavailable:', e?.message || e);
    return {};
  }
}

const nodes = (conn) => (conn?.edges || []).map((e) => e.node).filter(Boolean);

export async function decisionContext({ cloudId, decision }) {
  const tasks = [];
  const out = { teams: [], contributors: [], goals: [] };

  if (decision.ownerAccountId) {
    tasks.push(
      twg(
        `query stareDecisis_ownerTeams($userId: ID!) {
          atlassianUserInTeams(userId: $userId, first: 3) {
            edges { node { __typename ... on AtlassianTeam { id displayName profileUrl } } }
          }
        }`,
        { userId: userAri(decision.ownerAccountId) },
      ).then((d) => { out.teams = nodes(d.atlassianUserInTeams).filter((n) => n.displayName); }),
    );
  }

  if (decision.product === 'confluence' && cloudId) {
    tasks.push(
      twg(
        `query stareDecisis_pageContributors($id: ID!) {
          confluencePageContributors(id: $id, first: 5) {
            edges { node { __typename ... on AtlassianUser { accountId name } } }
          }
        }`,
        { id: pageAri(cloudId, decision.containerId) },
      ).then((d) => { out.contributors = nodes(d.confluencePageContributors).filter((n) => n.accountId); }),
    );
  }

  if (decision.product === 'jira' && cloudId) {
    tasks.push(
      twg(
        `query stareDecisis_workItemGoals($id: ID!) {
          jiraWorkItemGoals(id: $id, first: 3) {
            edges { node { __typename ... on AtlassianGoal { id key name url } } }
          }
        }`,
        { id: issueAri(cloudId, decision.containerId) },
      ).then((d) => { out.goals = nodes(d.jiraWorkItemGoals).filter((n) => n.name); }),
    );
  }

  await Promise.all(tasks);
  return out;
}
