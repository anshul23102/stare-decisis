// Which sentences of a page are checked at all. Pure, so the evaluations use exactly what the pipeline uses.

/** Is this statement worth checking on its own: does it name an option or an amount? */
export const isCheckable = (s) => (s.chosen?.length || s.rejected?.length || s.quantities?.length) > 0;

/** Sentences without a named option or an amount ("We will share customer emails with our vendor") that are checked per page. */
const MAX_PROSE_PER_CONTAINER = 60;

/** What is checked and stored for a page: everything naming an option or an amount, then other statements up to a cap that bounds cost. */
export function selectForCheck(statements) {
  const prose = statements.filter((s) => !isCheckable(s) && (s.subjectTerms || []).length >= 2).slice(0, MAX_PROSE_PER_CONTAINER)
    .map((s) => ({ ...s, unprompted: true })); // nobody asked about these sentences, so the engine wants a closer match
  return [...statements.filter(isCheckable), ...prose];
}
