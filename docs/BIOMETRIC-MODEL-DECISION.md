# Biometric model decision and integration plan

This document records the current implementation boundary and the conditions required before replacing the existing face engine.

## Current implementation

The production application still uses `@vladmandic/human@3.3.6` in the browser. This commit adds quality gates, a multi-view enrollment descriptor and per-stage diagnostics without changing the existing 1024-value descriptor contract or the D1 schema.

### Quality-first capture

Each reference/live frame is checked for:
- Exactly one detected face.
- A fully visible face box.
- A minimum face-box width and height of 96 pixels at the current 720px maximum inference side.
- Mean face-crop luminance between 42 and 225.
- Laplacian sharpness variance of at least 8.

These are conservative starting heuristics, not trained or calibrated biometric thresholds. They can reject valid images on some cameras and can admit poor images on others. They must be evaluated and adjusted with a representative, consented set of devices and lighting conditions before operational reliance.

### Multi-sample enrollment

The Admin enrollment flow accepts the employee profile photo plus 2–4 additional photos (3–5 total samples). The helper:
1. Processes each selected image locally in the browser.
2. Requires exactly one face and applies the same framing/quality checks.
3. Extracts the existing Human 1024-value descriptor from every sample.
4. Averages the descriptors and L2-normalizes the result.
5. Sends only that pooled descriptor to the existing face-template API.

The additional sample images are not uploaded by this helper and are not persisted. The primary employee profile photo is still uploaded to private R2 as the employee profile image. The server continues to encrypt the pooled descriptor with AES-GCM in D1. No new D1 column or migration is introduced.

Pooling multiple views is a robustness hypothesis, not a proven accuracy improvement. It must be measured against single-photo enrollment using consenting test participants and genuine/impostor trials before it is used for consequential decisions.

### Performance diagnostics

The scanner reports local measurements for total face capture, pre-blink analysis, blink challenge, post-blink analysis, GPS acquisition, server matching, frame count, average/max inference latency and the final face-crop quality measurements. Timing values are diagnostics, not confidence scores.

## Candidate sources reviewed

### InsightFace

Repository: https://github.com/deepinsight/insightface

The InsightFace source code is MIT-licensed. Its published pretrained model packs are restricted to non-commercial research unless a separate model licence is obtained. Do not download, bundle or use its public pretrained model packs for a commercial/workplace attendance deployment without written permission or a suitable licence. The code can still inform the architecture and a separately licensed model can be evaluated.

### Silent-Face-Anti-Spoofing

Repository: https://github.com/minivision-ai/Silent-Face-Anti-Spoofing

The upstream project is Apache-2.0 licensed and provides MiniFASNet architectures, preprocessing, training/testing code and Android deployment examples. A third-party ONNX conversion is available at https://github.com/QingHeYang/Silent-Face-Anti-Spoofing-onnx and states that it follows the upstream Apache-2.0 licence. Before use, pin and inspect the exact ONNX artifact, checksum, input tensor, crop margin, channel order, normalization and output class mapping. The converter's small sample demonstration is not a substitute for an independent presentation-attack evaluation.

### DeepFace

Repository: https://github.com/serengil/deepface

DeepFace is an MIT-licensed Python framework that wraps multiple detection, recognition and anti-spoof models. It is useful as a research/benchmark harness, not itself a single face-recognition model. Each wrapped model and detector has its own licence and model provenance requirements. Selecting DeepFace does not automatically grant permission to use every model it can load.

### ONNX Runtime Web

Documentation: https://onnxruntime.ai/docs/tutorials/web/

ONNX Runtime Web supports browser inference with WebAssembly and browser-specific GPU execution providers. Browser/device support is not uniform. Any candidate model must be benchmarked on the actual Android devices and browsers used by this workplace. The first shadow adapter now uses ONNX Runtime Web 1.31.1 through its pinned browser script distribution and a pinned MiniFASNet-V2 ONNX artifact. It is deliberately isolated from the attendance decision path.

### MiniFASNet-V2 shadow-only integration

The app now has a non-blocking browser adapter in `src/lib/minifasnet-shadow.ts`.

- Model: MiniFASNet-V2 ONNX, derived from the Silent-Face-Anti-Spoofing `2.7_80x80_MiniFASNetV2` checkpoint.
- Artifact revision: `d29c87568ca9b5662da803b10f217c4db20b142b`.
- Artifact size: 1,744,116 bytes.
- SHA-256: `d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b`; the browser verifies both size and checksum before model loading.
- Runtime: ONNX Runtime Web 1.31.1, WASM execution provider, one thread. It is loaded lazily after the existing Human check passes.
- Preprocessing: one captured frame; face-centred 2.7× context crop; resize to 80×80; BGR, NCHW, float32, values in [0, 1].
- Output: three class scores in the order live, print attack, replay attack, as documented by the model card.
- Data path: the frame crop is processed locally in browser memory. The browser downloads the public model artifact and runtime assets from their pinned hosts; it does not upload the camera frame or face crop.
- Failure behavior: model/network/runtime errors are displayed as “unavailable” diagnostics. They do not block face matching, Admin review or attendance saving.

This integration is intentionally **shadow-only**. It runs once on one captured frame, reports the class scores and timing, and does not apply a pass/fail threshold. These scores are not calibrated probabilities of identity, not certified presentation-attack detection and not proof that a person is physically present. A single-frame MiniFASNet result must not replace the existing blink flow or Admin visual confirmation. Do not use this feature on children or non-consenting people; validation should use consenting adults and a documented test protocol.

The model card and its included LICENSE identify the converted artifact as Apache-2.0 and provide its provenance/checksum. Confirm upstream and distribution terms with the organization responsible for deployment before relying on it commercially.

## Why the production model has not been silently replaced

The current database stores descriptors from the Human model space. InsightFace/ArcFace, SFace, Facenet and other networks produce different descriptor dimensions and distributions. They cannot be substituted by changing one import: all enrolled employees would need re-enrollment, thresholds would need fresh calibration, and the matching endpoint must enforce the selected model version.

Likewise, an anti-spoof ONNX file cannot be safely plugged into the current flow without reproducing its expected face crop, resize, channel order, scaling and output interpretation. A wrong preprocessing pipeline can make a model appear to work while producing meaningless outputs.

No InsightFace or DeepFace model weights are bundled or downloaded. MiniFASNet-V2 is the exception: its pinned public ONNX artifact and ONNX Runtime Web assets are fetched lazily by the browser for shadow diagnostics only; the camera frame itself remains on-device and is not uploaded by this adapter.

## Required gate before a model migration

1. Select a model whose code, weights, training-data provenance and intended use are all appropriately licensed.
2. Pin exact artifact versions and SHA-256 checksums; store notices and model cards with the deployment.
3. Implement a versioned browser inference adapter with explicit preprocessing and output validation.
4. Create a consented test protocol across representative devices, lighting, poses, demographic groups and camera conditions.
5. Measure false match and false non-match rates at the intended operating point; calibrate thresholds from the test set, not vendor defaults.
6. Evaluate printed-photo, screen-replay and recorded-video presentations using an independent protocol. Browser-side signals must not be represented as tamper-proof or certified PAD.
7. Keep a documented migration and re-enrollment path. Never compare descriptors from different model versions.
8. Verify with browser network inspection that raw camera frames and additional enrollment photos are not uploaded unless a separately reviewed service explicitly requires them.
9. Complete employee notice, consent, retention, deletion, access-control and recovery reviews before any live pilot.

## Current safety boundary

Face similarity, browser liveness, image-quality heuristics and GPS are supporting signals, not proof of identity or physical presence. Keep Admin visual confirmation. Do not use this system as the sole basis for payroll, discipline or access decisions until an independent evaluation and a controlled pilot are complete.
