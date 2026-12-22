"""Real sentences as negatives: neighbouring sentences of the same Python Enhancement Proposal (public domain) share a subject and hardly ever
contradict each other. Only EVEN-numbered PEPs are used, so the odd-numbered ones stay unseen for eval/."""
import re, sys, glob, json, random
R = random.Random(3); rows = []
for f in sorted(glob.glob(sys.argv[1] + '/pep-*.rst')):
    n = int(re.search(r'pep-(\d+)', f)[1])
    if n % 2: continue
    paras = [re.sub(r'\s+', ' ', p) for p in open(f, errors='ignore').read().split('\n\n') if p and not p.startswith((' ', '.', '=', '-', '*', '#')) and '::' not in p and ':ref:' not in p]
    S = [s for p in paras for s in re.split(r'(?<=[.])\s+(?=[A-Z])', p) if 25 < len(s) < 170 and '`' not in s and '|' not in s and not re.search(r'\b(not|but|however|instead|rather|although|no longer|never|unlike|alternat|reject|previous|instead)\b', s, re.I)]
    for i in range(len(S) - 3):
        if R.random() < .5: rows.append([S[i], S[i + R.choice([1, 2, 3])], 0])
R.shuffle(rows)
with open(sys.argv[2], 'w') as o: [o.write(json.dumps(r) + '\n') for r in rows[:14000]]
print(len(rows)); print(*rows[:5], sep='\n')
