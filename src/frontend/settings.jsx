// Confluence administration > Stare Decisis: tune how conflicts are flagged and which spaces are indexed.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Text, Toggle,
} from '@forge/react';
import { call } from './api.js';

const SENSITIVITY = [
  { label: 'Strict: only what a fixed rule can prove (fewest warnings)', value: 'strict' },
  { label: 'Balanced: rules watch the site, the second reader helps when you ask (recommended)', value: 'balanced' },
  { label: 'Broad: the second reader also watches the site (many more warnings, most of them wrong)', value: 'broad' },
];
const CROSS_SCOPE = [
  { label: 'Down-weight decisions from other spaces (recommended)', value: 'down-weight' },
  { label: 'Only compare within the same space or project', value: 'same-scope-only' },
  { label: 'Treat every decision as site-wide', value: 'site-wide' },
];

function Settings() {
  const [state, setState] = useState(null);
  const [scopes, setScopes] = useState([]);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);

  useEffect(() => {
    call('getSettings').then(setState).catch((e) => setFailed(String(e?.message || e)));
    call('listScopes').then((sc) => setScopes(sc || [])).catch(() => {}); // the picker stays empty, the rest works
  }, []);

  if (failed) return <SectionMessage appearance="error" title="Could not load the settings"><Text>{failed}</Text></SectionMessage>;
  if (!state) return <Spinner label="Loading settings" />;
  const pick = (opts, v) => opts.find((o) => o.value === v);

  const save = async () => {
    setBusy(true);
    try { setSaved(await call('saveSettings', state)); } catch (e) { setSaved({ error: String(e?.message || e) }); } finally { setBusy(false); }
  };

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="large">Stare Decisis settings</Heading>
        <Text>Control how strictly new content is compared with recorded decisions, and which spaces Stare Decisis reads.</Text>
      </Stack>

      <Stack space="space.100">
        <Label labelFor="sensitivity">Sensitivity</Label>
        <Select inputId="sensitivity" options={SENSITIVITY} value={pick(SENSITIVITY, state.sensitivity)}
          onChange={(o) => setState((s) => ({ ...s, sensitivity: o.value }))} />
        <Text size="small">The second reader is a small language model trained for this app that runs inside it. Its findings say “May contradict a decision”. They never block a work item. On Balanced it speaks only when somebody checks a draft or asks an agent. On every level it can clear a warning that only looks like a conflict.</Text>
      </Stack>

      <Stack space="space.100">
        <Label labelFor="scope">Decisions from other spaces and projects</Label>
        <Select inputId="scope" options={CROSS_SCOPE} value={pick(CROSS_SCOPE, state.crossScope)}
          onChange={(o) => setState((s) => ({ ...s, crossScope: o.value }))} />
        <Text size="small">A billing decision in the Engineering space can still matter in a Product space, but usually less. A ticket is always compared with a page at full weight.</Text>
      </Stack>

      {state.jira ? (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Toggle id="comments" isChecked={state.comments !== false} onChange={(e) => { const on = e.target.checked; setState((s) => ({ ...s, comments: on })); }} />
            <Label labelFor="comments">Comment on a Jira ticket when it starts to contradict a decision</Label>
          </Inline>
          <Text size="small">One short comment for the reporter, when somebody creates or edits the ticket. It quotes nothing, becomes “Settled” once the question is answered, and is never written on service desk or finished tickets.</Text>
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Label labelFor="excluded">Spaces Stare Decisis should not read</Label>
        <Select inputId="excluded" isMulti options={scopes}
          value={scopes.filter((o) => state.excludedScopes.includes(o.value))}
          onChange={(vals) => setState((s) => ({ ...s, excludedScopes: (vals || []).map((v) => v.value) }))} />
        <Text size="small">Use this for help-centre, archive or personal spaces. Decisions already recorded from these spaces are retracted on the next re-scan.</Text>
      </Stack>

      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={save} isDisabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button>
      </Inline>

      {saved ? (
        saved.error
          ? <SectionMessage appearance="error" title="Not saved"><Text>{saved.error}</Text></SectionMessage>
          : <SectionMessage appearance="success" title="Settings saved"><Text>New and edited content uses these settings now. Run "Re-scan site" on the Decision Ledger page to apply them to existing content.</Text></SectionMessage>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Settings />
  </React.StrictMode>,
);
