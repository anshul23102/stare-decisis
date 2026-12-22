// BERT WordPiece tokenizer, the same algorithm the all-MiniLM-L6-v2 model was trained with.
// Written here (about 70 lines, no dependencies) so the app does not need to bundle a general tokenizer library.
//
//   normalise  clean control characters, put spaces around CJK characters, lowercase, strip accents
//   split      on whitespace, then every punctuation character becomes its own token
//   wordpiece  greedy longest match against the vocabulary, continuation pieces start with "##"

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}]/u;
const MARKS = /\p{Mn}/gu;
const isPunct = (ch) => {
  const c = ch.codePointAt(0);
  return (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126) || /\p{P}/u.test(ch);
};

function normalise(text) {
  let out = '';
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c === 0 || c === 0xfffd) continue;
    if (/\s/.test(ch)) { out += ' '; continue; }
    if (/\p{Cc}|\p{Cf}/u.test(ch)) continue;
    out += CJK.test(ch) ? ` ${ch} ` : ch;
  }
  return out.toLowerCase().normalize('NFD').replace(MARKS, '');
}

function pretokenise(text) {
  const tokens = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let cur = '';
    for (const ch of word) {
      if (isPunct(ch)) { if (cur) tokens.push(cur); tokens.push(ch); cur = ''; } else cur += ch;
    }
    if (cur) tokens.push(cur);
  }
  return tokens;
}

/**
 * @param {Record<string, number>} vocab token -> id (the "model.vocab" object of tokenizer.json)
 * @param {{maxLength?:number}} [opts]
 */
export function createTokenizer(vocab, { maxLength = 128 } = {}) {
  const UNK = vocab['[UNK]'], CLS = vocab['[CLS]'], SEP = vocab['[SEP]'];
  const piece = (word) => {
    if ([...word].length > 100) return [UNK];
    const out = [];
    let start = 0;
    const chars = [...word];
    while (start < chars.length) {
      let end = chars.length, found = null;
      while (start < end) {
        const sub = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
        if (Object.hasOwn(vocab, sub)) { found = vocab[sub]; break; }
        end -= 1;
      }
      if (found === null) return [UNK]; // the whole word becomes [UNK], as in BERT
      out.push(found);
      start = end;
    }
    return out;
  };
  return {
    encode(text) {
      const body = [];
      for (const w of pretokenise(normalise(text))) body.push(...piece(w));
      const ids = [CLS, ...body.slice(0, maxLength - 2), SEP];
      return { ids, mask: ids.map(() => 1), types: ids.map(() => 0) };
    },
    /** Two sentences read together: [CLS] a [SEP] b [SEP]. When too long, the longer side is cut first. */
    encodePair(a, b, max = maxLength) {
      const pieces = (t) => pretokenise(normalise(t)).flatMap(piece);
      const x = pieces(a), y = pieces(b);
      while (x.length + y.length > max - 3) (x.length > y.length ? x : y).pop();
      const ids = [CLS, ...x, SEP, ...y, SEP];
      return { ids, mask: ids.map(() => 1), types: ids.map((_, i) => (i < x.length + 2 ? 0 : 1)) };
    },
  };
}
