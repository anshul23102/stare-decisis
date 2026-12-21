// Zero tolerance: every generated metamorphic relation must hold (see eval/metamorphic.js for what they are).
// A failure prints the offending sentences, so a regression is immediately understandable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metamorphicReport } from '../eval/metamorphic.js';

for (const [name, r] of Object.entries(metamorphicReport)) {
  test(`metamorphic relation holds: ${name} (${r.total} cases)`, () => {
    assert.equal(r.fail, 0, `${r.fail}/${r.total} failed:\n  ${r.examples.join('\n  ')}`);
  });
}
