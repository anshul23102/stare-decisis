"""Round 3: natural rule families, look-alikes found by meaning, and plain prose. usage: round3.py <model dir> <syn.jsonl> <prose.jsonl> <out.jsonl>
Every 8th new family is held back in <out>.dev.json, so progress can be measured on rules the model has never seen in any wording."""
import json, re, sys, random, numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer
from families import families, F as OLD
mdir, syn, prose, outp = sys.argv[1:5]; R = random.Random(5)
SEALED = re.compile(r'loan car|terrace|visiting researcher|grant\b|scholarship|showroom|bread|ferry|microphone|board member|works council|clinic|crate|barcode|check(?:s|ed)? out|trimble|john deere|tractor|botanical|alarm code|recording|night flight|kayak|paddle|canoe|painting|hotline|\btips?\b', re.I)
def parse(text): return [[[s.strip() for s in p.split(' / ')] for p in l.split(' | ')] for l in text.strip().split('\n')]
new, old = parse(open('families2.txt').read()), parse(OLD)
new3 = parse(open('families3.txt').read()); help_ = parse(open('families4.txt').read())   # rules next to help-centre sentences
for l in new + new3 + help_ + old: assert len(l) == 4, l
clean = lambda fs: [[[s for s in p if not SEALED.search(s)] for p in f] for f in fs]
new, new3, old = [[f for f in clean(x) if f[0] and f[1]] for x in (new, new3, old)]
dev, train = new[::8] + new3[::8], [f for x in (new, new3) for i, f in enumerate(x) if i % 8] + clean(help_); new += new3
def pairs(fams, extra=True):
    out = []
    for rule, broken, fits, other in fams:
        for d in rule: out += [(d, s, 2) for s in broken] + [(d, s, 1) for s in fits] + [(d, s, 0) for s in other]
        if not extra: continue
        if fits: out += [(fits[0], s, 0) for s in other]
        if len(rule) > 1: out += [(rule[0], rule[1], 1), (rule[1], rule[0], 1)]
        out += [(b, rule[0], 2) for b in broken[:2]]
        if len(broken) > 1 and fits: out += [(b, o, 0) for b in broken[:1] for o in other[:1]]
    return out
s = ort.InferenceSession(f'{mdir}/model_quantized.onnx'); tok = Tokenizer.from_file(f'{mdir}/tokenizer.json'); tok.no_padding(); tok.enable_truncation(96)
def embed(ts):
    o = []
    for t in ts:
        ids = np.array([tok.encode(t).ids]); v = s.run(None, {'input_ids': ids, 'attention_mask': np.ones_like(ids), 'token_type_ids': np.zeros_like(ids)})[0].mean(1)[0]; o.append(v / np.linalg.norm(v))
    return np.array(o)
# two families about the same matter can really contradict each other: such pairs are not look-alikes
SAME = [r'\bdoors?\b|\bgates?\b', 'homework', r'\bdesks?\b', 'photo|picture|camera', r'\bdata\b', r'\bcash\b|\bcards?\b|\bcoins\b', r'support|on call|phone', 'decid|decision|vote', 'interview', r'\bdoctors?\b', 'recycl', 'password', 'dogs?\\b|pets?\\b', 'invoice', 'office on|at home|remote|working hours', 'signature|sign ', 'subscription', 'signed']
same = lambda a, b: any(re.search(p, a, re.I) and re.search(p, b, re.I) for p in SAME)
guide = [l.strip() for l in open('guide.txt') if l.strip()]
def mined(fams, pool, k, lo=0.25, hi=0.66):
    """The sentences of other families that sound most like a rule. Very close ones may really be about the same matter, so they are left out."""
    sents = [(x, i) for i, f in enumerate(pool) for part in f for x in part] + [(g, -1) for g in guide]; E = embed([x for x, _ in sents]); out = []
    for f in fams:
        own = {x for p in f for x in p}
        for d, v in zip(f[0], embed(f[0])):
            sim = E @ v; got = 0
            for j in np.argsort(-sim):
                if sents[j][0] in own or sim[j] > hi or same(d, sents[j][0]): continue
                if sim[j] < lo or got >= k: break
                out.append((d, sents[j][0], 0)); got += 1
    return out
fam = pairs(train); hard = mined(train, train + old, 14) + mined(old, train + old, 8)
pr = [json.loads(l) for l in open(prose)]; psent = [p[1] for p in pr]
rules = [r for f in train + old for r in f[0]]
wild = [(r, x, 0) for r in rules for x in R.sample(psent, 8) + R.sample(guide, 8)]
sy = [tuple(json.loads(l)) for l in open(syn)]; sy = [r for r in sy if not SEALED.search(r[0] + r[1])]; R.shuffle(sy)
oldp = [p for p in families() if not SEALED.search(p[0] + p[1])]
rows = fam * 7 + hard * 2 + wild + pr[:5000] + sy[:int(sys.argv[5]) if len(sys.argv) > 5 else 42000] + [p for p in oldp if p[2]] * 3 + [p for p in oldp if not p[2]]
R.shuffle(rows)
with open(outp, 'w') as o: [o.write(json.dumps(r) + '\n') for r in rows]
json.dump({'pairs': pairs(dev, False), 'hard': mined(dev, new + old, 14)}, open(outp + '.dev.json', 'w'))
json.dump(hard, open(outp + '.hard.json', 'w'))
from collections import Counter
print(len(train), 'families,', len(dev), 'held back;', len(fam), 'natural pairs,', len(hard), 'look-alikes,', len(wild), 'prose and guide pairs; all', len(rows), Counter(r[2] for r in rows))
