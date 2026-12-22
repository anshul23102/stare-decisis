"""Short sentence pairs from MultiNLI (Williams et al. 2018), for general reasoning before our own rules. usage: mnli.py <train.jsonl> <out.jsonl> <count> [skip]
entailment -> agrees, neutral -> different matter, contradiction -> contradicts. Telephone talk and long sentences are left out."""
import json, random, re, sys
src, out, n = sys.argv[1], sys.argv[2], int(sys.argv[3]); skip = int(sys.argv[4]) if len(sys.argv) > 4 else 0
rows = []
for l in open(src):
    r = json.loads(l); a, b = r['text1'].strip(), r['text2'].strip()
    if 4 <= len(a.split()) <= 24 and 3 <= len(b.split()) <= 20 and not re.search(r'\b(?:uh|um|yeah|you know|i guess)\b', a, re.I): rows.append((a, b, {0: 1, 1: 0, 2: 2}[r['label']]))
random.Random(3).shuffle(rows); part = rows[skip:skip + n]
with open(out, 'w') as o: [o.write(json.dumps(r) + '\n') for r in part]
print(len(rows), 'short pairs,', len(part), 'written')
