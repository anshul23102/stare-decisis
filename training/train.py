"""Fine-tune the judge. usage: train.py <model dir> <train.jsonl> <out.pt> [epochs] [seed]. Progress is measured on the OLD evaluation sets only."""
import json, sys, time, random, numpy as np, torch, torch.nn.functional as F
from tokenizers import Tokenizer
from base_weights import load_base
from bert import Judge
mdir, path, outp = sys.argv[1:4]; EPOCHS = float(sys.argv[4]) if len(sys.argv) > 4 else 2; SEED = int(sys.argv[5]) if len(sys.argv) > 5 else 1
torch.manual_seed(SEED); random.seed(SEED); np.random.seed(SEED)
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
tok = Tokenizer.from_file(f'{mdir}/tokenizer.json'); tok.no_padding(); tok.enable_truncation(96)
def batch(pairs):
    es = tok.encode_batch([(a, b) for a, b in pairs]); n = max(len(e.ids) for e in es); n = (n + 7) // 8 * 8
    f = lambda k: torch.tensor([getattr(e, k) + [0] * (n - len(e.ids)) for e in es])
    return f('ids').to(dev), f('attention_mask').to(dev), f('type_ids').to(dev)
def load_eval():
    pos, neg = [], []
    for x in ('', '2', '3', '4', '5'):   # studied sets only; the sealed one is never read here
        d = json.load(open(f'../eval/business-unseen{x}.json'))
        for s, w in d['cases']:
            if w is not None: pos.append((d['ledger'][w], s))
            neg.append([(l, s) for i, l in enumerate(d['ledger']) if i != w])
    return pos, neg
def predict(model, pairs, bs=64):
    model.eval(); out = []
    with torch.no_grad():
        for i in range(0, len(pairs), bs): out.append(torch.softmax(model(*batch(pairs[i:i + bs])), -1).float().cpu().numpy())
    model.train(); return np.concatenate(out)
POS, NEG = load_eval(); flat = [p for g in NEG for p in g]; cuts = np.cumsum([0] + [len(g) for g in NEG])
DEV = json.load(open(path + '.dev.json')) if __name__ == '__main__' and __import__('os').path.exists(path + '.dev.json') else None
def report(model):
    if DEV:
        a, b = predict(model, [(d, s) for d, s, y in DEV['pairs'] if y == 2])[:, 2], predict(model, [(d, s) for d, s, y in DEV['pairs'] if y != 2] + [(d, s) for d, s, _ in DEV['hard']])[:, 2]
        print('  unseen families: ' + ' '.join(f'>{t}: {int((a > t).sum())}/{len(a)} found, {int((b > t).sum())}/{len(b)} wrong;' for t in (.5, .8, .9, .95)), flush=True)
    p = predict(model, POS)[:, 2]; q = predict(model, flat)[:, 2]; mx = np.array([q[a:b].max() for a, b in zip(cuts, cuts[1:])])
    return ' '.join(f'>{t}: {int((p > t).sum())}/{len(p)} found, {int((mx > t).sum())}/{len(mx)} wrong;' for t in (.5, .8, .9, .95, .98))
if __name__ == '__main__':
    rows = [json.loads(l) for l in open(path)]; hold, rows = rows[:3000], rows[3000:]
    model = Judge(load_base(f'{mdir}/model_quantized.onnx')).to(dev)
    if len(sys.argv) > 6: model.load_state_dict(torch.load(sys.argv[6]))   # continue from an earlier round
    BS = 64; CHUNK = 64 if len(model.bert.encoder.layer) <= 6 else 16; steps = int(len(rows) / BS * EPOCHS); head = [p for n, p in model.named_parameters() if n.startswith('head')]; body = [p for n, p in model.named_parameters() if not n.startswith('head')]
    opt = torch.optim.AdamW([{'params': body, 'lr': 4e-5}, {'params': head, 'lr': 3e-4}], weight_decay=0.01)
    sch = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, s / 300) * max(0.02, 1 - s / steps))
    t0 = time.time(); order = []; run = 0
    for step in range(steps):
        if not order: # batches of similar length: one long sentence would otherwise pad the whole batch
            ix = list(range(len(rows))); random.shuffle(ix)
            for i in range(0, len(ix), BS * 50): order += [c[j:j + BS] for c in [sorted(ix[i:i + BS * 50], key=lambda k: len(rows[k][0]) + len(rows[k][1]))] for j in range(0, len(c), BS)]
            random.shuffle(order)
        b = [rows[k] for k in order.pop()]
        ps = [((d.lower() if random.random() < .1 else d), (s[:-1] if random.random() < .15 else s)) for d, s, _ in b]
        opt.zero_grad(); loss = 0   # in chunks: the same gradient with less memory, so an 8 GB laptop stays usable
        for i in range(0, len(b), CHUNK):
            part = F.cross_entropy(model(*batch(ps[i:i + CHUNK])), torch.tensor([r[2] for r in b[i:i + CHUNK]], device=dev), label_smoothing=0.05, reduction='sum') / len(b)
            part.backward(); loss = loss + part.detach()
        if dev == 'mps' and step % 25 == 0: torch.mps.empty_cache()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step(); sch.step(); run += loss.item() if step % 20 == 0 else 0
        if (step + 1) % 400 == 0 or step + 1 == steps:
            h = predict(model, [(d, s) for d, s, _ in hold]).argmax(1); acc = (h == np.array([y for *_, y in hold])).mean()
            print(f'step {step+1}/{steps} {time.time()-t0:.0f}s loss {run/20:.3f} synthetic acc {acc:.3f} | {report(model)}', flush=True); run = 0
    torch.save({k: v.cpu() for k, v in model.state_dict().items()}, outp)
