"""List the judge's mistakes on the OLD evaluation sets."""
import sys, torch
pt, T = sys.argv[2], float(sys.argv[3]); sys.argv = [sys.argv[0], sys.argv[1], '-', '-']
from train import *
m = Judge(load_base(f'{mdir}/model_quantized.onnx')).to(dev); m.load_state_dict(torch.load(pt))
print(report(m)); p = predict(m, POS)[:, 2]
for (d, s), v in zip(POS, p):
    if v <= T: print(f'MISS {v:.2f}  {d}  ||  {s}')
for g in NEG:
    q = predict(m, g)[:, 2]
    for (d, s), v in zip(g, q):
        if v > T: print(f'WRONG {v:.2f}  {d}  ||  {s}')
