// Confluence global page: the Decision Ledger for the whole site.
// Search and filter decisions, open one to see its context (Teamwork Graph), conflicts and audit history,
// check a draft against all decisions, or load sample content on a fresh site.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Tag, TagGroup, Text,
  Textfield, User, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { CheckBox, Empty, Quote, formatDate } from './shared.jsx';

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

function HealthPanel() {
  const [h, setH] = useState(null);
  useEffect(() => { invoke('getHealth').then(setH); }, []);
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
  return (
    <Stack space="space.200">
      <Inline space="space.200" shouldWrap>
        <Stat label="Pages and issues tracked" value={total} />
        <Stat label="Indexed and current" value={h.sources.ACTIVE || 0} />
        <Stat label="Retracted (trashed, archived, deleted, excluded)" value={total - (h.sources.ACTIVE || 0) - (h.sources.ERROR || 0)} />
        <Stat label="Errors" value={h.sources.ERROR || 0} />
        <Stat label="Checkable statements stored" value={h.statements} />
      </Inline>
      <Text size="small">{h.lastRescan ? `Last ${h.lastRescan.action === 'RESCAN_STARTED' ? 're-scan' : 'sample load'}: ${formatDate(h.lastRescan.created_at)}` : 'No re-scan run yet.'} New and edited content is checked automatically through product events.</Text>
      {rows.length ? (
        <DynamicTable head={{ cells: [{ key: 'item', content: 'Item' }, { key: 'error', content: 'Last error' }, { key: 'when', content: 'When' }] }} rows={rows} />
      ) : <SectionMessage appearance="success" title="No indexing errors"><Text>Every tracked page and work item was indexed successfully.</Text></SectionMessage>}
    </Stack>
  );
}

function DecisionModal({ id, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => setData(await invoke('getDecision', { id }));
  useEffect(() => { load(); }, [id]);
  const change = async (name) => { setBusy(true); try { await invoke(name, { decisionId: id, note: 'Changed from the ledger' }); await load(); onChanged(); } finally { setBusy(false); } };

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
  const [open, setOpen] = useState(null);
  const [seed, setSeed] = useState({ busy: false, result: null });

  const load = async (f = filters) => setData(await invoke('listLedger', f));
  useEffect(() => { load(); }, []);

  const [rescan, setRescan] = useState(null);
  const rescanAll = async () => { setRescan('starting'); await invoke('rescanAll'); setRescan('started'); };

  const seedDemo = async () => {
    setSeed({ busy: true });
    try { setSeed({ busy: false, result: await invoke('seedDemo', {}) }); await load(); }
    catch (e) { setSeed({ busy: false, result: { error: String(e?.message || e) } }); }
  };

  if (!data) return <Spinner label="Loading decisions" />;
  const s = data.stats || { decisions: {}, findings: {}, sources: 0 };
  const total = Object.values(s.decisions).reduce((a, b) => a + b, 0);

  const rows = data.decisions.map((d) => ({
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
      <Stack space="space.100">
        <Heading size="large">Decision Ledger</Heading>
        <Text>Every decision your teams wrote down in Confluence and Jira, kept current automatically, and checked against everything new that gets written.</Text>
      </Stack>
      <Inline space="space.200" shouldWrap>
        <Stat label="Active decisions" value={s.decisions.ACTIVE || 0} />
        <Stat label="Open conflicts" value={s.findings.OPEN || 0} />
        <Stat label="Superseded" value={s.decisions.SUPERSEDED || 0} />
        <Stat label="Pages and issues checked" value={s.sources} />
      </Inline>

      {rescan === 'started' ? (
        <SectionMessage appearance="information" title="Re-scan started">
          <Text>Every page and work item is being re-checked in the background (about five per second). Refresh in a few minutes to see updated counts.</Text>
        </SectionMessage>
      ) : null}

      {seed.result ? (
        seed.result.error
          ? <SectionMessage appearance="error" title="Could not create sample content"><Text>{seed.result.error}</Text></SectionMessage>
          : <SectionMessage appearance="success" title="Sample content created"><Text>{`${seed.result.pages.length} pages in space ${seed.result.space} and ${seed.result.issues.length} work items, with ${seed.result.findings} conflicts detected.${seed.result.jiraError ? ` Jira: ${seed.result.jiraError}` : ''}`}</Text></SectionMessage>
      ) : null}

      <Tabs id="ledger-tabs">
        <TabList>
          <Tab>Decisions</Tab>
          <Tab>Check a draft</Tab>
          <Tab>How it works</Tab>
          <Tab>Health</Tab>
        </TabList>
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
                  <Button appearance="subtle" onClick={seedDemo} isDisabled={seed.busy}>{seed.busy ? 'Creating…' : 'Add sample content'}</Button>
                  <Button appearance="subtle" onClick={rescanAll} isDisabled={rescan !== null}>{rescan === 'started' ? 'Re-scan started' : rescan ? 'Starting…' : 'Re-scan site'}</Button>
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
              </Stack>
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <Stack space="space.150">
              <Text>Paste a plan, an RFC paragraph or a ticket description. Precedent checks it against every active decision you can see.</Text>
              <CheckBox />
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <Stack space="space.150">
              <Text><Strong>1. Capture.</Strong> Confluence decision items (/decision) and sentences like “We chose Postgres over Mongo” in pages, issues and comments become ledger entries automatically, with author and date.</Text>
              <Text><Strong>2. Guard.</Strong> Every page or work item that is created or edited is checked against active decisions. Reversals, conflicting choices and changed numbers show up under the page title and in the Jira issue panel.</Text>
              <Text><Strong>3. Resolve.</Strong> Acknowledge a conflict, or mark the old decision superseded. Every change is audited. In Jira, the "No open decision conflicts" workflow validator can block a transition until conflicts are resolved.</Text>
              <Text><Strong>Both directions.</Strong> New content is checked against existing decisions, and a newly recorded decision is checked against existing content, so order never matters. Trashed, archived or deleted content stops counting automatically.</Text>
              <Text><Strong>4. Ask.</Strong> The Precedent agent in Rovo, and any MCP client such as Claude Code, can search decisions and check a plan before work starts. Changes made by agents need a preview and an explicit confirmation.</Text>
              <Text size="small">Nothing leaves Atlassian: detection is deterministic and runs on Forge; reasoning uses Rovo.</Text>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={pad}>
            <HealthPanel />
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
