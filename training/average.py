"""Average the weights of training rounds that continue from each other. usage: average.py <out.pt> <a.pt> <b.pt> [share of b, default 0.5]"""
import sys, torch
a, b = torch.load(sys.argv[2]), torch.load(sys.argv[3]); w = float(sys.argv[4]) if len(sys.argv) > 4 else 0.5
torch.save({k: a[k] * (1 - w) + b[k] * w for k in a}, sys.argv[1])
