// Confluence global page: the Decision Ledger for the whole site.
// Search and filter decisions, open one to see its context (Teamwork Graph), conflicts and audit history,
// check a draft against all decisions, or load sample content on a fresh site.

import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box, Button, CodeBlock, DynamicTable, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, Pressable, ProgressBar, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Tag, TagGroup, Text,
  Textfield, User, xcss,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import { call } from './api.js';
import { AGENT, Answered, CheckBox, Empty, FindingCard, Quote, RelationLozenge, formatDate, isAnswer } from './shared.jsx';
import { ChangeButton, undoEverywhere } from './change.jsx';

const pad = xcss({ paddingBlock: 'space.200' });
const bare = xcss({ backgroundColor: 'color.background.neutral.subtle', padding: 'space.0', textAlign: 'start' });
const card = xcss({ backgroundColor: 'color.background.neutral', borderRadius: 'border.radius', padding: 'space.200' });

const STATUS = {
  ACTIVE: { appearance: 'success', label: 'Active' },
  SUPERSEDED: { appearance: 'moved', label: 'Superseded' },
  RETRACTED: { appearance: 'removed', label: 'Removed from source' },
};

/** Sentences for the sample content: a hidden contradiction, a plain one, and one that is fine. */
const EXAMPLES = ['Trials for Enterprise customers can go on for as long as they like.', 'We will move billing to MongoDB next sprint.', 'Enterprise trials last one week for small customers.'];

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
  const [error, setError] = useState(null);
  useEffect(() => { call('getHealth').then((r) => { if (r?.error) throw new Error(r.error); setH(r); setError(null); }).catch((e) => setError(String(e?.message || e))); }, [refreshKey]);
  if (error) return <SectionMessage appearance="error" title="Could not load this"><Text>{error}</Text></SectionMessage>;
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
        <Stat label="Marked “Not a conflict”" value={r.dismissed} />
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
            <Text>{h.learning.summary} Every “Both, keep them” and “Not a conflict” teaches Stare Decisis what a real conflict looks like on this site.</Text>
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

/** Site-wide inbox: every open conflict, two decisions that disagree first, then strongest first, each with the same question. */
function ConflictInbox({ onChanged, refreshKey, takeFirst }) {
  const [state, setState] = useState({ loading: true, items: [], offset: 0, more: false, hidden: 0 });
  const [error, setError] = useState(null);
  const [answer, setAnswer] = useState(null);
  const loadPage = async (offset, append) => {
    try {
      const r = await (takeFirst() || call('listConflicts', { offset }));
      if (r?.error) throw new Error(r.error);
      setError(null);
      setState((s) => ({ loading: false, items: append ? [...s.items, ...r.conflicts] : r.conflicts, offset: offset + 25, more: r.more, hidden: (append ? s.hidden : 0) + r.hiddenByPermissions }));
    } catch (e) { setError(String(e?.message || e)); setState((s) => ({ ...s, loading: false })); }
  };
  useEffect(() => { loadPage(0, false); }, [refreshKey]);
  // A judged conflict leaves the list at once; a fix or a changed decision can settle several, so the list is read again.
  const changed = (f) => async (how) => {
    setAnswer(isAnswer(how) ? { id: f.id, how, statement: f.statement } : null);
    if (isAnswer(how)) setState((s) => ({ ...s, items: s.items.filter((c) => c.id !== f.id) }));
    else await loadPage(0, false);
    onChanged();
  };

  const undone = async () => { setAnswer(null); await loadPage(0, false); onChanged(); };

  if (state.loading) return <Spinner label="Loading conflicts" />;
  if (error) return <SectionMessage appearance="error" title="Could not load conflicts"><Text>{error}</Text></SectionMessage>;
  if (!state.items.length && !state.more) {
    return <Stack space="space.200"><Answered answer={answer} onUndone={undone} /><SectionMessage appearance="success" title="Everything agrees"><Text>No page or work item you can see contradicts a decision in force.{state.hidden ? ` ${state.hidden} more are hidden because you cannot open the page or the decision they involve.` : ''}</Text></SectionMessage></Stack>;
  }
  return (
    <Stack space="space.200">
      <Text>Two places say different things. Say which one is right, and the app updates the other. Two decisions that disagree come first.</Text>
      <Answered answer={answer} onUndone={undone} />
      {state.items.map((c) => <FindingCard key={c.id} finding={c} inPlace={false} onChanged={changed(c)} />)}
      {state.more ? <Inline><Button onClick={() => loadPage(state.offset, true)}>Show more</Button></Inline> : null}
      {state.hidden ? <Text size="small">{state.hidden} more are hidden because you cannot open the page or the decision they involve.</Text> : null}
    </Stack>
  );
}

function DecisionModal({ id, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);
  const load = async () => { try { setData(await call('getDecision', { id })); } catch (e) { setData({ error: String(e?.message || e) }); } };
  useEffect(() => { load(); }, [id]);
  const change = async (name) => {
    setBusy(true); setFailed(null);
    try { const r = await call(name, { decisionId: id, note: 'Changed from the ledger' }); if (r?.error) throw new Error(r.error); await load(); onChanged(); } catch (e) { setFailed(String(e?.message || e)); } finally { setBusy(false); }
  };

  const [undoing, setUndoing] = useState(null);
  const undo = async () => {
    setBusy(true); setUndoing('Putting the old wording back…');
    try { await undoEverywhere(data.rollout.id, (left) => setUndoing(`${left} step${left === 1 ? '' : 's'} left…`)); setUndoing(null); onChanged(); if (data.rollout.replaced) await load(); else onClose(); } catch (e) { setUndoing(String(e?.message || e)); } finally { setBusy(false); }
  };

  const d = data?.decision;
  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader><ModalTitle>Decision</ModalTitle></ModalHeader>
      <ModalBody>
        {!data ? <Spinner /> : data.error ? <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage> : (
          <Stack space="space.200">
            {failed ? <SectionMessage appearance="error" title="Nothing was changed"><Text>{failed}</Text></SectionMessage> : null}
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

            {data.rollout ? (
              <SectionMessage appearance="information" title="You changed this decision">
                <Stack space="space.100">
                  <Text>{`${data.rollout.replaced ? `It now reads: ${data.rollout.after}` : `Before, it read: ${data.rollout.before}`} (${data.rollout.sentences} other sentence${data.rollout.sentences === 1 ? '' : 's'} updated.)`}</Text>
                  <Inline space="space.100" alignBlock="center"><Button onClick={undo} isDisabled={busy}>Undo everything</Button>{undoing ? <Text size="small">{undoing}</Text> : null}</Inline>
                </Stack>
              </SectionMessage>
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
                <Inline space="space.100" alignBlock="center"><RelationLozenge relation={f.relation} />{f.container_url ? <Link href={f.container_url} openNewTab>{f.container_title}</Link> : <Text>{f.container_title}</Text>}</Inline>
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
        {d?.status === 'ACTIVE' ? <ChangeButton decisionId={d.id} current={d.statement} appearance="primary" onDone={async () => { await load(); onChanged(); }} /> : null}
        {d?.status === 'ACTIVE' ? <Button onClick={() => change('supersedeDecision')} isDisabled={busy}>No longer applies</Button> : null}
        {d && d.status !== 'ACTIVE' && !data.rollout ? <Button onClick={() => change('reactivateDecision')} isDisabled={busy}>Put back in force</Button> : null}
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
  const [inboxKey, setInboxKey] = useState(0);

  // The conflicts are asked for together with the ledger, so the page fills in one go. That answer is used once: later visits to the tab ask again.
  const [prefetched] = useState(() => { const p = call('listConflicts', { offset: 0 }); p.catch(() => {}); return { p }; });
  const takeFirst = () => { const { p } = prefetched; prefetched.p = null; return p; };
  const [loadError, setLoadError] = useState(null);
  const asked = useRef(0); // only the newest answer counts, so fast typing cannot show older results
  const load = async (f = filters) => {
    const n = ++asked.current;
    try {
      const r = await call('listLedger', { ...f, offset: 0 });
      if (n !== asked.current) return;
      if (r?.error) throw new Error(r.error);
      setLoadError(null); setData(r); setExtra({ rows: r.decisions, more: r.more });
    } catch (e) { if (n === asked.current) setLoadError(String(e?.message || e)); }
  };
  // The models load once the page is filled, so the first preview or check does not have to wait for them.
  useEffect(() => { load().then(() => call('warmUp')).catch(() => {}); }, []);
  // search as you type, a moment after the last key
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) return undefined;
    const t = setTimeout(() => load(filters), 350);
    return () => clearTimeout(t);
  }, [filters.query]);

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
      setInboxKey((k) => k + 1);
    } catch (e) {
      setSample((s) => ({ ...s, removing: false, confirm: false, result: { error: String(e?.message || e) } }));
    }
  };

  const rescanAll = async () => { setRescan('starting'); const r = await call('rescanAll'); setRescan(r?.already ? 'already' : 'started'); };
  // While a re-scan runs, the numbers and the list refresh by themselves for ten minutes.
  useEffect(() => {
    if (rescan !== 'started' && rescan !== 'already') return undefined;
    let n = 0;
    const t = setInterval(() => { if (++n > 20) { clearInterval(t); setRescan(null); return; } load(); setInboxKey((k) => k + 1); }, 30000);
    return () => clearInterval(t);
  }, [rescan]);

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
      setInboxKey((k) => k + 1);
    } catch (e) {
      setSeed({ busy: false, done: 0, total: 0, label: '', result: { error: String(e?.message || e) } });
    }
  };

  const problem = loadError ? <SectionMessage appearance="error" title="Could not load the decisions"><Stack space="space.100"><Text>{loadError}</Text><Inline><Button onClick={() => load()}>Try again</Button></Inline></Stack></SectionMessage> : null;
  if (!data) return problem || <Spinner label="Loading decisions" />;
  const s = data.stats || { decisions: {}, findings: {}, sources: 0 };
  const total = Object.values(s.decisions).reduce((a, b) => a + b, 0);
  const openConflicts = s.openDistinct ?? s.findings.OPEN ?? 0;

  const rows = extra.rows.map((d) => ({
    key: d.id,
    cells: [
      { key: 'statement', content: <Pressable xcss={bare} onClick={() => setOpen(d.id)}><Text weight="medium">{d.statement.length > 110 ? `${d.statement.slice(0, 110)}…` : d.statement}</Text></Pressable> },
      { key: 'source', content: d.containerUrl ? <Link href={d.containerUrl} openNewTab>{d.containerTitle}</Link> : <Text>{d.containerTitle}</Text> },
      { key: 'product', content: <Lozenge appearance={d.product === 'jira' ? 'inprogress' : 'new'}>{{ jira: 'Jira', confluence: 'Confluence' }[d.product] || 'By hand'}</Lozenge> },
      { key: 'status', content: d.disputed && d.status === 'ACTIVE' ? <Lozenge appearance="moved">Disputed</Lozenge> : <Lozenge appearance={STATUS[d.status]?.appearance}>{STATUS[d.status]?.label || d.status}</Lozenge> },
      { key: 'date', content: <Text size="small">{formatDate(d.decidedAt)}</Text> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Stack space="space.100">
          <Heading size="large">Decision Ledger</Heading>
          <Text>What your teams decided in Confluence and Jira. When something disagrees, say which one is right and everything else follows.</Text>
        </Stack>
        <Button onClick={() => rovo.open({ ...AGENT, prompt: 'What needs my attention in the decision ledger right now?' })}>Ask Rovo</Button>
      </Inline>
      <Inline space="space.200" shouldWrap>
        <Stat label="Active decisions" value={s.decisions.ACTIVE || 0} />
        <Stat label="Need attention" value={openConflicts} />
        <Stat label="Pages and tickets checked" value={s.sources} />
        <Stat label="Sentences corrected" value={s.corrected || 0} />
      </Inline>

      {problem}
      {rescan === 'started' || rescan === 'already' ? (
        <SectionMessage appearance="information" title={rescan === 'already' ? 'A re-scan started a moment ago' : 'Re-scan started'}>
          <Text>Every page and work item is being re-checked in the background (about two per second). This page refreshes by itself; you can also leave it.</Text>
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
              ? `Everything is already in ${seed.result.space}, so nothing was added.`
              : `${seed.result.created} item${seed.result.created === 1 ? '' : 's'} created in ${seed.result.space}${seed.result.existed ? ` (${seed.result.existed} were already there)` : ''}.`}{' Under “Needs attention”, find the Enterprise trial conflict and choose “The newer one” to see everything a changed decision touches.'}{seed.result.skipped ? ` Jira sample tickets were skipped: ${seed.result.skipped}` : ''}</Text>
          </SectionMessage>
      ) : null}

      <Tabs id="ledger-tabs" defaultSelected={openConflicts > 0 ? 0 : 1} onChange={(index) => { if (index === 4) bumpHealth(); if (index === 1) load(); }}>
        <TabList>
          <Tab>{openConflicts ? `Needs attention (${openConflicts})` : 'Needs attention'}</Tab>
          <Tab>Decisions</Tab>
          <Tab>Check a draft</Tab>
          <Tab>How it works</Tab>
          <Tab>Health</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={pad}>
            {total === 0 ? <Empty onSeed={seedDemo} busy={seed.busy} /> : <ConflictInbox takeFirst={takeFirst} refreshKey={inboxKey} onChanged={() => { load(); bumpHealth(); }} />}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            {total === 0 ? <Empty onSeed={seedDemo} busy={seed.busy} /> : (
              <Stack space="space.200">
                <Inline space="space.100" alignBlock="end">
                  <Box xcss={xcss({ width: '320px' })}>
                    <Textfield aria-label="Search decisions" placeholder="Search decisions" onChange={(e) => { const q = e.target.value; typed.current = true; setFilters((f) => ({ ...f, query: q })); }} />
                  </Box>
                  <Box xcss={xcss({ width: '200px' })}>
                    <Select
                      options={[{ label: 'Active', value: 'ACTIVE' }, { label: 'Superseded', value: 'SUPERSEDED' }, { label: 'Removed from source', value: 'RETRACTED' }, { label: 'All', value: 'ALL' }]}
                      value={{ label: STATUS[filters.status]?.label || 'All', value: filters.status }}
                      onChange={(o) => { const f = { ...filters, status: o.value }; setFilters(f); load(f); }}
                    />
                  </Box>
                </Inline>
                <DynamicTable
                  head={{ cells: [
                    { key: 'statement', content: 'Decision', width: 52 }, { key: 'source', content: 'Source', width: 22 },
                    { key: 'product', content: 'Where', width: 9 }, { key: 'status', content: 'Status', width: 8 }, { key: 'date', content: 'Decided', width: 9 },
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
                  <Button appearance="subtle" onClick={rescanAll} isDisabled={rescan !== null}>{rescan === 'started' || rescan === 'already' ? 'Re-scan started' : rescan ? 'Starting…' : 'Re-scan site'}</Button>
                  <Button appearance="subtle" onClick={exportMd} isDisabled={!!exp?.busy}>{exp?.busy ? 'Preparing…' : 'Export as Markdown'}</Button>
                </Inline>
              </Stack>
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <Stack space="space.150">
              <Text>Check a text before you publish it. On a published page you can also select a sentence, click <Strong>···</Strong> and choose <Strong>Check against decisions</Strong>.</Text>
              <CheckBox examples={sample.count > 0 ? EXAMPLES : []} />
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <Stack space="space.150">
              <Text><Strong>1. It remembers.</Strong> Decision items (/decision) and sentences like “Trials are capped at 14 days” or “We chose Postgres over Mongo” in Confluence pages, Jira work items and comments go into the ledger by themselves, with author and date.</Text>
              <Text><Strong>2. It notices.</Strong> Every new or edited page and work item is checked against the decisions in force, and every new decision against what is already written. Conflicts show under the page title, next to the details of a Jira work item, and in “Needs attention”.</Text>
              <Text><Strong>3. It asks one question: which one is right?</Strong> <Strong>The earlier decision:</Strong> see the corrected sentence and apply it. <Strong>The newer one:</Strong> change the decision, and see every other page and work item that still says the old thing, each with its exact new wording. Tick, apply, undo if needed. Sentences that report what already happened are left alone.</Text>
              <Text><Strong>4. It works where you work.</Strong> Ask the Stare Decisis agent in Rovo, or connect a coding agent through MCP: “What if we changed trials to 30 days?” In Jira, a workflow rule can stop a work item from moving on while a conflict is open.</Text>
              <Text><Strong>Meaning, not just words.</Strong> A small language model inside the app finds sentences about the same thing in different words. Rules then decide whether they really disagree, and keep different plans, teams, regions and exceptions apart. <Strong>Why?</Strong> on any conflict shows each step.</Text>
              <Text><Strong>A second reader, when you ask.</Strong> When you check a text yourself or ask the agent, a second small model that we trained for this app reads what the rules left open. It only ever says “May contradict”: you decide, and it never edits.</Text>
              <Text size="small">Nothing leaves Atlassian: detection runs on Forge using fixed rules and two small bundled models, with no calls to outside services and nothing trained on your data. Chat answers use Rovo.</Text>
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
