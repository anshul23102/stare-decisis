// Confluence global page: the Decision Ledger for the whole site.
// Search and filter decisions, open one to see its context (Teamwork Graph), conflicts and audit history,
// check a draft against all decisions, or load sample content on a fresh site.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, CodeBlock, DynamicTable, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, ProgressBar, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Tag, TagGroup, Text,
  Textfield, User, xcss,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import { call } from './api.js';
import { AGENT, CheckBox, Empty, Quote, FixButton, WhyButton, formatDate } from './shared.jsx';

const pad = xcss({ paddingBlock: 'space.200' });
const card = xcss({ backgroundColor: 'color.background.neutral.subtle', borderRadius: 'border.radius', padding: 'space.200' });

const STATUS = {
  ACTIVE: { appearance: 'success', label: 'Active' },
  SUPERSEDED: { appearance: 'moved', label: 'Superseded' },
  RETRACTED: { appearance: 'removed', label: 'Removed from source' },
};

function Stat({ label, value }) {
  return (
    <Box xcss={card}>
      <Stack space="space.050">
        <Text size="small">{label}</Text>
        <Heading size="large">{String(value)}</Heading>
      </Stack>
    </Box>
  );
}

function HealthPanel({ refreshKey }) {
  const [h, setH] = useState(null);
  useEffect(() => { call('getHealth').then(setH); }, [refreshKey]);
  if (!h) return <Spinner label="Checking health" />;
  const total = Object.values(h.sources).reduce((a, b) => a + b, 0);
  const rows = (h.errors || []).map((e, i) => ({
    key: `e${i}`,
    cells: [
      { key: 'item', content: <Text>{e.container_key}</Text> },
      { key: 'error', content: <Text size="small">{e.last_error}</Text> },
      { key: 'when', content: <Text size="small">{formatDate(e.indexed_at)}</Text> },
    ],
  }));
  const r = h.review;
  const a = h.audit;
  return (
    <Stack space="space.200">
      <Heading size="small">Coverage</Heading>
      <Inline space="space.200" shouldWrap>
        <Stat label="Pages and issues tracked" value={total} />
        <Stat label="Indexed and current" value={h.sources.ACTIVE || 0} />
        <Stat label="Retracted (trashed, archived, deleted, excluded)" value={total - (h.sources.ACTIVE || 0) - (h.sources.ERROR || 0)} />
        <Stat label="Errors" value={h.sources.ERROR || 0} />
        <Stat label="Checkable statements stored" value={h.statements} />
      </Inline>
      <Text size="small">{h.lastRescan ? `Last ${h.lastRescan.action === 'RESCAN_STARTED' ? 're-scan' : 'sample load'}: ${formatDate(h.lastRescan.created_at)}.` : 'No re-scan run yet.'} New and edited content is checked automatically through product events.</Text>
      {rows.length ? (
        <DynamicTable head={{ cells: [{ key: 'item', content: 'Item' }, { key: 'error', content: 'Last error' }, { key: 'when', content: 'When' }] }} rows={rows} />
      ) : <SectionMessage appearance="success" title="No indexing errors"><Text>Every tracked page and work item was indexed successfully.</Text></SectionMessage>}

      <Heading size="small">Decisions worth a second look</Heading>
      {h.stale && h.stale.items.length ? (
        <Stack space="space.100">
          <Text size="small">{`These decisions are still in force but nobody has touched the source for over ${h.stale.days} days. Check they still hold, then mark them superseded or leave them.`}</Text>
          <DynamicTable
            head={{ cells: [{ key: 's', content: 'Decision' }, { key: 'src', content: 'Source' }, { key: 'd', content: 'Last changed' }] }}
            rows={h.stale.items.map((d) => ({ key: d.id, cells: [
              { key: 's', content: <Text>{d.statement.length > 110 ? `${d.statement.slice(0, 110)}…` : d.statement}</Text> },
              { key: 'src', content: d.containerUrl ? <Link href={d.containerUrl} openNewTab>{d.containerTitle}</Link> : <Text>{d.containerTitle}</Text> },
              { key: 'd', content: <Text size="small">{formatDate(d.updatedAt)}</Text> },
            ] }))}
          />
        </Stack>
      ) : <Text size="small">{`No decision has gone unchanged for over ${h.stale ? h.stale.days : 365} days.`}</Text>}

      <Heading size="small">Quality of the warnings</Heading>
      <Inline space="space.200" shouldWrap>
        <Stat label="Open" value={r.open} />
        <Stat label="Known, kept" value={r.acknowledged} />
        <Stat label="Marked “not a conflict”" value={r.dismissed} />
        <Stat label="False-alarm share" value={r.dismissedShare == null ? 'n/a' : `${r.dismissedShare}%`} />
      </Inline>
      <Text size="small">Of the conflicts people have judged, this is how many were false alarms. If it climbs, set Sensitivity to Strict in Confluence administration → Stare Decisis.</Text>

      <Heading size="small">What this site has taught Stare Decisis</Heading>
      {h.learning ? (
        h.learning.valid ? (
          <SectionMessage appearance="success" title="Learning from your reviews">
            <Stack space="space.100">
              <Text>{h.learning.summary}</Text>
              <Text size="small">{h.learning.labels} reviewed warnings so far ({h.learning.real} real). The promise holds for warnings like the ones your team has judged. Keep judging, and it keeps adapting.</Text>
            </Stack>
          </SectionMessage>
        ) : (
          <SectionMessage appearance="information" title={h.learning.labels >= h.learning.needed ? 'Learning, not confident enough yet' : `${h.learning.labels} of ${h.learning.needed} reviews`}>
            <Text>{h.learning.summary} Every “Known, keep it” and “Not a conflict” teaches Stare Decisis what a real conflict looks like on this site.</Text>
          </SectionMessage>
        )
      ) : <Text size="small">No reviews yet.</Text>}

      <Heading size="small">Audit trail</Heading>
      {a.broken.length ? (
        <SectionMessage appearance="error" title={`${a.broken.length} audit entries failed verification`}>
          <Text>History was changed outside the app. Affected entry ids: {a.broken.slice(0, 5).map((b) => b.id).join(', ')}.</Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="success" title="Audit trail intact">
          <Text>{`${a.verified} of the last ${a.checked} entries verified. Each entry is chained to the previous one about the same decision, so edited or deleted history is detected.`}{a.unchained ? ` ${a.unchained} older entries predate signing.` : ''}</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

/** Site-wide inbox: every open conflict, strongest first, with one-click judgement. */
function ConflictInbox({ onChanged }) {
  const [state, setState] = useState({ loading: true, items: [], offset: 0, more: false, hidden: 0 });
  const [busy, setBusy] = useState(null);

  const loadPage = async (offset, append) => {
    const r = await call('listConflicts', { offset });
    setState((s) => ({ loading: false, items: append ? [...s.items, ...r.conflicts] : r.conflicts, offset: offset + 25, more: r.more, hidden: (append ? s.hidden : 0) + r.hiddenByPermissions }));
  };
  useEffect(() => { loadPage(0, false); }, []);

  const [error, setError] = useState(null);
  const judge = async (id, name) => {
    setBusy(id);
    setError(null);
    try {
      const r = await call(name, { id });
      if (r?.error) { setError(r.error); return; }
      setState((s) => ({ ...s, items: s.items.filter((c) => c.id !== id) }));
      onChanged();
    } catch (e) {
      setError(String(e?.message || e));
    } finally { setBusy(null); }
  };

  if (state.loading) return <Spinner label="Loading conflicts" />;
  if (!state.items.length && !state.more) {
    return <SectionMessage appearance="success" title="Nothing needs attention"><Text>No open conflicts between current content and active decisions.</Text></SectionMessage>;
  }
  const rows = state.items.map((c) => ({
    key: c.id,
    cells: [
      { key: 'says', content: <Stack space="space.050">
        <Text><Strong>{c.statement.length > 120 ? `${c.statement.slice(0, 120)}…` : c.statement}</Strong></Text>
        {c.containerUrl ? <Link href={c.containerUrl} openNewTab>{c.containerTitle || c.containerKey}</Link> : <Text size="small">{c.containerTitle || c.containerKey}</Text>}
      </Stack> },
      { key: 'decision', content: <Stack space="space.050">
        <Text>{c.decision.statement.length > 120 ? `${c.decision.statement.slice(0, 120)}…` : c.decision.statement}</Text>
        {c.decision.url ? <Link href={c.decision.url} openNewTab>{c.decision.title}</Link> : <Text size="small">{c.decision.title}</Text>}
      </Stack> },
      { key: 'why', content: <Stack space="space.050"><Lozenge appearance={c.relation === 'REVERSAL' ? 'removed' : 'moved'}>{c.relation === 'REVERSAL' ? 'Reverses' : 'Conflicts'}</Lozenge><Text size="small">{c.explain ? c.explain.confidence.label : `${Math.round(c.score * 100)}%`}</Text><Text size="small">{c.reason}</Text>{c.learned ? <Text size="small">Real here about {c.learned.p}% of the time ({c.learned.basedOn} reviews).</Text> : null}{c.explain ? <Text size="small"><Strong>Next:</Strong> {c.explain.nextSteps[0]}</Text> : null}</Stack> },
      { key: 'actions', content: <ButtonGroup>
        {c.fixable ? <FixButton id={c.id} appearance="default" onDone={() => { loadPage(0, false); onChanged(); }} /> : null}
        <Button onClick={() => judge(c.id, 'acknowledgeFinding')} isDisabled={busy === c.id}>Known, keep it</Button>
        <Button appearance="subtle" onClick={() => judge(c.id, 'dismissFinding')} isDisabled={busy === c.id}>Not a conflict</Button>
        <WhyButton id={c.id} />
        <Button appearance="subtle" onClick={() => rovo.open({ ...AGENT, prompt: `This content says: "${c.statement}". An earlier decision (${c.decision.id}) says: "${c.decision.statement}". Explain the conflict, who decided it, and what I should do.` })}>Ask Stare Decisis</Button>
      </ButtonGroup> },
    ],
  }));
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error" title="Could not save that"><Text>{error}</Text></SectionMessage> : null}
      <Text>Strongest first. <Strong>Known, keep it</Strong> accepts a real conflict. <Strong>Not a conflict</Strong> hides a false alarm for good and helps you see how accurate the warnings are.</Text>
      <DynamicTable
        head={{ cells: [{ key: 'says', content: 'What it says' }, { key: 'decision', content: 'Conflicts with this decision' }, { key: 'why', content: 'Why' }, { key: 'actions', content: 'Your call' }] }}
        rows={rows}
        rowsPerPage={25}
      />
      {state.more ? <Inline><Button onClick={() => loadPage(state.offset, true)}>Show more</Button></Inline> : null}
      {state.hidden ? <Text size="small">{state.hidden} more are hidden because you cannot open the page or the decision they involve.</Text> : null}
    </Stack>
  );
}

function DecisionModal({ id, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => setData(await call('getDecision', { id }));
  useEffect(() => { load(); }, [id]);
  const change = async (name) => { setBusy(true); try { await call(name, { decisionId: id, note: 'Changed from the ledger' }); await load(); onChanged(); } finally { setBusy(false); } };

  const d = data?.decision;
  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader><ModalTitle>Decision</ModalTitle></ModalHeader>
      <ModalBody>
        {!data ? <Spinner /> : data.error ? <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage> : (
          <Stack space="space.200">
            <Quote>{d.statement}</Quote>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={STATUS[d.status]?.appearance}>{STATUS[d.status]?.label || d.status}</Lozenge>
              <Text size="small">{d.source === 'native' ? 'Confluence decision item' : d.source === 'pattern' ? 'Detected in text' : 'Recorded manually'}</Text>
              {d.containerUrl ? <Link href={d.containerUrl} openNewTab>{d.containerTitle}</Link> : <Text>{d.containerTitle}</Text>}
              <Text size="small">{formatDate(d.decidedAt)}</Text>
            </Inline>
            {(d.chosen?.length || d.rejected?.length) ? (
              <Inline space="space.100" shouldWrap>
                {d.chosen.map((c) => <Tag key={`c${c}`} text={`chose ${c}`} color="green" />)}
                {d.rejected.map((c) => <Tag key={`r${c}`} text={`ruled out ${c}`} color="red" />)}
              </Inline>
            ) : null}

            <Heading size="xsmall">Context from Teamwork Graph</Heading>
            <Stack space="space.100">
              {d.ownerAccountId ? <Inline space="space.050" alignBlock="center"><Text>Owner</Text><User accountId={d.ownerAccountId} /></Inline> : null}
              {data.graph?.teams?.length ? <Inline space="space.050" shouldWrap><Text>Teams</Text><TagGroup>{data.graph.teams.map((t) => <Tag key={t.id} text={t.displayName} />)}</TagGroup></Inline> : null}
              {data.graph?.contributors?.length ? <Inline space="space.050" alignBlock="center" shouldWrap><Text>Page contributors</Text>{data.graph.contributors.map((u) => <User key={u.accountId} accountId={u.accountId} />)}</Inline> : null}
              {data.graph?.goals?.length ? <Inline space="space.050" shouldWrap><Text>Goals</Text>{data.graph.goals.map((g) => <Link key={g.id} href={g.url} openNewTab>{g.name}</Link>)}</Inline> : null}
              {!data.graph?.teams?.length && !data.graph?.contributors?.length && !data.graph?.goals?.length ? <Text size="small">No linked teams, contributors or goals visible to you.</Text> : null}
            </Stack>

            <Heading size="xsmall">Open conflicts ({data.findings.length})</Heading>
            {data.findings.length ? data.findings.map((f) => (
              <Stack key={f.id} space="space.050">
                <Inline space="space.100" alignBlock="center"><Lozenge appearance="removed">{f.relation}</Lozenge>{f.container_url ? <Link href={f.container_url} openNewTab>{f.container_title}</Link> : <Text>{f.container_title}</Text>}</Inline>
                <Quote>{f.statement}</Quote>
              </Stack>
            )) : <Text size="small">Nothing currently contradicts this decision.</Text>}

            <Heading size="xsmall">History</Heading>
            <Stack space="space.050">
              {data.history.map((h) => (
                <Inline key={h.id} space="space.100" alignBlock="center">
                  <Text size="small">{formatDate(h.created_at)}</Text>
                  <Lozenge>{h.action.replace(/_/g, ' ').toLowerCase()}</Lozenge>
                  {h.intact ? <Lozenge appearance="success">verified</Lozenge> : <Lozenge appearance="default">unsigned</Lozenge>}
                  {h.actor_account_id ? <User accountId={h.actor_account_id} /> : <Text size="small">{h.actor_kind}</Text>}
                </Inline>
              ))}
            </Stack>
          </Stack>
        )}
      </ModalBody>
      <ModalFooter>
        {d?.status === 'ACTIVE' ? <Button appearance="warning" onClick={() => change('supersedeDecision')} isDisabled={busy}>Mark superseded</Button> : null}
        {d && d.status !== 'ACTIVE' ? <Button onClick={() => change('reactivateDecision')} isDisabled={busy}>Reactivate</Button> : null}
        <Button appearance="subtle" onClick={onClose}>Close</Button>
      </ModalFooter>
    </Modal>
  );
}

function Ledger() {
  const [filters, setFilters] = useState({ status: 'ACTIVE', query: '' });
  const [data, setData] = useState(null);
  const [extra, setExtra] = useState({ rows: [], more: false });
  const [open, setOpen] = useState(null);
  const [seed, setSeed] = useState({ busy: false, done: 0, total: 0, label: '', result: null });
  const [rescan, setRescan] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Panels are mounted up front, so Health is told to refetch whenever its tab is opened or a judgment changes the data.
  const [healthKey, setHealthKey] = useState(0);
  const bumpHealth = () => setHealthKey((k) => k + 1);

  const load = async (f = filters) => {
    const r = await call('listLedger', { ...f, offset: 0 });
    setData(r);
    setExtra({ rows: r.decisions, more: r.more });
  };
  useEffect(() => { load(); }, []);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const r = await call('listLedger', { ...filters, offset: extra.rows.length });
      setExtra((e) => ({ rows: [...e.rows, ...r.decisions], more: r.more }));
    } finally { setLoadingMore(false); }
  };

  // Sample content the loader created, so it can be removed again (two clicks: the second confirms).
  const [sample, setSample] = useState({ count: 0, confirm: false, removing: false, result: null });
  const [exp, setExp] = useState(null);
  const exportMd = async () => { setExp({ busy: true }); try { setExp(await call('exportLedger', { status: filters.status === 'ALL' ? 'ALL' : filters.status })); } catch (e) { setExp({ error: String(e?.message || e) }); } };
  const refreshSample = () => call('seedItems').then((r) => setSample((s) => ({ ...s, count: r?.count || 0 }))).catch(() => {});
  useEffect(() => { refreshSample(); }, []);
  const removeSampleContent = async () => {
    if (!sample.confirm) { setSample((s) => ({ ...s, confirm: true })); return; }
    setSample((s) => ({ ...s, removing: true }));
    try {
      const r = await call('seedRemove');
      setSample({ count: r.failed?.length ?? 0, confirm: false, removing: false, result: r });
      await load();
    } catch (e) {
      setSample((s) => ({ ...s, removing: false, confirm: false, result: { error: String(e?.message || e) } }));
    }
  };

  const rescanAll = async () => { setRescan('starting'); await call('rescanAll'); setRescan('started'); };

  // Sample content: one short call per step, with real progress.
  const seedDemo = async () => {
    try {
      setSeed({ busy: true, done: 0, total: 0, label: 'Preparing…', result: null });
      const { ctx, total } = await call('seedPrepare', {});
      let findings = 0;
      let existed = 0;
      const skipped = [];
      for (let i = 0; i < total; i++) {
        setSeed({ busy: true, done: i, total, label: `Step ${i + 1} of ${total}`, result: null });
        const r = await call('seedStep', { index: i, ctx });
        findings += r.findings || 0;
        if (r.existed) existed += 1;
        if (r.skipped) skipped.push(r.skipped);
      }
      const summary = { total, created: total - existed - skipped.length, existed, findings, space: ctx.spaceKey, skipped: skipped[0] || null };
      await call('seedFinish', { summary });
      refreshSample();
      setSeed({ busy: false, done: total, total, label: '', result: summary });
      await load();
    } catch (e) {
      setSeed({ busy: false, done: 0, total: 0, label: '', result: { error: String(e?.message || e) } });
    }
  };

  if (!data) return <Spinner label="Loading decisions" />;
  const s = data.stats || { decisions: {}, findings: {}, sources: 0 };
  const total = Object.values(s.decisions).reduce((a, b) => a + b, 0);
  const openConflicts = s.openDistinct ?? s.findings.OPEN ?? 0;

  const rows = extra.rows.map((d) => ({
    key: d.id,
    cells: [
      { key: 'statement', content: <Button appearance="subtle-link" onClick={() => setOpen(d.id)}>{d.statement.length > 110 ? `${d.statement.slice(0, 110)}…` : d.statement}</Button> },
      { key: 'source', content: d.containerUrl ? <Link href={d.containerUrl} openNewTab>{d.containerTitle}</Link> : <Text>{d.containerTitle}</Text> },
      { key: 'product', content: <Lozenge appearance={d.product === 'jira' ? 'inprogress' : 'new'}>{d.product}</Lozenge> },
      { key: 'status', content: <Lozenge appearance={STATUS[d.status]?.appearance}>{STATUS[d.status]?.label || d.status}</Lozenge> },
      { key: 'date', content: <Text size="small">{formatDate(d.decidedAt)}</Text> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Stack space="space.100">
          <Heading size="large">Decision Ledger</Heading>
          <Text>What your teams decided in Confluence and Jira, kept current automatically and checked against everything new.</Text>
        </Stack>
        <Button onClick={() => rovo.open({ ...AGENT, prompt: 'What needs my attention in the decision ledger right now?' })}>Ask Stare Decisis</Button>
      </Inline>
      <Inline space="space.200" shouldWrap>
        <Stat label="Active decisions" value={s.decisions.ACTIVE || 0} />
        <Stat label="Need attention" value={openConflicts} />
        <Stat label="Superseded" value={s.decisions.SUPERSEDED || 0} />
        <Stat label="Pages and issues checked" value={s.sources} />
      </Inline>

      {rescan === 'started' ? (
        <SectionMessage appearance="information" title="Re-scan started">
          <Text>Every page and work item is being re-checked in the background (about five per second). Refresh in a few minutes to see updated counts.</Text>
        </SectionMessage>
      ) : null}

      {seed.busy ? (
        <SectionMessage appearance="information" title="Creating sample content">
          <Stack space="space.100">
            <Text>{seed.label}. Each page is created in your name and checked right away.</Text>
            <ProgressBar value={seed.total ? seed.done / seed.total : 0} ariaLabel="Sample content progress" />
          </Stack>
        </SectionMessage>
      ) : null}
      {seed.result ? (
        seed.result.error
          ? <SectionMessage appearance="error" title="Could not create sample content"><Text>{seed.result.error}</Text></SectionMessage>
          : <SectionMessage appearance="success" title="Sample content created">
            <Text>{seed.result.created === 0
              ? `The sample content is already in ${seed.result.space}, so nothing new was added. Open the “Needs attention” tab, or open any page called “Invoicing v2” and click Stare Decisis under its title.`
              : `${seed.result.created} items created in ${seed.result.space}${seed.result.existed ? ` (${seed.result.existed} were already there)` : ''}, ${seed.result.findings} new conflicts found. Open the “Needs attention” tab, or open any page called “Invoicing v2” and click Stare Decisis under its title.`}{seed.result.skipped ? ` Jira sample tickets were skipped: ${seed.result.skipped}` : ''}</Text>
          </SectionMessage>
      ) : null}

      <Tabs id="ledger-tabs" defaultSelected={openConflicts > 0 ? 0 : 1} onChange={(index) => { if (index === 4) bumpHealth(); }}>
        <TabList>
          <Tab>{openConflicts ? `Needs attention (${openConflicts})` : 'Needs attention'}</Tab>
          <Tab>Decisions</Tab>
          <Tab>Check a draft</Tab>
          <Tab>How it works</Tab>
          <Tab>Health</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={pad}>
            {total === 0 ? <Empty onSeed={seedDemo} busy={seed.busy} /> : <ConflictInbox onChanged={() => { load(); bumpHealth(); }} />}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            {total === 0 ? <Empty onSeed={seedDemo} busy={seed.busy} /> : (
              <Stack space="space.200">
                <Inline space="space.100" alignBlock="end">
                  <Box xcss={xcss({ width: '320px' })}>
                    <Textfield placeholder="Search decisions" onChange={(e) => { const q = e.target.value; setFilters((f) => ({ ...f, query: q })); }} />
                  </Box>
                  <Box xcss={xcss({ width: '200px' })}>
                    <Select
                      options={[{ label: 'Active', value: 'ACTIVE' }, { label: 'Superseded', value: 'SUPERSEDED' }, { label: 'Removed from source', value: 'RETRACTED' }, { label: 'All', value: 'ALL' }]}
                      value={{ label: STATUS[filters.status]?.label || 'All', value: filters.status }}
                      onChange={(o) => { const f = { ...filters, status: o.value }; setFilters(f); load(f); }}
                    />
                  </Box>
                  <Button onClick={() => load()}>Search</Button>
                </Inline>
                <DynamicTable
                  head={{ cells: [
                    { key: 'statement', content: 'Decision' }, { key: 'source', content: 'Source' },
                    { key: 'product', content: 'Where' }, { key: 'status', content: 'Status' }, { key: 'date', content: 'Decided' },
                  ] }}
                  rows={rows}
                  rowsPerPage={15}
                  emptyView="No decisions match."
                />
                {sample.confirm ? <Text size="small">Sample pages go to the Confluence trash and sample work items are deleted. Nothing else is touched.</Text> : null}
                {sample.result ? (
                  sample.result.error
                    ? <SectionMessage appearance="error" title="Could not remove the sample content"><Text>{sample.result.error}</Text></SectionMessage>
                    : <Text size="small">{`Removed ${sample.result.removed} sample item${sample.result.removed === 1 ? '' : 's'}${sample.result.alreadyGone ? ` (${sample.result.alreadyGone} were already gone)` : ''}${sample.result.failed?.length ? `. ${sample.result.failed.length} could not be removed: ${sample.result.failed[0]}` : '.'}`}</Text>
                ) : null}
                {exp && exp.markdown ? (
                  <Stack space="space.100">
                    <Text size="small">{`${exp.count} decision${exp.count === 1 ? '' : 's'} as Markdown. Select the text to copy it into a Confluence page or a document.${exp.more ? ' The first 200 are shown.' : ''}`}</Text>
                    <CodeBlock language="markdown" text={exp.markdown} />
                  </Stack>
                ) : null}
                {exp && exp.error ? <SectionMessage appearance="error" title="Could not export"><Text>{exp.error}</Text></SectionMessage> : null}
                {extra.more ? <Inline><Button onClick={loadMore} isDisabled={loadingMore}>{loadingMore ? 'Loading…' : 'Show more decisions'}</Button></Inline> : null}
                <Inline space="space.100">
                  <Button appearance="subtle" onClick={seedDemo} isDisabled={seed.busy}>{seed.busy ? 'Creating…' : 'Add sample content'}</Button>
                  {sample.count > 0 ? (
                    <Button appearance="subtle" onClick={removeSampleContent} isDisabled={seed.busy || sample.removing}>
                      {sample.removing ? 'Removing…' : sample.confirm ? `Click again to remove ${sample.count} sample items` : 'Remove sample content'}
                    </Button>
                  ) : null}
                  <Button appearance="subtle" onClick={rescanAll} isDisabled={rescan !== null}>{rescan === 'started' ? 'Re-scan started' : rescan ? 'Starting…' : 'Re-scan site'}</Button>
                  <Button appearance="subtle" onClick={exportMd} isDisabled={!!exp?.busy}>{exp?.busy ? 'Preparing…' : 'Export as Markdown'}</Button>
                </Inline>
              </Stack>
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <Stack space="space.150">
              <Text>Paste a plan, an RFC paragraph or a ticket description. Stare Decisis checks it against every active decision you can see.</Text>
              <CheckBox />
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <Stack space="space.150">
              <Text><Strong>1. Capture.</Strong> Confluence decision items (/decision) and sentences like “We chose Postgres over Mongo” in pages, comments, issues and issue comments become ledger entries automatically, with author and date.</Text>
              <Text><Strong>2. Guard.</Strong> Every page or work item that is created or edited is checked against active decisions. Reversals, conflicting choices and changed numbers show up under the page title, in the Jira issue panel and in “Needs attention”.</Text>
              <Text><Strong>3. Decide.</Strong> “Known, keep it” accepts a real conflict. “Not a conflict” hides a false alarm for good. Or mark the old decision superseded. Every change is audited and signed. In Jira, the “No open decision conflicts” workflow validator can block a transition until conflicts are judged.</Text>
              <Text><Strong>Both directions.</Strong> New content is checked against existing decisions, and a newly recorded decision is checked against existing content, so order never matters. Trashed, archived or deleted content stops counting automatically.</Text>
              <Text><Strong>4. Ask.</Strong> The Stare Decisis agent in Rovo, and any MCP client such as Claude Code, can list what needs attention, search decisions and check a plan before work starts. Changes made by agents need a preview and an explicit confirmation.</Text>
              <Text><Strong>Meaning, not just words.</Strong> A small language model bundled inside the app finds statements that mean the same thing in different words, for example “invoices in a document database” against “PostgreSQL over MongoDB for billing”. Rules then decide whether they really disagree, including permission flips (“no deploys on Fridays” versus “lifting the Friday ban”), clashing numbers, days, regions and licences, and different plans, teams or systems that only look alike.</Text>
              <Text><Strong>It shows its working.</Strong> Click <Strong>Why?</Strong> on any conflict to see what each side says, whether they share a subject, which rule fired, and the checks that could have cleared it. In <Strong>Check a draft</Strong>, tentative wording (“maybe we could…”) is only ever shown as a lower-confidence hint, never as a warning.</Text>
              <Text size="small">Nothing leaves Atlassian: detection runs on Forge using deterministic rules plus the bundled model, with no calls to outside services and nothing trained on your data. Chat answers use Rovo.</Text>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <HealthPanel refreshKey={healthKey} />
          </Box>
        </TabPanel>
      </Tabs>

      <ModalTransition>
        {open ? <DecisionModal id={open} onClose={() => setOpen(null)} onChanged={() => load()} /> : null}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Ledger />
  </React.StrictMode>,
);
