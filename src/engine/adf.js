// Atlassian Document Format (ADF) walker.
// Confluence pages (v2 API, body-format=atlas_doc_format) and Jira comments and
// descriptions (REST v3) are both ADF, so one parser covers both products.
//
// Output: an ordered list of blocks. Native Confluence decisions
// (the /decision element: decisionList > decisionItem with state DECIDED) are
// returned as kind 'decision' so they can be trusted more than free text.

const BLOCK_TYPES = new Set([
  'paragraph', 'heading', 'listItem', 'taskItem', 'decisionItem', 'blockquote',
  'tableCell', 'tableHeader', 'panel', 'expand', 'nestedExpand', 'codeBlock',
]);

function inlineText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return node.attrs?.text || '@user';
  if (node.type === 'emoji') return node.attrs?.text || '';
  if (node.type === 'date') {
    const ts = Number(node.attrs?.timestamp);
    return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '';
  }
  if (node.type === 'status') return node.attrs?.text || '';
  if (node.type === 'inlineCard') return node.attrs?.url || '';
  return (node.content || []).map(inlineText).join('');
}

function mentions(node, acc = []) {
  if (!node) return acc;
  if (node.type === 'mention' && node.attrs?.id) acc.push({ accountId: node.attrs.id, text: node.attrs.text });
  for (const c of node.content || []) mentions(c, acc);
  return acc;
}

/**
 * @param {object|string} doc ADF document (object or JSON string)
 * @returns {{kind:'decision'|'text', text:string, state?:string, localId?:string, heading?:string, mentions:object[]}[]}
 */
export function blocksFromAdf(doc) {
  let root = doc;
  if (typeof doc === 'string') {
    try { root = JSON.parse(doc); } catch { return [{ kind: 'text', text: doc, mentions: [] }]; }
  }
  const out = [];
  let currentHeading = '';

  const visit = (node, ctx) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'decisionItem') {
      const text = inlineText(node).trim();
      if (text) {
        out.push({
          kind: 'decision',
          text,
          state: node.attrs?.state || 'DECIDED',
          localId: node.attrs?.localId,
          heading: currentHeading,
          mentions: mentions(node),
        });
      }
      return;
    }
    if (node.type === 'heading') {
      currentHeading = inlineText(node).trim();
      out.push({ kind: 'text', text: currentHeading, heading: currentHeading, isHeading: true, mentions: [] });
      return;
    }
    if (node.type === 'codeBlock') return; // code is not prose; avoid false positives
    if (BLOCK_TYPES.has(node.type) && node.type !== 'listItem' && node.type !== 'tableCell'
        && node.type !== 'tableHeader' && node.type !== 'panel' && node.type !== 'expand'
        && node.type !== 'nestedExpand' && node.type !== 'blockquote') {
      const text = inlineText(node).trim();
      if (text) out.push({ kind: 'text', text, heading: currentHeading, mentions: mentions(node), ctx });
      return;
    }
    for (const c of node.content || []) visit(c, node.type);
  };

  visit(root, 'doc');
  return out;
}

/** Plain text of a whole ADF doc (for display and search). */
export function adfToText(doc) {
  return blocksFromAdf(doc).map((b) => b.text).join('\n');
}

/** Minimal ADF builders (used for seeding demo content and tests). */
export const adf = {
  doc: (...content) => ({ type: 'doc', version: 1, content }),
  p: (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }),
  h: (level, text) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] }),
  decisions: (...items) => ({
    type: 'decisionList',
    attrs: { localId: `dl-${items.length}-${items[0]?.slice(0, 8) || 'x'}` },
    content: items.map((text, i) => ({
      type: 'decisionItem',
      attrs: { localId: `di-${i}-${text.length}`, state: 'DECIDED' },
      content: [{ type: 'text', text }],
    })),
  }),
  bullets: (...items) => ({
    type: 'bulletList',
    content: items.map((text) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })),
  }),
};
