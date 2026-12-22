# Training the second reader

The second reader is `bge-small-en` (MIT, 12 layers) turned into a cross-encoder: it reads a decision and a sentence together and answers
*different matter*, *agrees* or *contradicts*. It is trained on a laptop in under an hour. No customer data and no paid service is involved.

It learns in two stages:

1. **General reasoning** from 190,000 short sentence pairs of [MultiNLI](https://cims.nyu.edu/~sbowman/multinli/) (Williams, Nangia and Bowman, 2018),
   a public set labelled by people. Most of it is under the OANC's permissive licence; parts of the fiction section are CC BY 3.0 and CC BY-SA 3.0. The data is not
   included here, only the script that selects from it.
2. **Our question**, from the text below, with 40,000 more MultiNLI pairs mixed in so the first stage is not forgotten.

| File | What it does |
|---|---|
| `mnli.py` | Picks short, written (not telephone) pairs from MultiNLI |
| `generate.py` | Writes labelled pairs from rule templates. Each contradiction comes with near-identical sentences that do not contradict |
| `families.py`, `families2.txt`, `families3.txt`, `families4.txt` | About 340 rule families in everyday wording: the rule, sentences that break it, that follow it, and that are about something else. **Drafted with the help of Claude, an AI assistant**, as were the evaluation sentences. `families4.txt` puts "we do not ..." rules next to help-centre steps |
| `guide.txt` | Ordinary how-to and status sentences that never contradict anything |
| `prose.py` | Neighbouring sentences from even-numbered Python Enhancement Proposals (public domain) as "no contradiction" |
| `round3.py` | Mixes all of this, adds the most similar-sounding sentences of other families as "different matter", and holds back every 8th family to measure progress on rules the model has never seen |
| `bert.py`, `base_weights.py` | The network in plain PyTorch, and its starting weights recovered from an 8-bit file |
| `train.py` | Trains it. Never reads the sealed exam |
| `errors.py`, `average.py` | Lists mistakes; averages rounds (not used for the current model) |
| `export.py` | Writes the 8-bit ONNX file (34 MB) that goes into `assets/judge_quantized.onnx` |

```
python3 mnli.py mnli_train.jsonl m1.jsonl 190000 && python3 mnli.py mnli_train.jsonl m2.jsonl 40000 190000
python3 generate.py syn.jsonl 31 && python3 prose.py <peps>/peps prose.jsonl
python3 round3.py <MiniLM folder> syn.jsonl prose.jsonl r.jsonl 30000 && cat m2.jsonl >> r.jsonl        # then shuffle
python3 train.py <bge-small folder> m1.jsonl n1.pt 1 51
python3 train.py <bge-small folder> r.jsonl n2.pt 1.3 52 n1.pt
python3 export.py <bge-small folder> n2.pt ../assets/judge_quantized.onnx
```

What was tried and dropped: the 6-layer MiniLM with more of our own sentences (caught fewer), the same 12-layer model without MultiNLI, and one more round after
this one (better on the exams we had studied, not on held-back rules). In December 2026 we also trained on 228 more rule families, 60 of them near-misses, and tried
blends and pairs of models that had to agree. None beat the current model on a sealed exam, so it stayed.
