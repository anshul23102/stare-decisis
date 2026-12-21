// Which words of a question does the ledger actually cover? Used so an answer can say, as a fact from the tools and not as a
// guess, "no recorded decision mentions pricing" instead of presenting a loosely related decision as if it were the answer.

import { terms } from './text.js';

// Question scaffolding that says nothing about the topic.
const SCAFFOLD = new Set(['decid', 'decision', 'decis', 'stand', 'plan', 'team', 'record', 'recorded', 'know', 'tell', 'show', 'find',
  'current', 'currently', 'latest', 'policy', 'rule', 'rules', 'agreed', 'agre', 'say', 'said', 'regard', 'regarding', 'around', 'topic']);

const stemOf = (t) => t.slice(0, 5);

/** The topic words of a question: stemmed, without stop words and question scaffolding. */
export function topicWords(query) {
  return [...new Set(terms(String(query || '')).filter((t) => t.length > 2 && !SCAFFOLD.has(t)).map(stemOf))];
}

/**
 * @param {string} query
 * @param {{statement?:string, containerTitle?:string, chosen?:string[], rejected?:string[]}[]} decisions the results returned
 * @returns {{queryWords:string[], uncovered:string[], matched:string[][]}} uncovered: topic words no result mentions;
 *   matched[i]: topic words result i mentions.
 */
export function coverage(query, decisions) {
  const queryWords = topicWords(query);
  const bag = (d) => new Set(terms(`${d.statement || ''} ${d.containerTitle || ''} ${(d.chosen || []).join(' ')} ${(d.rejected || []).join(' ')}`).map(stemOf));
  const bags = (decisions || []).map(bag);
  // Show the words as the person typed them ("pricing"), not the truncated matching stems ("pric").
  const raw = String(query || '').split(/[^A-Za-z0-9-]+/).filter(Boolean);
  const shown = (stem) => (raw.find((w) => (terms(w)[0] || '').slice(0, 5) === stem) || stem).toLowerCase();
  const matched = bags.map((b) => queryWords.filter((w) => b.has(w)).map(shown));
  const uncovered = queryWords.filter((w) => !bags.some((b) => b.has(w))).map(shown);
  return { queryWords: queryWords.map(shown), uncovered, matched };
}
