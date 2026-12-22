// Shared UI Kit pieces for the Confluence byline popup, the Jira sidebar and the ledger page.
// UI Kit renders natively with Atlassian Design System components, so the app looks like Jira/Confluence.

import React, { useEffect, useState } from 'react';
import {
  Box, Button, ButtonGroup, Heading, Inline, Link, LinkButton, LoadingButton, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  SectionMessage, Spinner,
  Stack, Strong, Em, Text, User, EmptyState, TextArea, xcss,
} from '@forge/react';
import { rovo } from '@forge/bridge';
import { call } from './api.js';
import { ChangeButton } from './change.jsx';

export const AGENT = { type: 'forge', agentKey: 'precedent-agent', agentName: 'Stare Decisis' };

const quote = xcss({
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.discovery',
  paddingInlineStart: 'space.150',
  paddingBlock: 'space.050',
});

const RELATION_COPY = {
  REVERSAL: { label: 'Reverses a decision', appearance: 'removed' },
  CONFLICT: { label: 'Conflicts with a decision', appearance: 'moved' },
  POSSIBLE: { label: 'May contradict a decision', appearance: 'inprogress' },
  DUPLICATE: { label: 'Restates a decision', appearance: 'default' },
};

export function RelationLozenge({ relation }) {
  const c = RELATION_COPY[relation] || { label: relation, appearance: 'default' };
  return <Lozenge appearance={c.appearance}>{c.label}</Lozenge>;
}

export function Quote({ children }) {
  return (
    <Box xcss={quote}>
      <Text><Em>{`“${children}”`}</Em></Text>
    </Box>
  );
}

export function formatDate(s) {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "Why was this flagged?": what each layer of the engine saw, including the checks that could have cleared it. */
export function WhyButton({ id, label = 'Why?' }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const show = async () => { setOpen(true); if (!data) { try { setData(await call('whyFlagged', { id })); } catch (e) { setData({ error: String(e?.message || e) }); } } };
  return (
    <>
      <Button appearance="subtle" onClick={show}>{label}</Button>
      <ModalTransition>
        {open ? (
          <Modal onClose={() => setOpen(false)} width="large">
            <ModalHeader><ModalTitle>Why was this flagged?</ModalTitle></ModalHeader>
            <ModalBody>
              {!data ? <Spinner label="Reading both sides" /> : data.error ? (
                <SectionMessage appearance="error" title="Could not explain this"><Text>{data.error}</Text></SectionMessage>
              ) : (
                <Stack space="space.200">
                  <Stack space="space.050"><Text><Strong>{data.headline}</Strong></Text><Text size="small">{data.confidence}.</Text></Stack>
                  {data.steps.map((st, i) => (
                    <Stack key={i} space="space.050"><Heading size="xsmall">{`${i + 1}. ${st.title}`}</Heading><Text>{st.detail}</Text></Stack>
                  ))}
                  <Heading size="xsmall">Checks that could have cleared it</Heading>
                  {data.checks.map((c, i) => (
                    <Inline key={i} space="space.100" alignBlock="start">
                      <Lozenge appearance={c.cleared ? 'success' : 'default'}>{c.cleared ? 'Points the other way' : 'Did not clear it'}</Lozenge>
                      <Stack space="space.0"><Text><Strong>{c.name}</Strong></Text><Text size="small">{c.result}</Text></Stack>
                    </Inline>
                  ))}
                  <Text size="small">Worked out again just now, so it always matches the current engine. Nothing leaves Atlassian.</Text>
                </Stack>
              )}
            </ModalBody>
            <ModalFooter><Button appearance="subtle" onClick={() => setOpen(false)}>Close</Button></ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </>
  );
}

/** "Suggest a fix": shows the exact change, applies it as the clicking person, and offers undo. */
export function FixButton({ id, onDone, appearance = 'primary', label = 'Suggest a fix' }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [step, setStep] = useState('preview'); // preview | applied | undone
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (name, payload, then) => {
    setBusy(true); setError(null);
    try { const r = await call(name, payload); if (r?.error) setError(r.error); else then(r); } catch (e) { setError(String(e?.message || e)); } finally { setBusy(false); }
  };
  const show = () => { setOpen(true); setStep('preview'); setData(null); run('previewFix', { id }, setData); };
  // The list is refreshed only on close, so Undo stays within reach after applying.
  const close = async () => { setOpen(false); if (step !== 'preview') await onDone?.(step); };
  return (
    <>
      <Button appearance={appearance} onClick={show}>{label}</Button>
      <ModalTransition>
        {open ? (
          <Modal onClose={close}>
            <ModalHeader><ModalTitle>{step === 'applied' ? 'Fixed' : step === 'undone' ? 'Change undone' : 'Suggested fix'}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.200">
                {!data && !error ? <Spinner label="Working out the change" /> : null}
                {data && step === 'preview' ? (
                  <>
                    <Stack space="space.050"><Text><Strong>Now</Strong></Text><Quote>{data.before}</Quote></Stack>
                    <Stack space="space.050"><Text><Strong>After</Strong></Text><Quote>{data.after}</Quote></Stack>
                    <Text>Changes {data.changes.map((c) => `“${c.from}” to “${c.to}”`).join(' and ')}, to match the earlier decision:</Text>
                    <Quote>{data.decision}</Quote>
                    {data.checkReason ? <SectionMessage appearance="warning" title="Check the reason too"><Text>The sentence explains the old choice. Its reason may need rewriting by hand.</Text></SectionMessage> : null}
                    {data.checkApproval ? <SectionMessage appearance="warning" title="Check with whoever agreed to this"><Text>The sentence says someone approved or agreed to the old wording. Make sure they are fine with the corrected one.</Text></SectionMessage> : null}
                    <Text size="small">Only this sentence changes. It is saved under your name in the {data.where} history.</Text>
                  </>
                ) : null}
                {data && step === 'applied' ? <SectionMessage appearance="success" title={`The ${data.where} now matches the decision`}><Quote>{data.after}</Quote></SectionMessage> : null}
                {data && step === 'undone' ? <SectionMessage appearance="information" title="The original sentence is back"><Quote>{data.before}</Quote></SectionMessage> : null}
                {error ? <SectionMessage appearance="error" title={step === 'applied' ? 'Could not undo' : 'No change was made'}><Text>{error}</Text></SectionMessage> : null}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <ButtonGroup>
                {data && step === 'applied' ? <Button onClick={() => run('undoFix', { id }, () => setStep('undone'))} isDisabled={busy}>{busy ? 'Undoing…' : 'Undo'}</Button> : null}
                <Button appearance="subtle" onClick={close} isDisabled={busy}>{step === 'preview' ? 'Cancel' : 'Done'}</Button>
                {data && step === 'preview' ? <Button appearance="primary" onClick={() => run('applyFix', { id, after: data.after }, () => setStep('applied'))} isDisabled={busy}>{busy ? 'Applying…' : 'Apply this change'}</Button> : null}
              </ButtonGroup>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </>
  );
}

/**
 * "Which one is right?": the one question a conflict asks. Earlier one: correct the newer sentence. Newer one: change the decision, and
 * everything that repeats it. Both: accept it. Neither: it was a false alarm.
 */
export function Resolve({ finding: f, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const act = async (name) => {
    setBusy(name); setError(null);
    try { const r = await call(name, { id: f.id }); if (r?.error) setError(r.error); else await onChanged?.(name); } catch (e) { setError(String(e?.message || e)); } finally { setBusy(null); }
  };
  const askRovo = () => rovo.open({ ...AGENT,
    prompt: `This content says: "${f.statement}". An earlier decision (${f.decision.id}) says: "${f.decision.statement}". Explain the conflict, who decided it, and what I should do.` });
  const later = f.cameFirst ? f.decision.url : f.containerUrl;
  const named = (text, value) => (value ? `${text}: ${value}` : text);
  return (
    <Stack space="space.100">
      {f.cameFirst
        ? <Text>The other side is newer. {later ? <Link href={later} openNewTab>Open it</Link> : 'Open it'} to settle this there.</Text>
        : <Text><Strong>Which one is right?</Strong></Text>}
      <Inline space="space.100" shouldWrap alignBlock="center">
        {f.fixable ? <FixButton id={f.id} appearance="default" label={named('The earlier decision', f.values?.earlier)} onDone={onChanged} /> : null}
        {!f.fixable && !f.cameFirst && later ? <LinkButton href={later} target="_blank">The earlier decision (edit by hand)</LinkButton> : null}
        {f.changeable ? <ChangeButton findingId={f.id} label={named('The newer one', f.values?.newer)} onDone={onChanged} /> : null}
        {f.state === 'OPEN' ? <Button onClick={() => act('acknowledgeFinding')} isDisabled={!!busy}>{busy === 'acknowledgeFinding' ? 'Saving…' : 'Both, keep them'}</Button> : null}
        {f.state === 'OPEN' ? <Button appearance="subtle" onClick={() => act('dismissFinding')} isDisabled={!!busy}>{busy === 'dismissFinding' ? 'Saving…' : 'Not a conflict'}</Button> : null}
        <WhyButton id={f.id} />
        <Button appearance="subtle" onClick={askRovo}>Ask Rovo</Button>
      </Inline>
      {error ? <SectionMessage appearance="error" title="Could not save that"><Text>{error}</Text></SectionMessage> : null}
    </Stack>
  );
}

const Side = ({ label, date, title, url, children }) => (
  <Stack space="space.050">
    <Text size="small">{label}{date ? `, ${formatDate(date)}` : ''}{title ? ': ' : ''}{url ? <Link href={url} openNewTab>{title}</Link> : title}</Text>
    <Quote>{children}</Quote>
  </Stack>
);

const frame = xcss({ borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius', padding: 'space.200' });

/** One conflict: both sides in the order they were written, why they disagree, and the question. */
export function FindingCard({ finding: f, onChanged, inPlace = true }) {
  const d = f.decision;
  const here = { label: inPlace ? 'Here' : f.cameFirst ? 'Decided earlier' : 'Written later', title: inPlace ? '' : f.containerTitle || f.containerKey, url: inPlace ? '' : f.containerUrl, text: f.statement };
  const other = { label: f.cameFirst ? 'Written later' : 'Decided earlier', date: d.decidedAt, title: d.title, url: d.url, text: d.statement };
  return (
    <Box xcss={frame}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <RelationLozenge relation={f.relation} />
          {f.state === 'ACKNOWLEDGED' ? <Lozenge>Known, kept</Lozenge> : null}
          {f.explain ? <Text size="small">{f.explain.confidence.label}</Text> : null}
          {d.ownerAccountId ? <Inline space="space.050" alignBlock="center"><Text size="small">Decided by</Text><User accountId={d.ownerAccountId} /></Inline> : null}
        </Inline>
        {(f.cameFirst ? [here, other] : [other, here]).map((x) => <Side key={x.label} label={x.label} date={x.date} title={x.title} url={x.url}>{x.text}</Side>)}
        <Text>{f.reason}</Text>
        {f.learned ? <Text size="small">On this site, warnings like this were real about {f.learned.p}% of the time ({f.learned.basedOn} reviews).</Text> : null}
        <Resolve finding={f} onChanged={onChanged} />
      </Stack>
    </Box>
  );
}

export function DecisionList({ decisions }) {
  if (!decisions.length) return <Text>No decisions recorded here yet. Use the Confluence /decision element or write “We decided…”.</Text>;
  return (
    <Stack space="space.100">
      {decisions.map((d) => (
        // the label goes below: next to a long sentence in the narrow Jira sidebar it was cut off
        <Stack key={d.id}>
          <Text>{d.statement}</Text>
          <Text size="small">{d.source === 'native' ? 'Confluence decision item' : 'Found in the text'}</Text>
        </Stack>
      ))}
    </Stack>
  );
}

const ANSWERS = { acknowledgeFinding: 'Kept both. This no longer counts as open.', dismissFinding: 'Marked as not a conflict. It will not be raised again.' };
export const isAnswer = (how) => how in ANSWERS;

/** After "Both, keep them" or "Not a conflict": says what happened, with a way back. */
export function Answered({ answer, onUndone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!answer) return null;
  const undo = async () => {
    setBusy(true); setError(null);
    try { const r = await call('reopenFinding', { id: answer.id }); if (r?.error) setError(r.error); else await onUndone(); } catch (e) { setError(String(e?.message || e)); } finally { setBusy(false); }
  };
  return (
    <SectionMessage appearance={error ? 'error' : 'success'} title={error ? 'Could not undo that' : ANSWERS[answer.how]}>
      <Stack space="space.100">
        <Text>{error || `“${answer.statement}”`}</Text>
        <Inline><Button onClick={undo} isDisabled={busy}>{busy ? 'Undoing…' : 'Undo'}</Button></Inline>
      </Stack>
    </SectionMessage>
  );
}

/** Full view used by both the byline popup and the Jira sidebar. */
export function ContainerView() {
  const [state, setState] = useState({ loading: true });
  const load = async () => {
    try { setState({ loading: false, data: await call('getContainerView') }); }
    catch (e) { setState({ loading: false, error: String(e?.message || e) }); }
  };
  const [answer, setAnswer] = useState(null);
  const recheck = async () => {
    setState((s) => ({ ...s, rechecking: true, recheckError: null }));
    try { const r = await call('reindex'); if (r?.error) throw new Error(r.error); await load(); } catch (e) { setState((s) => ({ ...s, rechecking: false, recheckError: String(e?.message || e) })); }
  };
  const changed = (f) => async (how) => { setAnswer(isAnswer(how) ? { id: f.id, how, statement: f.statement } : null); await load(); };
  useEffect(() => { load(); }, []);

  if (state.loading) return <Spinner label="Checking decisions" />;
  if (state.error || state.data?.error) return <SectionMessage appearance="error" title="Stare Decisis could not load"><Text>{state.error || state.data.error}</Text></SectionMessage>;

  const { decisions, findings, indexedAt } = state.data;
  const open = findings.filter((f) => f.state === 'OPEN');
  return (
    <Stack space="space.200">
      <Answered answer={answer} onUndone={async () => { setAnswer(null); await load(); }} />
      {findings.length ? (
        <Stack space="space.150">
          <Heading size="small">{open.length ? `${open.length} possible conflict${open.length > 1 ? 's' : ''}` : 'Conflicts (acknowledged)'}</Heading>
          {findings.map((f) => <FindingCard key={f.id} finding={f} onChanged={changed(f)} />)}
        </Stack>
      ) : (
        <SectionMessage appearance="success" title="Consistent with earlier decisions">
          <Text>Nothing here contradicts an active decision you can see.</Text>
        </SectionMessage>
      )}
      <Stack space="space.100">
        <Heading size="small">Decisions recorded here ({decisions.length})</Heading>
        <DecisionList decisions={decisions} />
      </Stack>
      {state.recheckError ? <SectionMessage appearance="error" title="Could not re-check"><Text>{state.recheckError}</Text></SectionMessage> : null}
      <Inline space="space.100" rowSpace="space.100" alignBlock="center" spread="space-between" shouldWrap>
        <Text size="small">{indexedAt ? `Checked ${formatDate(indexedAt)}` : 'Not checked yet'}</Text>
        <ButtonGroup>
          <Button appearance="subtle" onClick={() => rovo.open({ ...AGENT, prompt: 'What has already been decided that is relevant to this page or work item?' })}>Ask Stare Decisis</Button>
          <Button onClick={recheck} isDisabled={state.rechecking}>{state.rechecking ? 'Re-checking…' : 'Re-check now'}</Button>
        </ButtonGroup>
      </Inline>
    </Stack>
  );
}

/** Findings that were understood but are not strong enough to flag: shown only when someone asks, never as a warning. */
const softHints = (res) => (res.findings || [])
  .filter((f) => !f.flagged && (f.suspicion || ((f.relation === 'CONFLICT' || f.relation === 'REVERSAL') && f.score >= 0.15)))
  .slice(0, 3);

const Source = ({ decision: d }) => (
  <Text size="small">{d.url ? <Link href={d.url} openNewTab>{d.title}</Link> : d.title}{d.decidedAt ? `, ${formatDate(d.decidedAt)}` : ''}</Text>
);

/** What a check found: firm conflicts first, then weaker hints, or a clear "nothing". onUse is given where the text can be edited. */
export function CheckResult({ res, onUse }) {
  const flagged = res.findings.filter((f) => f.flagged);
  const hints = softHints(res);
  const n = res.sentences;
  const scope = `${n} sentence${n === 1 ? '' : 's'} checked${res.decisionsInForce ? ` against ${res.decisionsInForce} decision${res.decisionsInForce === 1 ? '' : 's'} in force` : ''}.`;
  if (n === 0) {
    return <SectionMessage appearance="information" title="Nothing to check yet"><Text>This does not read as a plan or a rule. Write it as a full sentence, for example “Enterprise trials run for 30 days”.</Text></SectionMessage>;
  }
  return (
    <Stack space="space.150">
      {flagged.map((f, i) => (
        <SectionMessage key={i} appearance="warning" title={f.relation === 'POSSIBLE' ? 'May contradict an earlier decision' : 'Conflicts with an earlier decision'}>
          <Stack space="space.100">
            {n > 1 ? <Text>You wrote: “{f.statement}”</Text> : null}
            <Text><Strong>Already decided:</Strong></Text>
            <Quote>{f.decision.statement}</Quote>
            <Source decision={f.decision} />
            <Text>{f.reason}</Text>
            {f.suggestedRewrite ? (
              <Stack space="space.100">
                <Text><Strong>Write instead:</Strong> {f.suggestedRewrite}</Text>
                {onUse ? <Inline><Button onClick={() => onUse(f)}>Use this wording</Button></Inline> : null}
              </Stack>
            ) : null}
          </Stack>
        </SectionMessage>
      ))}
      {hints.length ? (
        <SectionMessage appearance="information" title={flagged.length ? 'Also worth a look (less certain)' : 'No firm conflict, but worth a look'}>
          <Stack space="space.100">
            {hints.map((f, i) => (
              <Stack key={i} space="space.050"><Quote>{f.decision.statement}</Quote><Source decision={f.decision} /><Text size="small">{f.reason}</Text></Stack>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}
      {!flagged.length && !hints.length ? <SectionMessage appearance="success" title="No conflict found"><Text>No decision in force that you can see contradicts this.</Text></SectionMessage> : null}
      <Text size="small">{scope}</Text>
    </Stack>
  );
}

/** "Check before you write": paste a plan or a sentence and see which decisions it would contradict. */
export function CheckBox({ examples = [] }) {
  const [text, setText] = useState('');
  const [box, setBox] = useState({ n: 0, start: '' }); // a new n remounts the field with new text
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { call('warmUp').catch(() => {}); }, []);
  const run = async (value = text) => {
    setBusy(true); setError(null); setRes(null);
    try { const r = await call('checkText', { text: value }); if (r?.error) setError(r.error); else setRes(r); } catch (e) { setError(String(e?.message || e)); } finally { setBusy(false); }
  };
  const fill = (value) => { setText(value); setBox((b) => ({ n: b.n + 1, start: value })); run(value); };
  return (
    <Stack space="space.200">
      <TextArea key={box.n} defaultValue={box.start} minimumRows={3} aria-label="Text to check" placeholder="Paste a plan, a proposal or a ticket description" onChange={(e) => { const v = e.target.value; setText(v); }} />
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <LoadingButton appearance="primary" onClick={() => run()} isLoading={busy} isDisabled={text.trim().length < 8}>Check against decisions</LoadingButton>
        {busy ? <Text size="small">Reading it against every decision…</Text> : null}
      </Inline>
      {examples.length ? (
        <Stack space="space.050">
          <Text size="small">Or try one of these:</Text>
          {examples.map((x) => <Inline key={x}><Button appearance="subtle" spacing="compact" onClick={() => fill(x)} isDisabled={busy}>{x}</Button></Inline>)}
        </Stack>
      ) : null}
      {error ? <SectionMessage appearance="error" title="Could not check this"><Text>{error}</Text></SectionMessage> : null}
      {res ? <CheckResult res={res} onUse={(f) => fill(text.includes(f.statement) ? text.replace(f.statement, () => f.suggestedRewrite) : f.suggestedRewrite)} /> : null}
    </Stack>
  );
}

/** The popup for text selected on a page: checks at once, nothing to fill in. */
export function SelectionCheck({ text }) {
  const [state, setState] = useState({ busy: true });
  const run = async () => {
    setState({ busy: true });
    try { const r = await call('checkText', { text }); setState(r?.error ? { error: r.error } : { res: r }); } catch (e) { setState({ error: String(e?.message || e) }); }
  };
  useEffect(() => { if (text.trim()) run(); else setState({ res: { sentences: 0, findings: [] } }); }, [text]);
  if (state.busy) return <Spinner label="Checking the selected text against decisions" />;
  if (state.error) return <SectionMessage appearance="error" title="Could not check this"><Stack space="space.100"><Text>{state.error}</Text><Inline><Button onClick={run}>Try again</Button></Inline></Stack></SectionMessage>;
  return <CheckResult res={state.res} />;
}

export function Empty({ onSeed, busy }) {
  return (
    <EmptyState
      header="Nothing recorded yet"
      description="Stare Decisis reads what your teams decided in Confluence and Jira, warns when something newer says the opposite, and helps you make both sides agree. To see it work now, load 7 sample pages and 4 work items (about 40 seconds). You can remove them with one button."
      primaryAction={<Button appearance="primary" onClick={onSeed} isDisabled={busy}>{busy ? 'Creating sample content…' : 'Load sample decisions'}</Button>}
    />
  );
}
