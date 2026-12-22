// Turns a finding into something a person can act on: how sure we are, why it matters, and what to do next.
//
// Pure and deterministic. The same words are used by the Confluence popup, the Jira sidebar, the ledger inbox,
// the Rovo agent and the MCP tools, so every surface gives the same advice.

const DAY = 86400000;

/** @returns {number|null} whole days between two dates, or null when the date is unknown */
export function ageInDays(date, now = Date.now()) {
  if (!date) return null;
  const t = typeof date === 'number' ? date : Date.parse(String(date).replace(' ', 'T'));
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null;
}

export function confidenceBand(score) {
  if (score >= 0.75) return { level: 'high', label: 'Very likely a real conflict' };
  if (score >= 0.55) return { level: 'medium', label: 'Probably a real conflict' };
  return { level: 'low', label: 'Worth a quick look, may be a false alarm' };
}

/**
 * @param {{relation:string, score:number, reason?:string, decision?:{decidedAt?:string, status?:string}}} f
 * @param {{now?:number, similarScope?:boolean}} [opts]
 */
export function explainFinding(f, { now = Date.now() } = {}) {
  const score = Number(f.score) || 0;
  const confidence = confidenceBand(score);
  const age = ageInDays(f.decision?.decidedAt, now);
  const reversal = f.relation === 'REVERSAL';

  const headline = f.relation === 'POSSIBLE'
    ? 'This may contradict an earlier decision. No fixed rule covers it: the second reader, a small model trained on business rules, read both sentences.'
    : reversal
    ? 'This goes against a decision that is still in force.'
    : 'This points a different way than an earlier decision on the same topic.';

  const points = [];
  if (f.reason) points.push(f.reason);
  if (age !== null) {
    if (age <= 90) points.push(`The earlier decision is recent (${age} day${age === 1 ? '' : 's'} old), so it is probably still the plan.`);
    else if (age > 365) points.push(`The earlier decision is over a year old (${Math.floor(age / 365)}+ year${age >= 730 ? 's' : ''}), so it may be out of date.`);
    else points.push(`The earlier decision is ${Math.round(age / 30)} months old.`);
  }
  if (/similar scope/i.test(f.reason || '') && score < 0.65) {
    points.push('The two may be about different products, teams or plans. Check the scope before acting.');
  }
  if (f.relation === 'CONFLICT' && /sets\s+\d/i.test(f.reason || '')) {
    points.push('The numbers differ for the same thing. One of them is probably wrong or newer.');
  }

  const nextSteps = [];
  if (confidence.level === 'low') {
    nextSteps.push('Read both sides. If they are about different things, choose “Not a conflict”. That also teaches the false-alarm rate.');
  } else if (age !== null && age > 365) {
    nextSteps.push('Ask the decision owner whether the old decision still holds.');
    nextSteps.push('If it does not, choose “The newer one” and the app updates the decision and everything that repeats it.');
  } else {
    nextSteps.push('Align this content with the decision, or talk to the decision owner before going ahead.');
    nextSteps.push('If this is a deliberate change, choose “The newer one” and the app updates the decision and everything that repeats it.');
  }
  nextSteps.push('If you already know about it and want to keep it, choose “Both, keep them”.');

  return { headline, confidence, points, nextSteps };
}

/** One paragraph for chat surfaces (Rovo, MCP). */
export function explainInWords(f, opts) {
  // Decisions on the same topic that were looked at and not warned about must not read like a conflict.
  if (f.flagged === false) {
    if (f.suspicion) return `Not certain enough to warn about. ${f.reason} Read both sides.`;
    return `${f.relation === 'DUPLICATE' ? 'Agrees with an earlier decision.' : 'Same topic as an earlier decision, no conflict found.'}${f.reason ? ` ${f.reason}` : ''}`;
  }
  const e = explainFinding(f, opts);
  return `${e.confidence.label}. ${e.headline} ${e.points.join(' ')} Next: ${e.nextSteps[0]}`;
}

/**
 * Where a decision currently stands, from the facts we hold: used by the "decision brief".
 * @param {{status:string, decidedAt?:string}[]} chain decisions on one topic, any order
 */
export function stanceOf(chain, { now = Date.now(), conflicts = [] } = {}) {
  const dated = chain.map((d) => ({ ...d, t: Date.parse(String(d.decidedAt || '').replace(' ', 'T')) || 0 })).sort((a, b) => b.t - a.t);
  const active = dated.filter((d) => d.status === 'ACTIVE');
  const current = active[0] || null;
  const replaced = dated.filter((d) => d.status === 'SUPERSEDED');
  const age = current ? ageInDays(current.decidedAt, now) : null;
  // "Contested" means decisions that actually disagree, not merely that there is more than one of them.
  const competing = conflicts.length > 0;
  const many = active.length > 1;
  return {
    current,
    replacedCount: replaced.length,
    competing,
    stale: age !== null && age > 365,
    ageDays: age,
    summary: !current
      ? 'No decision in force on this topic.'
      : competing
        ? `${active.length} decisions are in force on this topic and ${conflicts.length === 1 ? 'two of them disagree' : `${conflicts.length} pairs of them disagree`}: ${conflicts[0].reason} The newest is from ${current.decidedAt || 'an unknown date'}.`
        : many
          ? `${active.length} decisions are in force on this topic and they are consistent with each other. The newest is from ${current.decidedAt || 'an unknown date'}.`
          : `One decision is in force${age !== null ? `, ${age} day${age === 1 ? '' : 's'} old` : ''}${replaced.length ? `, replacing ${replaced.length} earlier one${replaced.length > 1 ? 's' : ''}` : ''}.`,
  };
}
