// Atlassian Document Format (ADF) walker.
// Confluence pages (v2 API, body-format=atlas_doc_format) and Jira comments and
// descriptions (REST v3) are both ADF, so one parser covers both products.
//
// Output: an ordered list of blocks. Native Confluence decisions
// (the /decision element: decisionList > decisionItem with state DECIDED) are
// returned as kind 'decision' so they can be trusted more than free text.

import { readDocument } from './structure.js';

/**
 * @param {object|string} doc ADF document (object or JSON string)
 * @returns {{kind:'decision'|'text', text:string, state?:string, localId?:string, heading?:string, mentions:object[]}[]}
 */
export function blocksFromAdf(doc, opts) {
  return readDocument(doc, opts).blocks;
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
