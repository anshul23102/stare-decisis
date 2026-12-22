"""Rebuild trainable float weights from an 8-bit MiniLM or bge-small file, so nothing has to be downloaded."""
import re, numpy as np, onnx, torch
from onnx import numpy_helper
from bert import Bert

def load_base(onnx_path):
    m = onnx.load(onnx_path)
    init = {i.name: numpy_helper.to_array(i) for i in m.graph.initializer}
    def deq(base):
        q, s, z = init[base + '_quantized'].astype(np.float32), init[base + '_scale'], init[base + '_zero_point'].astype(np.float32)
        return (q - z) * s
    sd = {n: v for n, v in init.items() if re.match(r'(embeddings|encoder)\.', n) and 'quantized' not in n and not n.endswith(('_scale', '_zero_point', 'position_ids'))}
    for n in ('word', 'token_type', 'position'):
        sd[f'embeddings.{n}_embeddings.weight'] = deq(f'embeddings.{n}_embeddings.weight')
    mats = sorted({n[:-10] for n in init if n.startswith('onnx::MatMul') and n.endswith('_quantized')}, key=lambda n: int(n.split('_')[-1]))
    parts = ['attention.self.query', 'attention.self.key', 'attention.self.value', 'attention.output.dense', 'intermediate.dense', 'output.dense']
    assert len(mats) % 6 == 0
    for i, n in enumerate(mats):
        sd[f'encoder.layer.{i // 6}.{parts[i % 6]}.weight'] = deq(n).T
    model = Bert(layers=len(mats) // 6)
    model.load_state_dict({k: torch.tensor(np.array(v)) for k, v in sd.items()}, strict=True)
    return model

if __name__ == '__main__':
    import sys, onnxruntime as ort
    from tokenizers import Tokenizer
    d = sys.argv[1]
    model = load_base(f'{d}/model_quantized.onnx').eval()
    tok = Tokenizer.from_file(f'{d}/tokenizer.json'); tok.no_padding()
    s = ort.InferenceSession(f'{d}/model_quantized.onnx')
    for t in ['Trials are capped at 14 days.', 'Customer invoices will be stored in a document database.']:
        ids = np.array([tok.encode(t).ids], dtype=np.int64); one, zero = np.ones_like(ids), np.zeros_like(ids)
        a = s.run(None, {'input_ids': ids, 'attention_mask': one, 'token_type_ids': zero})[0].mean(1)[0]
        with torch.no_grad(): b = model(torch.tensor(ids), torch.tensor(one), torch.tensor(zero)).mean(1)[0].numpy()
        print('cosine to the shipped model:', round(float(a @ b / np.linalg.norm(a) / np.linalg.norm(b)), 4))
