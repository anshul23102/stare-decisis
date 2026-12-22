# Third-party notices

Stare Decisis bundles two open-source components. Both ship inside the app package so nothing is fetched at run time.

## all-MiniLM-L6-v2 (sentence embedding model)

- Used for: finding restatements of a decision that share no keywords with it. Files: `assets/model_quantized.onnx` (8-bit quantized ONNX export) and `assets/vocab.json` (its WordPiece vocabulary).
- Author: the Sentence-Transformers project (UKP Lab / Hugging Face), based on Microsoft's MiniLM.
- License: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0
- Changes: none to the weights beyond the published 8-bit quantized ONNX conversion. Product names are masked in the text before embedding (our code, `src/semantic/mask.js`).

- Derived work: `assets/judge_quantized.onnx`, the second reader, starts from these weights and was trained further by us (see `training/`).

## ONNX Runtime Web (WebAssembly runtime)

- Used for: running the model above inside the Forge function. Files: `assets/ort.wasm.min.mjs`, `assets/ort-wasm-simd-threaded.mjs`, `assets/ort-wasm-simd-threaded.wasm`.
- Author: Microsoft Corporation and contributors.
- License: MIT License, https://github.com/microsoft/onnxruntime/blob/main/LICENSE
- Copyright (c) Microsoft Corporation.

## Everything else

The engine, the Forge app, the evaluation scripts and the documentation in this repository are original work written for Codegeist 2026. npm dependencies are listed in `package.json` and are used under their own licenses.
