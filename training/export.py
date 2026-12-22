"""Export the judge to ONNX and shrink it to 8 bits. usage: export.py <model dir> <judge.pt|-> <out.onnx>"""
import sys, os, torch
from base_weights import load_base
from bert import Judge
from onnxruntime.quantization import quantize_dynamic, QuantType
mdir, pt, out = sys.argv[1:4]
m = Judge(load_base(f'{mdir}/model_quantized.onnx'))
if pt != '-': m.load_state_dict(torch.load(pt))
m.eval()
class Probs(torch.nn.Module):
    def __init__(self): super().__init__(); self.m = m
    def forward(self, input_ids, attention_mask, token_type_ids): return torch.softmax(self.m(input_ids, attention_mask, token_type_ids), -1)
x = torch.ones(2, 12, dtype=torch.long); names = ['input_ids', 'attention_mask', 'token_type_ids']
torch.onnx.export(Probs(), (x, x, x * 0), out + '.f32', input_names=names, output_names=['probs'], dynamic_axes={**{n: {0: 'b', 1: 't'} for n in names}, 'probs': {0: 'b'}}, opset_version=14, dynamo=False)
quantize_dynamic(out + '.f32', out, weight_type=QuantType.QInt8, per_channel=True, reduce_range=False)
os.remove(out + '.f32'); print(round(os.path.getsize(out) / 1e6, 1), 'MB')
