# Training the second reader

The second reader is `all-MiniLM-L6-v2` (Apache 2.0) turned into a cross-encoder: it reads a decision and a sentence together and answers
*different matter*, *agrees* or *contradicts*. It is trained on a laptop, from text generated here. No customer data, no third-party model
and no paid service is involved.

| File | What it does |
|---|---|
| `generate.py` | Writes about 170,000 labelled pairs from hand-written business rules. Each contradiction comes with near-identical sentences that do not contradict. Subjects used by the evaluation sets are banned. |
| `families.py` | About 2,500 more pairs from hand-written rule families in natural wording |
| `prose.py` | Adds about 8,000 pairs of neighbouring sentences from even-numbered Python Enhancement Proposals (public domain) as "no contradiction" |
| `bert.py`, `base_weights.py` | The network in plain PyTorch, and its starting weights recovered from the 8-bit file the app already ships (cosine 0.995 to the original output) |
| `train.py` | Trains it. Progress is measured on the older evaluation sets only |
| `average.py` | Averages the weights of two rounds: fewer false alarms than either alone on the older sets |
| `errors.py` | Lists its mistakes on those sets |
| `export.py` | Writes the 8-bit ONNX file (23 MB) that goes into `assets/judge_quantized.onnx` |

The shipped model is the average of two rounds; the second continues from the first on more kinds of rules.

```
# round 1
python3 generate.py train1.jsonl 11
python3 prose.py <peps>/peps prose.jsonl && cat prose.jsonl >> train1.jsonl    # then shuffle
python3 train.py <folder with model_quantized.onnx and tokenizer.json> train1.jsonl r1.pt 1.2 1
# round 2: a new seed, plus the rule families in families.py
python3 generate.py train2.jsonl 21                                            # add prose and families, then shuffle
python3 train.py <same folder> train2.jsonl r2.pt 1.0 2 r1.pt
# average and export
python3 average.py judge.pt r1.pt r2.pt
python3 export.py <same folder> judge.pt ../assets/judge_quantized.onnx
```

The generator grew between the rounds, so a re-run gives a similar model, not an identical file.
