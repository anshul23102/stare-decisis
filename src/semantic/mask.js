// What a statement is ABOUT, with the product names taken out.
//
// "Staff sign in with Azure AD" and "Our identity provider is Okta" are about the same thing, but the two names pull
// their embeddings apart, so the raw similarity is a low 0.30. Replace every known option name with a neutral word
// ("staff sign in with tool" / "our identity provider is tool") and the topic shows through: conflicting restatements
// then score a median 0.48 while look-alike distractors stay at or below 0.42, a gap the raw text does not have.
// Whether the two statements pick different options is decided by the rules, not by the embedding.

import { words, canonical, KNOWN_OPTIONS } from '../engine/text.js';
import { isClass } from '../engine/concepts.js';

export function maskOptions(text) {
  return words(text).map((w) => { const c = canonical(w); return KNOWN_OPTIONS.has(c) || isClass(c) ? 'tool' : w; }).join(' ');
}
