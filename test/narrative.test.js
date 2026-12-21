import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDecisions, checkableStatements } from '../src/engine/extract.js';
import { findConflicts, LedgerIndex } from '../src/engine/conflict.js';

const dec = (t) => extractDecisions(t, { plain: true });

// Found by running the engine over all 749 Python PEPs (eval/stress-peps.mjs): narrative that matched loose cues.
test('narrative prose is not recorded as a decision', () => {
  for (const t of [
    'The idea of adding an enum type to Python is not new - :pep:`354` is a previous attempt that was rejected in 2005',
    'Per the results of the vote tracked in :pep:`8107`',
    'This PEP supplements rather than supersedes PEP 649',
    'The precedence for this was set with the Python 1.6 and 2.0 release',
    'After acceptance of this PEP, the following PEPs were rejected due to overlap:',
  ]) assert.equal(dec(t).length, 0, `should not be a decision: ${t}`);
});

test('real decisions with labels, actors and clauses are still read', () => {
  for (const t of [
    'A period was chosen over a hyphen as a separator so as to distinguish clearly that the level is not part of the version.',
    'Legal signed off on using DocuSign for all customer contracts going forward.',
    "ok we're going w/ Vite, webpack config gets deleted in this PR",
    'Line 3 will run two shifts instead of three from next Monday; this has been signed off by the plant manager.',
    'Quality sign-off: torque spec for the M8 bolts changes to 25 Nm across all lines.',
  ]) assert.ok(dec(t).length > 0 || checkableStatements(t, { plain: true }).length > 0, `should still be read: ${t}`);
});

test('an invented option ("pep change") cannot reverse a decision on almost no shared topic', () => {
  const idx = new LedgerIndex();
  const d = extractDecisions('We will use PostgreSQL over MongoDB for the billing service.', { plain: true, native: true })[0];
  idx.add('0', { ...d, status: 'ACTIVE' });
  const flagged = findConflicts(checkableStatements('This proposal will not change the packaging format.', { plain: true }), idx).filter((f) => f.flagged);
  assert.equal(flagged.length, 0);
});

test('a named option still reverses a decision (MongoDB against PostgreSQL)', () => {
  const idx = new LedgerIndex();
  const d = extractDecisions('We will use PostgreSQL over MongoDB for the billing service.', { plain: true, native: true })[0];
  idx.add('0', { ...d, status: 'ACTIVE' });
  assert.ok(findConflicts(checkableStatements('We will use MongoDB for the billing service.', { plain: true }), idx).some((f) => f.flagged));
});

test('document meta, history stated as fact, and code are not decisions', () => {
  for (const t of [
    'Throughout this specification, we will use the term "a callable" to mean "a function, method, class, or an instance with a call method"',
    'For brevity, we will use ExceptionGroup in code examples that are relevant to both',
    'Old APIs were deprecated since then, and the removal was scheduled in Python 4.0',
    'Pull changes to avoid a merge race',
    'Any changes to the document (except trivial language or typography fixes) must be made through the PEP process',
    "save_stdout = sys.stdout try: sys.stdout = mylogfile print 'this message goes to my log file'",
    '(Executive summary: I am not changing a thing; all variants are rejected.)',
  ]) assert.equal(dec(t).length, 0, `should not be a decision: ${t}`);
});

test('the same cues still read real decisions', () => {
  for (const t of ['Jenkins is retired and CI runs on GitHub Actions.', 'We will use Postgres for the billing service.', 'The release train moves to a fortnightly cadence.', 'The optparse module is deprecated and will not be developed further; development will continue with the argparse module']) {
    assert.ok(dec(t).length > 0, `should still be a decision: ${t}`);
  }
});
