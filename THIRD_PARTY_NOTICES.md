# Third-party notices

Stare Decisis bundles three open-source components. They are in this repository and inside the app package, so nothing is downloaded at run time.
The full licence texts are in [`LICENSES/`](LICENSES/).

| Component | Used for | Files | Licence |
|---|---|---|---|
| **all-MiniLM-L6-v2**, by the Sentence-Transformers project, based on Microsoft's MiniLM | Finding sentences about the same thing in different words | `assets/model_quantized.onnx` (published 8-bit ONNX conversion, unchanged), `assets/vocab.json` | [Apache 2.0](LICENSES/all-MiniLM-L6-v2.Apache-2.0.txt) |
| **bge-small-en**, by the Beijing Academy of Artificial Intelligence (FlagEmbedding) | Starting point of our second reader, `assets/judge_quantized.onnx`. **Changed by us:** turned into a cross-encoder, trained further, and converted to 8 bits ([`training/`](training/README.md)) | `assets/judge_quantized.onnx` | [MIT](LICENSES/bge-small-en.MIT.txt) |
| **ONNX Runtime Web**, by Microsoft Corporation and contributors | Running both models inside the Forge function | `assets/ort.wasm.min.mjs`, `assets/ort-wasm-simd-threaded.mjs`, `assets/ort-wasm-simd-threaded.wasm` | [MIT](LICENSES/onnxruntime.MIT.txt) |

## Training data of the second reader

- [MultiNLI](https://cims.nyu.edu/~sbowman/multinli/) (Williams, Nangia and Bowman, 2018), a public set of sentence pairs labelled by people. Most of it is
  under the OANC's permissive licence; parts of the fiction section are under CC BY 3.0 and CC BY-SA 3.0. The data itself is not included here.
- Even-numbered [Python Enhancement Proposals](https://github.com/python/peps) (public domain).
- Business rules we wrote with the help of Claude, an AI assistant ([`training/`](training/README.md)).

No customer data was used.

## Everything else

The engine, the Forge app, the evaluations and the documentation are original work written for Codegeist 2026, with Claude (Anthropic) as a coding assistant.
npm dependencies are listed in `package.json` and used under their own licences.
