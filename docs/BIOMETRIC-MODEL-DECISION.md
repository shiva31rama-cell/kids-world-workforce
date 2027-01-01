# Biometric model decision and integration plan

## Production scanner status clarification

The scanner source contains a continuous capture queue implementation for controlled evaluation, but the operator-facing control is disabled and labelled **Continuous auto-punch paused**. The enabled attendance path is single-scan: the operator reviews the matched employee name and profile photo and explicitly confirms the suggested check-in or check-out. Do not enable the dormant continuous-session action or treat queued capture code as permission to auto-record attendance. The two-blink Human liveness flow and MiniFASNet-V2 result remain diagnostic signals; neither is tamper-proof or certified presentation-attack detection.


This document records the current implementation boundary and the conditions required before replacing the existing face engine.

## Current implementation

The application still uses `@vladmandic/human@3.3.6` in the browser. The continuous scanner uses this same descriptor space and model version; it adds a two-blink capture gate, an in-memory processing queue and stricter multi-view comparison without changing the 1024-value descriptor contract or D1 schema.

### Quality-first capture

Each reference/live frame is checked for:
- Exactly one detected face.
- A fully visible face box.
- A minimum face-box width and height of 96 pixels at the current 720px maximum inference side.
- Mean face-crop luminance between 42 and 225.
- Laplacian sharpness variance of at least 8.

These are conservative starting heuristics, not trained or calibrated biometric thresholds. They can reject valid images on some cameras and can admit poor images on others. They must be evaluated and adjusted with a representative, consented set of devices and lighting conditions before operational reliance.

### Multi-sample enrollment

The Admin enrollment flow accepts the employee profile photo plus 2–4 additional photos (3–5 total samples). The current form:
1. Processes each selected image locally in the browser and requires exactly one face.
2. Applies the same face-framing and image-quality checks to every reference image.
3. Extracts a Human 1024-value descriptor for the front, left and right views (extra `other` samples may also be stored).
4. Uploads the additional reference photos to private R2 under the employee's face-sample prefix. The main profile photo is also stored in private R2.
5. Sends the descriptors and R2 object keys to the authenticated face-template API. The server separately AES-GCM encrypts the front descriptor and each additional view descriptor in D1.

The server requires a complete front/left/right set for attendance. It compares the live descriptor to each stored view and scores an employee using the mean of that employee's two strongest view similarities rather than trusting one unusually high view. It then ranks employees and applies the current match threshold and top-candidate margin. These thresholds are provisional and have not been calibrated against real genuine/impostor trials. No D1 schema migration is required for this scoring change.

### Performance diagnostics

The scanner reports local measurements for total face capture, pre-blink analysis, the two-blink challenge, post-blink analysis, GPS acquisition, server matching, frame count, average/max inference latency and final face-crop quality. Continuous mode captures one person at a time, waits for the person to leave the frame, and dispatches up to two server attendance jobs concurrently. A small face crop is held in browser memory while matching; it is discarded automatically after a verified save and retained locally for Admin review if matching or processing fails. It is never uploaded as attendance evidence. Timing values are diagnostics, not confidence scores.

## Descriptor encryption context binding (migration 0012)

Newly enrolled descriptors use AES-256-GCM with additional authenticated data binding ciphertext to the employee ID, model version, face view and encryption version. Moving a valid ciphertext to another employee or swapping front/left/right views therefore fails authentication. The D1 encryption_version columns distinguish new context-bound records (version 2) from existing legacy records (version 1).

Migration 0012 is additive. Existing version 1 descriptors remain decryptable during rollout; the next successful re-enrollment writes version 2 descriptors and updates that employee's template set. Do not remove version 1 decryption until a verified re-enrollment and backup/restore plan proves no legacy templates remain.

## Operational safeguard

The current scanner UI disables continuous auto-punch. The approved operational path is single-scan: verify the displayed employee/profile photo and explicitly confirm the suggested check-in or check-out. This safeguard remains until a consented onsite pilot measures false-accept and false-reject rates on the target phones and lighting conditions.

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

ONNX Runtime Web 1.31.1 is loaded lazily from a pinned CDN URL and uses the WASM execution provider with one thread for the current shadow adapter. Browser/device support is not uniform; the actual Android phones and browsers used by the workplace still need physical performance and compatibility tests.

### MiniFASNet-V2 anti-spoof diagnostic (implemented, shadow-only)

The canonical branch now includes `src/lib/minifasnet-shadow.ts`. The scanner invokes it asynchronously on one locally captured frame after the existing Human face/liveness check.

- Model: MiniFASNet-V2 ONNX, derived from Silent-Face-Anti-Spoofing `2.7_80x80_MiniFASNetV2`.
- Pinned artifact revision: `d29c87568ca9b5662da803b10f217c4db20b142b`.
- Artifact size: `1,744,116` bytes.
- SHA-256 verified in the browser before loading: `d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b`.
- Runtime: ONNX Runtime Web `1.31.1`, WASM provider, one thread.
- Preprocessing: a face-centred `2.7×` context crop, resize to `80×80`, BGR, NCHW, float32 values in `[0, 1]`.
- Output interpretation: three class scores ordered live, print attack, replay attack.
- Data path: the camera frame/crop stays in browser memory. The device downloads the pinned model artifact and runtime assets; it does not upload the captured frame for this diagnostic.
- Failure behavior: runtime, network, checksum or output errors appear as an unavailable diagnostic and do not block the existing matching or attendance flow.

The UI labels this result as shadow-only and displays its scores and timing for diagnostics. The score does not control attendance, is not an identity probability, is not a calibrated attack probability, and is not certified presentation-attack detection. Do not use a vendor or sample threshold as an attendance rule. Evaluate the pinned artifact independently on consented test participants, representative phone models and lighting, genuine/impostor trials, printed photos, screen replay and recorded video before considering any decision-path integration.

The adapter is intentionally separate from identity matching. It does not change the Human 1024-value descriptor, employee templates, server comparison, model-version contract or D1 schema. Existing enrolled employees do not need re-enrollment just because this shadow diagnostic was added. The artifact's licence and distribution terms still require the deploying organisation's legal review before commercial use.

## Why the production model has not been silently replaced

The current database stores descriptors from the Human model space. InsightFace/ArcFace, SFace, Facenet and other networks produce different descriptor dimensions and distributions. They cannot be substituted by changing one import: all enrolled employees would need re-enrollment, thresholds would need fresh calibration, and the matching endpoint must enforce the selected model version.

Likewise, an anti-spoof ONNX file cannot be safely plugged into the current flow without reproducing its expected face crop, resize, channel order, scaling and output interpretation. A wrong preprocessing pipeline can make a model appear to work while producing meaningless outputs.

No InsightFace or DeepFace recognition weights are bundled or downloaded. The MiniFASNet-V2 anti-spoof artifact is the explicitly documented exception: it is fetched from its pinned public artifact URL, checksum-verified and processed locally in the browser. The live camera frame is not uploaded by this adapter.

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

Face similarity, browser liveness, image-quality heuristics and GPS are supporting signals, not proof of identity or physical presence. The continuous capture queue remains in source for controlled evaluation, but its operator-facing control is disabled. The only enabled attendance path is single-scan: the operator reviews the matched employee and explicitly confirms each event. Because thresholds and liveness have not passed independent evaluation, do not enable unattended auto-attendance or use face/GPS alone as the basis for payroll, discipline or access decisions.
