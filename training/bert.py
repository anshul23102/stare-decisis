"""A minimal BERT encoder in plain PyTorch. Parameter names match the standard checkpoint, so weights load by name."""
import torch, torch.nn as nn, torch.nn.functional as F

class M(nn.Module):
    """A bag of named submodules."""
    def __init__(module, /, **kw):
        nn.Module.__init__(module)
        for k, v in kw.items(): setattr(module, k, v)

class Layer(nn.Module):
    def __init__(self, d, h, ff, p):
        super().__init__()
        self.h, self.p = h, p
        self.attention = M(**{'self': M(query=nn.Linear(d, d), key=nn.Linear(d, d), value=nn.Linear(d, d)), 'output': M(dense=nn.Linear(d, d), LayerNorm=nn.LayerNorm(d, eps=1e-12))})
        self.intermediate = M(dense=nn.Linear(d, ff))
        self.output = M(dense=nn.Linear(ff, d), LayerNorm=nn.LayerNorm(d, eps=1e-12))
    def forward(self, x, bias):
        a = getattr(self.attention, 'self'); B, T, D = x.shape; k = D // self.h
        q, ke, v = (f(x).view(B, T, self.h, k).transpose(1, 2) for f in (a.query, a.key, a.value))
        w = F.dropout(torch.softmax(q @ ke.transpose(-1, -2) / k ** 0.5 + bias, -1), self.p, self.training)
        o = self.attention.output
        x = o.LayerNorm(x + F.dropout(o.dense((w @ v).transpose(1, 2).reshape(B, T, D)), self.p, self.training))
        return self.output.LayerNorm(x + F.dropout(self.output.dense(F.gelu(self.intermediate.dense(x))), self.p, self.training))

class Bert(nn.Module):
    def __init__(self, vocab=30522, d=384, layers=6, heads=12, ff=1536, positions=512, p=0.1):
        super().__init__()
        self.p = p
        self.embeddings = M(word_embeddings=nn.Embedding(vocab, d), token_type_embeddings=nn.Embedding(2, d), position_embeddings=nn.Embedding(positions, d), LayerNorm=nn.LayerNorm(d, eps=1e-12))
        self.encoder = M(layer=nn.ModuleList([Layer(d, heads, ff, p) for _ in range(layers)]))
    def forward(self, ids, mask, types):
        e = self.embeddings
        x = e.word_embeddings(ids) + e.token_type_embeddings(types) + e.position_embeddings(torch.arange(ids.shape[1], device=ids.device))[None]
        x = F.dropout(e.LayerNorm(x), self.p, self.training)
        bias = (1.0 - mask[:, None, None, :].to(x.dtype)) * -1e4
        for l in self.encoder.layer: x = l(x, bias)
        return x

class Judge(nn.Module):
    """Reads two sentences together: a decision and a statement. Classes: 0 different matter, 1 agrees, 2 contradicts."""
    def __init__(self, base, d=384, classes=3):
        super().__init__()
        self.bert, self.head = base, nn.Sequential(nn.Linear(2 * d, d), nn.Tanh(), nn.Dropout(0.1), nn.Linear(d, classes))
    def forward(self, ids, mask, types):
        x = self.bert(ids, mask, types); m = mask[..., None].to(x.dtype)
        return self.head(torch.cat([x[:, 0], (x * m).sum(1) / m.sum(1)], -1))
