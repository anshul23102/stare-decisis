// "Change a decision everywhere": write the new decision, see every sentence that still says the old thing, tick what to update,
// apply it page by page with real progress, and undo all of it if needed. The server side is src/rollout.js.
import React, { useState } from 'react';
import {
  Box, Button, ButtonGroup, Checkbox, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, ProgressBar, SectionMessage, Spinner, Stack, Strong, Text, TextArea, xcss,
} from '@forge/react';
import { call } from './api.js';

const row = xcss({ borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius', padding: 'space.150' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const Where = ({ item }) => (item.url ? <Link href={item.url} openNewTab>{item.title}</Link> : <Text>{item.title}</Text>);

async function ask(name, payload) {
  const r = await call(name, payload);
  if (r?.error) throw new Error(r.error);
  return r;
}

/** Undo a change page by page. Also used from the superseded decision in the ledger. */
export async function undoEverywhere(id, onStep) {
  for (let n = 0; n < 500; n++) {
    const r = await ask('undoRollout', { id });
    if (!r.left) return r;
    onStep?.(r.left);
  }
  return { left: 0 };
}

/**
 * @param {{decisionId?:string, findingId?:string, current?:string, label?:string, appearance?:string, onDone?:Function}} props
 *   from a conflict pass findingId (the newer sentence becomes the proposal); from the ledger pass decisionId and current
 */
export function ChangeButton({ decisionId, findingId, current, label = 'Change this decision', appearance = 'default', onDone }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('loading'); // loading | write | review | running | done | undone
  const [base, setBase] = useState(null); // { decisionId, current, newer, text, exact }
  const [text, setText] = useState('');
  const [plan, setPlan] = useState(null);
  const [off, setOff] = useState({}); // unticked rows
  const [progress, setProgress] = useState({ value: 0, label: '' });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const guard = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(String(e?.message || e)); } finally { setBusy(false); } };
  const start = () => {
    setOpen(true); setPlan(null); setOff({}); setResult(null); setError(null); setBase(null);
    if (!findingId) { setBase({ decisionId, current, exact: true }); setText(current); setStep('write'); return; }
    setStep('loading');
    guard(async () => { const r = await ask('proposeChange', { findingId }); setBase(r); setText(r.text); setStep('write'); });
  };
  const close = async () => { setOpen(false); if (['done', 'undone'].includes(step) || result) await onDone?.(); };
  const preview = () => guard(async () => { setPlan(await ask('planRollout', { decisionId: base.decisionId, text })); setOff({}); setStep('review'); });

  const ready = (plan?.items || []).filter((x) => x.status === 'ready');
  const person = (plan?.items || []).filter((x) => x.status === 'person');
  const history = (plan?.items || []).filter((x) => x.status === 'history');
  const ticked = ready.filter((x) => !off[x.i]);

  const run = () => guard(async () => {
    const pages = [...new Set(ticked.map((x) => x.containerKey))];
    const failed = [];
    let updated = 0;
    setStep('running');
    setProgress({ value: 0, label: 'Changing the decision itself' });
    try { await ask('startRollout', { id: plan.id }); } catch (e) { setStep('review'); throw e; }
    setResult({ updated: 0, failed, pages: 0 });
    for (let n = 0; n < pages.length; n++) {
      const mine = ticked.filter((x) => x.containerKey === pages[n]);
      setProgress({ value: (n + 1) / (pages.length + 1), label: `${n + 1} of ${pages.length}: ${mine[0].title}` });
      let results;
      try { results = (await ask('applyRollout', { id: plan.id, rows: mine.map((x) => x.i) })).results; } catch (e) { results = mine.map((x) => ({ i: x.i, ok: false, why: String(e?.message || e) })); }
      for (const r of results) { if (r.ok) updated += 1; else failed.push({ ...plan.items.find((x) => x.i === r.i), why: r.why }); }
    }
    await call('finishRollout', { id: plan.id }).catch(() => null);
    setResult({ updated, failed, pages: pages.length });
    setStep('done');
  });
  const undo = () => guard(async () => {
    setStep('running'); setProgress({ value: 0, label: 'Putting the old wording back' });
    try { const r = await undoEverywhere(plan.id, (left) => setProgress({ value: 1 / (left + 1), label: `${plural(left, 'step')} left` })); setResult((x) => ({ ...x, kept: r.kept || [] })); setStep('undone'); } catch (e) { setStep('done'); throw e; }
  });

  const title = { loading: 'Change this decision', write: 'Change this decision', review: 'What will change', running: 'Updating', done: 'Decision changed', undone: 'Change undone' }[step];
  return (
    <>
      <Button appearance={appearance} onClick={start}>{label}</Button>
      <ModalTransition>
        {open ? (
          <Modal onClose={busy ? () => {} : close} width="large">
            <ModalHeader><ModalTitle>{title}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.200">
                {step === 'loading' && !error ? <Spinner label="Reading both sides" /> : null}

                {step === 'write' && base ? (
                  <>
                    <Stack space="space.050"><Text><Strong>Decision today</Strong></Text><Text>{base.current}</Text></Stack>
                    {base.newer ? <Stack space="space.050"><Text><Strong>What the newer content says</Strong></Text><Text>{base.newer}</Text></Stack> : null}
                    <Stack space="space.050">
                      <Text><Strong>New decision</Strong></Text>
                      <TextArea defaultValue={text} onChange={(e) => { const v = e.target.value; setText(v); }} />
                      <Text size="small">{base.newer && !base.exact ? 'This is a starting point. Reword it so it says exactly what was decided.' : 'Change only what is different, so the app can tell what to look for.'}</Text>
                    </Stack>
                    {busy ? <Inline space="space.100" alignBlock="center"><Spinner size="small" /><Text size="small">Reading every page and work item that may repeat it…</Text></Inline>
                      : <Text size="small">Nothing changes yet. Next you see every page and work item that still says the old thing.</Text>}
                  </>
                ) : null}

                {step === 'review' && plan ? (
                  <>
                    <Box xcss={row}>
                      <Stack space="space.100">
                        <Inline space="space.100" alignBlock="center"><Lozenge appearance="inprogress">The decision</Lozenge>{plan.source.url ? <Link href={plan.source.url} openNewTab>{plan.source.title}</Link> : <Text>{plan.source.title}</Text>}</Inline>
                        <Text>Now: {plan.before}</Text>
                        <Text><Strong>After: {plan.after}</Strong></Text>
                      </Stack>
                    </Box>
                    <Heading size="small">{ready.length ? `${plural(ready.length, 'sentence')} still ${ready.length === 1 ? 'says' : 'say'} the old thing` : 'Nothing else says the old thing'}</Heading>
                    {ready.map((x) => (
                      <Box key={x.i} xcss={row}>
                        <Stack space="space.100">
                          <Inline space="space.100" alignBlock="center"><Checkbox label="Update" isChecked={!off[x.i]} onChange={(e) => { const on = e.target.checked; setOff((o) => ({ ...o, [x.i]: !on })); }} /><Where item={x} /></Inline>
                          <Text>Now: {x.before}</Text>
                          <Text><Strong>After: {x.after}</Strong></Text>
                          {x.checkApproval ? <Text size="small">Someone agreed to the old wording. Check that they are fine with this.</Text> : null}
                          {x.checkReason ? <Text size="small">The sentence gives a reason. It may need rewording by hand.</Text> : null}
                        </Stack>
                      </Box>
                    ))}
                    {person.length ? (
                      <Stack space="space.100">
                        <Heading size="small">{`${plural(person.length, 'sentence')} ${person.length === 1 ? 'needs' : 'need'} a person`}</Heading>
                        {person.map((x) => <Stack key={x.i} space="space.050"><Where item={x} /><Text>{x.before}</Text><Text size="small">{x.why}</Text></Stack>)}
                      </Stack>
                    ) : null}
                    {plan.settled.length ? <Text size="small">{`${plural(plan.settled.length, 'open conflict')} will close, because the content already fits the new decision.`}</Text> : null}
                    {history.length ? <Text size="small">{`Left alone on purpose: ${plural(history.length, 'sentence')} that ${history.length === 1 ? 'reports' : 'report'} what already happened (${history.slice(0, 2).map((x) => `“${x.before}”`).join(', ')}).`}</Text> : null}
                    {plan.hidden ? <Text size="small">{`${plan.hidden} more on pages you cannot open. They are flagged to the people who can.`}</Text> : null}
                    {plan.more ? <Text size="small">{`${plan.more} more are not shown. They appear in “Needs attention” afterwards.`}</Text> : null}
                    <Text size="small">Every edit is saved under your name, changes only the words shown, and can be undone for 30 days.</Text>
                  </>
                ) : null}

                {step === 'running' ? <Stack space="space.100"><Text>{progress.label}</Text><ProgressBar value={progress.value} ariaLabel="Progress" /><Text size="small">Please keep this window open.</Text></Stack> : null}

                {step === 'done' && result ? (
                  <>
                    <SectionMessage appearance="success" title={result.updated ? `The decision and ${plural(result.updated, 'sentence')} now agree` : 'The decision is changed'}>
                      <Text>{plan.after}</Text>
                    </SectionMessage>
                    {result.failed.length ? (
                      <SectionMessage appearance="warning" title={`${plural(result.failed.length, 'sentence')} could not be updated`}>
                        <Stack space="space.100">{result.failed.map((x) => <Stack key={x.i} space="space.0"><Where item={x} /><Text size="small">{x.why}</Text></Stack>)}</Stack>
                      </SectionMessage>
                    ) : null}
                    {person.length + result.failed.length + Object.values(off).filter(Boolean).length ? <Text size="small">What still disagrees with the new decision is listed under “Needs attention”.</Text> : null}
                  </>
                ) : null}
                {step === 'undone' ? <SectionMessage appearance="information" title="The old decision is back in force"><Text>{result?.kept?.length ? `Edited since, so left as they are: ${result.kept.join(', ')}.` : 'Every sentence is back to what it said before.'}</Text></SectionMessage> : null}
                {error ? <SectionMessage appearance="error" title={step === 'done' ? 'Could not undo everything' : 'Nothing was changed'}><Text>{error}</Text></SectionMessage> : null}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <ButtonGroup>
                {step === 'review' ? <Button onClick={() => { setError(null); setStep('write'); }} isDisabled={busy}>Back</Button> : null}
                {step === 'done' ? <Button onClick={undo} isDisabled={busy}>Undo everything</Button> : null}
                {step !== 'running' ? <Button appearance="subtle" onClick={close} isDisabled={busy}>{['done', 'undone'].includes(step) ? 'Done' : 'Cancel'}</Button> : null}
                {step === 'write' ? <Button appearance="primary" onClick={preview} isDisabled={busy || !text.trim() || text.trim() === base?.current?.trim()}>{busy ? 'Looking everywhere…' : 'Show what will change'}</Button> : null}
                {step === 'review' ? <Button appearance="primary" onClick={run} isDisabled={busy}>{ticked.length ? `Change the decision and ${plural(ticked.length, 'sentence')}` : 'Change the decision'}</Button> : null}
              </ButtonGroup>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </>
  );
}
