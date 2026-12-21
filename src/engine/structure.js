// Structure-aware reader for Confluence and Jira ADF.
//
// A flat list of sentences throws away most of what Confluence says about a decision. Real teams record them as:
//   - decision items (the /decision element), possibly struck through when later replaced
//   - decision-log tables:  Date | Decision | Owner | Status
//   - Decision-blueprint and DACI pages: a key/value table (Status, Driver, Approver, Due date, Outcome)
//   - options tables:  Option | Pros | Cons | Verdict  with one row marked chosen
//   - ADR pages: "Status: Accepted / Proposed / Superseded by ADR-007"
//   - status lozenges, mentions (owners) and date chips next to all of the above
//
// This module reads those shapes and returns plain blocks (same shape the extractor already consumes) plus
// page-level facts. It is deterministic, has no dependencies, and never throws on odd input.

/** What a status word means for the decisions on the page: in force, not yet decided, or no longer in force. */
export function classifyStatus(raw) {
  const s = String(raw || '').toLowerCase().replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (/\b(?:superseded|deprecated|obsolete|rejected|declined|withdrawn|cancel+ed|retired|archived|replaced|abandoned|reversed|rescinded|void|no longer)\b/.test(s)) return 'INACTIVE';
  if (/\b(?:proposed|proposal|draft|rfc|under review|in review|review|discussion|in discussion|open|pending|tbd|undecided|not decided|to be decided|awaiting|needs? (?:decision|input)|exploring|investigating|not started|on hold|blocked|deferred|postponed|parked|backlog)\b/.test(s)) return 'PROPOSED';
  if (/\b(?:decided|accepted|approved|final|finali[sz]ed|adopted|implemented|done|active|ratified|in effect|in force|agreed|confirmed|resolved|complete|completed|go|signed off|live|shipped|provisional|provisionally accepted|standard|standards track)\b/.test(s)) return 'ACTIVE';
  return null;
}

const ROLE = {
  statement: /^(?:decision(?:\s+made|\s+taken)?|decisions?|outcome|resolution|final decision|what was decided|what we decided|chosen(?:\s+option)?|choice|agreed|conclusion|verdict|ruling|decision statement)$/i,
  status: /^(?:status|state|decision status|stage)$/i,
  owner: /^(?:owner|driver|dri|decider|decided by|decision maker|decision-maker|approver|approvers|approved by|responsible|lead|who)$/i,
  date: /^(?:date|decided on|decision date|decided|when|due date|due|date decided)$/i,
  option: /^(?:option|options|alternative|alternatives|approach|approaches|solution|candidate|vendor|tool|technology)$/i,
  verdict: /^(?:verdict|result|chosen\??|selected\??|decision|outcome|status|chosen option|selection|go\s*\/\s*no\s*go|go\/no-go)$/i,
  rationale: /^(?:rationale|reason|why|notes?|context|because|justification)$/i,
};
const label = (t) => String(t || '').replace(/[:*_]/g, '').replace(/\s+/g, ' ').trim();
const ROLE_ORDER = ['status', 'owner', 'date', 'option', 'statement', 'verdict', 'rationale'];
/** Role of a header or label cell. In a table that has an Option column, Decision / Outcome / Status mean the verdict. */
const roleOf = (t, hasOptionCol = false) => {
  const l = label(t);
  if (hasOptionCol && ROLE.option.test(l)) return 'option';
  if (hasOptionCol && ROLE.verdict.test(l)) return 'verdict';
  return ROLE_ORDER.find((r) => ROLE[r].test(l)) || null;
};

// Emoji and ticks have no word boundary, so they are matched separately from the words.
const POSITIVE = /^(?:[✅✔☑🟢✓]|(?:chosen|selected|accepted|approved|winner|picked|adopted|decided|go|yes|selected option|the choice)\b)/iu;

const BLOCKISH = new Set(['paragraph', 'bulletList', 'orderedList', 'listItem', 'heading', 'blockquote', 'panel', 'taskList', 'decisionList']);

/** Inline walk: text without struck-through runs, plus mentions, status lozenges and dates found inside. */
function inline(node, acc = { text: '', mentions: [], statuses: [], dates: [], struckRuns: 0 }, struck = false) {
  if (!node || typeof node !== 'object') return acc;
  const isStruck = struck || (node.marks || []).some((m) => m.type === 'strike');
  switch (node.type) {
    case 'text': if (isStruck) acc.struckRuns += 1; else acc.text += node.text || ''; return acc;
    case 'hardBreak': acc.text += '\n'; return acc;
    case 'mention': if (!isStruck) { acc.text += node.attrs?.text || '@user'; if (node.attrs?.id) acc.mentions.push({ accountId: node.attrs.id, text: node.attrs.text }); } return acc;
    case 'emoji': if (!isStruck) acc.text += node.attrs?.text || ''; return acc;
    case 'date': {
      const ts = Number(node.attrs?.timestamp);
      if (Number.isFinite(ts) && !isStruck) { const d = new Date(ts).toISOString().slice(0, 10); acc.text += d; acc.dates.push(d); }
      return acc;
    }
    case 'status': if (!isStruck) { const t = node.attrs?.text || ''; acc.text += t; if (t) acc.statuses.push(t); } else acc.struckRuns += 1; return acc;
    case 'inlineCard': if (!isStruck) acc.text += node.attrs?.url || ''; return acc;
    default:
      for (const c of node.content || []) {
        inline(c, acc, isStruck);
        // Paragraphs inside one table cell or list item must not run together ("Async" + "Quick" -> "AsyncQuick").
        if (BLOCKISH.has(c.type) && acc.text && !/\s$/.test(acc.text)) acc.text += ' ';
      }
      return acc;
  }
}

function rich(node) {
  const r = inline(node);
  const text = r.text.replace(/[ \t]+/g, ' ').trim();
  return { text, mentions: r.mentions, statuses: r.statuses, dates: r.dates, struck: !text && r.struckRuns > 0 };
}

const TEXT_BLOCKS = new Set(['paragraph', 'taskItem']);
const SKIP = new Set(['codeBlock']);

/**
 * Read an ADF document.
 * @param {object|string} doc
 * @param {{title?:string}} [opts]
 * @returns {{blocks: object[], page: {state: 'ACTIVE'|'PROPOSED'|'INACTIVE'|null, label: string|null, supersededBy: string|null, owners: object[], decidedAt: string|null}}}
 */
export function readDocument(doc, { title = '' } = {}) {
  let root = doc;
  if (typeof doc === 'string') {
    try { root = JSON.parse(doc); } catch { return { blocks: [{ kind: 'text', text: doc, mentions: [] }], page: emptyPage() }; }
  }
  const blocks = [];
  const page = emptyPage();
  let heading = '';

  const setPageState = (word, where) => {
    const st = classifyStatus(word);
    if (!st) return;
    if (!page.state || (where === 'title' && !page.state)) { page.state = st; page.label = String(word).trim().slice(0, 40); }
  };

  // Titles like "ADR-012 (Superseded)" or "[Deprecated] Release policy" carry the lifecycle state.
  const bracket = String(title).match(/[\[(]\s*([A-Za-z][A-Za-z\s-]{2,24})\s*[\])]/);
  if (bracket) setPageState(bracket[1], 'title');

  const pushText = (r, extra = {}) => {
    if (!r.text) return;
    blocks.push({ kind: 'text', text: r.text, heading, mentions: r.mentions, ...extra });
  };

  const labelledStatus = (r) => {
    // "Status: Accepted", "Decision status - Proposed", "Superseded by ADR-007"
    const m = r.text.match(/^\s*(?:decision\s+)?status\s*[:\-–]\s*(.{2,60})$/i);
    if (m) { setPageState(m[1], 'body'); const by = m[1].match(/superseded\s+by\s+(.{2,40})/i); if (by) page.supersededBy = by[1].trim(); return true; }
    const sup = r.text.match(/^\s*superseded\s+by\s+(.{2,40})$/i);
    if (sup) { if (!page.state) { page.state = 'INACTIVE'; page.label = 'Superseded'; } page.supersededBy = sup[1].trim(); return true; }
    return false;
  };

  const visitTable = (table) => {
    const rows = (table.content || []).filter((r) => r.type === 'tableRow').map((r) => (r.content || []).map((cell) => ({
      header: cell.type === 'tableHeader', r: rich(cell), node: cell,
    })));
    if (!rows.length) return;

    // key/value layout: first column is the label column (Decision blueprint, DACI "Status | Driver | Outcome")
    const width = Math.max(...rows.map((r) => r.length));
    const kvLike = width === 2 && rows.filter((r) => r[0] && roleOf(r[0].r.text)).length >= 2;
    if (kvLike) {
      const kv = rows.map((r) => ({ key: r[0]?.r.text || '', role: roleOf(r[0]?.r.text), value: r[1]?.r, label: label(r[0]?.r.text) }));
      const statusRow = kv.find((x) => x.role === 'status' && x.value);
      if (statusRow) setPageState(statusRow.value.statuses[0] || statusRow.value.text, 'body');
      for (const x of kv) {
        if (!x.value) continue;
        if (x.role === 'owner') { page.owners.push(...x.value.mentions); if (/^(?:driver|dri|owner|decider|decided by)$/i.test(x.label)) page.primaryOwner = x.value.mentions[0] || page.primaryOwner; continue; }
        if (x.role === 'date' && x.value.dates[0] && /^(?:date|decided on|decision date|decided|date decided)$/i.test(x.label)) { page.decidedAt = x.value.dates[0]; continue; }
        if (x.role === 'status') continue;
        if (x.role === 'statement' && x.value.text && !x.value.struck) {
          blocks.push({ kind: 'decision', text: x.value.text, state: kvState(page.state), source: 'table-keyvalue', heading: x.key, mentions: [], structured: true });
          continue;
        }
        pushText(x.value);
      }
      return;
    }

    // grid layouts need a header row
    const headerIdx = rows.findIndex((r) => r.some((c) => c.header) || r.filter((c) => roleOf(c.r.text)).length >= 2);
    if (headerIdx < 0) { for (const r of rows) for (const c of r) walkCell(c); return; }
    const hasOptionCol = rows[headerIdx].some((c) => ROLE.option.test(label(c.r.text)));
    const head = rows[headerIdx].map((c) => roleOf(c.r.text, hasOptionCol));
    const col = (role) => head.indexOf(role);
    const body = rows.slice(headerIdx + 1);

    // options table: Option | Pros | Cons | Verdict, one row marked chosen
    const optCol = col('option');
    const verdictCol = head.findIndex((r, i) => r === 'verdict' && i !== optCol);
    if (optCol >= 0 && verdictCol >= 0 && page.state !== 'PROPOSED' && page.state !== 'INACTIVE') {
      const marked = body.map((r) => ({ opt: r[optCol]?.r.text || '', mark: (r[verdictCol]?.r.statuses[0] || r[verdictCol]?.r.text || '').trim() })).filter((x) => x.opt);
      const chosen = marked.filter((x) => POSITIVE.test(x.mark));
      const others = marked.filter((x) => !POSITIVE.test(x.mark) && !/^\s*(?:tbd|pending|open|maybe|\?)/i.test(x.mark));
      if (chosen.length === 1) {
        const text = others.length ? `We chose ${chosen[0].opt} over ${others.map((o) => o.opt).join(', ')}` : `We chose ${chosen[0].opt}`;
        blocks.push({ kind: 'decision', text, state: 'DECIDED', source: 'table-options', heading, mentions: [], structured: true });
      }
      return;
    }

    // decision-log table: Date | Decision | Owner | Status
    const stCol = col('statement');
    if (stCol >= 0) {
      const sCol = col('status'); const oCol = col('owner'); const dCol = col('date');
      for (const r of body) {
        const cell = r[stCol]; if (!cell || !cell.r.text || cell.r.struck) continue;
        const rowStatus = sCol >= 0 ? classifyStatus(r[sCol]?.r.statuses[0] || r[sCol]?.r.text) : null;
        const state = rowStatus === 'INACTIVE' ? 'INACTIVE' : rowStatus === 'PROPOSED' ? 'PROPOSED' : (page.state === 'PROPOSED' ? 'PROPOSED' : 'DECIDED');
        const owner = oCol >= 0 ? r[oCol]?.r.mentions : [];
        const date = dCol >= 0 ? r[dCol]?.r.dates[0] || (/^\d{4}-\d{2}-\d{2}/.test(r[dCol]?.r.text || '') ? r[dCol].r.text.slice(0, 10) : null) : null;
        blocks.push({ kind: 'decision', text: cell.r.text, state, source: 'table-log', heading, mentions: owner || [], decidedAt: date || undefined, structured: true });
        r.forEach((c, i) => { if (i !== stCol && i !== sCol && i !== oCol && i !== dCol && state === 'DECIDED') walkCell(c); });
      }
      return;
    }
    for (const r of body) for (const c of r) walkCell(c);
  };

  const walkCell = (cell) => { for (const c of cell.node.content || []) visit(c); };

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (SKIP.has(node.type)) return;
    if (node.type === 'table') { visitTable(node); return; }
    if (node.type === 'decisionItem') {
      const r = rich(node);
      if (r.text) blocks.push({ kind: 'decision', text: r.text, state: node.attrs?.state || 'DECIDED', localId: node.attrs?.localId, heading, mentions: r.mentions });
      return;
    }
    if (node.type === 'heading') {
      const r = rich(node);
      if (!r.text) return;
      heading = r.text;
      blocks.push({ kind: 'text', text: r.text, heading: r.text, isHeading: true, mentions: [] });
      return;
    }
    if (TEXT_BLOCKS.has(node.type)) {
      const r = rich(node);
      if (r.text) {
        // a lozenge right after a "Status" label: "Status  [ACCEPTED]"
        if (/^\s*(?:decision\s+)?status\s*:?\s*\S*/i.test(r.text) && r.statuses.length) setPageState(r.statuses[0], 'body');
        else labelledStatus(r);
        pushText(r);
      }
      return;
    }
    for (const c of node.content || []) visit(c);
  };

  visit(root);
  return { blocks, page };
}

const kvState = (pageState) => (pageState === 'PROPOSED' ? 'PROPOSED' : pageState === 'INACTIVE' ? 'INACTIVE' : 'DECIDED');

function emptyPage() {
  return { state: null, label: null, supersededBy: null, owners: [], primaryOwner: null, decidedAt: null };
}
