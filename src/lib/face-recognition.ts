import { runMiniFasNetShadow, type MiniFasNetShadowResult } from "@/lib/minifasnet-shadow";
type FaceDetection = {
  face?: Array<{
    embedding?: number[] | Float32Array;
    box?: [number, number, number, number];
    score?: number;
    faceScore?: number;
    boxScore?: number;
    real?: number;
    live?: number;
  }>;
  gesture?: Record<string, { gesture?: string }>;
};

type FaceEngine = {
  detect: (input: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement, config?: Record<string, unknown>) => Promise<FaceDetection>;
  warmup: () => Promise<unknown>;
};

declare global {
  interface Window {
    Human?: { Human: new (config: Record<string, unknown>) => FaceEngine };
  }
}

const HUMAN_VERSION = "3.3.6";
const HUMAN_SCRIPT = `https://cdn.jsdelivr.net/npm/@vladmandic/human@${HUMAN_VERSION}/dist/human.js`;
const HUMAN_MODELS = `https://cdn.jsdelivr.net/npm/@vladmandic/human@${HUMAN_VERSION}/models/`;
const MAX_INFERENCE_SIDE = 720;

let enginePromise: Promise<FaceEngine> | null = null;
let warmupPromise: Promise<void> | null = null;

async function loadEngine(): Promise<FaceEngine> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("Face recognition is available only in the browser.");
  }

  if (!enginePromise) {
    enginePromise = (async () => {
      if (!window.Human?.Human) {
        await new Promise<void>((resolve, reject) => {
          const existing = document.querySelector<HTMLScriptElement>('script[data-kids-world-human="true"]');
          if (existing) {
            if (existing.dataset.loaded === "true" && window.Human?.Human) {
              resolve();
            } else {
              existing.addEventListener("load", () => resolve(), { once: true });
              existing.addEventListener("error", () => reject(new Error("Face recognition library could not load. Check your internet connection.")), { once: true });
            }
            return;
          }

          const script = document.createElement("script");
          script.src = HUMAN_SCRIPT;
          script.async = true;
          script.crossOrigin = "anonymous";
          script.dataset.kidsWorldHuman = "true";
          script.onload = () => {
            script.dataset.loaded = "true";
            resolve();
          };
          script.onerror = () => reject(new Error("Face recognition library could not load. Check your internet connection."));
          document.head.appendChild(script);
        });
      }

      if (!window.Human?.Human) throw new Error("Face recognition library loaded but its browser engine was not found.");
      return createEngine();
    })().catch((error) => {
      enginePromise = null;
      warmupPromise = null;
      throw error;
    });
  }

  return enginePromise;
}

function createEngine(): FaceEngine {
  if (!window.Human?.Human) throw new Error("Face recognition library is unavailable.");

  return new window.Human.Human({
    backend: "webgl",
    debug: false,
    modelBasePath: HUMAN_MODELS,
    cacheModels: true,
    // Warm up face models only; body, hand and object models are disabled.
    warmup: "face",
    face: {
      enabled: true,
      // Attendance expects one person facing the scanner. Rotation search is unnecessary
      // and adds work on lower-powered phones.
      detector: { rotation: false, maxDetected: 2 },
      mesh: { enabled: true },
      description: { enabled: true },
      // Keep iris/gesture modules because the blink challenge depends on eye gestures.
      iris: { enabled: true },
      antispoof: { enabled: true },
      liveness: { enabled: true },
      emotion: { enabled: false },
      attention: { enabled: false },
      gear: { enabled: false },
    },
    gesture: { enabled: true },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    segmentation: { enabled: false },
  });
}

/**
 * Load and compile the configured face models once when the scanner opens.
 * Subsequent scans reuse this engine and the browser's IndexedDB model cache.
 */
export async function prepareFaceRecognition(): Promise<void> {
  const engine = await loadEngine();
  if (!warmupPromise) {
    warmupPromise = engine.warmup().then(() => undefined).catch((error) => {
      warmupPromise = null;
      throw error;
    });
  }
  await warmupPromise;
}

function drawOptimizedFrame(
  source: HTMLImageElement | HTMLVideoElement,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
): HTMLCanvasElement {
  const sourceWidth = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sourceHeight = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!sourceWidth || !sourceHeight) {
    throw new Error("The image or camera frame is not ready. Wait for it and try again.");
  }

  // Keep enough pixels for a useful face crop without repeatedly sending full-HD frames
  // through every model on slower phones.
  const scale = Math.min(1, MAX_INFERENCE_SIDE / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}



export type FaceImageQuality = {
  faceWidthPx: number;
  faceHeightPx: number;
  brightnessMean: number;
  sharpnessVariance: number;
  issue: string | null;
};

/**
 * Conservative image-quality gate. These are starting heuristics, not calibrated
 * biometric thresholds; validate them on the actual phone/camera population.
 */
function assessFaceImageQuality(
  canvas: HTMLCanvasElement,
  face: NonNullable<FaceDetection["face"]>[number],
): FaceImageQuality {
  const box = face.box;
  if (!box || box.length !== 4 || !box.every(Number.isFinite)) {
    return { faceWidthPx: 0, faceHeightPx: 0, brightnessMean: 0, sharpnessVariance: 0, issue: "Face framing could not be measured. Retake the image." };
  }

  const [rawX, rawY, rawWidth, rawHeight] = box;
  const x = Math.max(0, Math.floor(rawX));
  const y = Math.max(0, Math.floor(rawY));
  const right = Math.min(canvas.width, Math.ceil(rawX + rawWidth));
  const bottom = Math.min(canvas.height, Math.ceil(rawY + rawHeight));
  const width = right - x;
  const height = bottom - y;

  if (rawX < 0 || rawY < 0 || rawX + rawWidth > canvas.width || rawY + rawHeight > canvas.height) {
    return { faceWidthPx: width, faceHeightPx: height, brightnessMean: 0, sharpnessVariance: 0, issue: "Keep the whole face inside the camera frame." };
  }
  if (width < 96 || height < 96) {
    return { faceWidthPx: width, faceHeightPx: height, brightnessMean: 0, sharpnessVariance: 0, issue: "Move closer so the face is larger and clearer in the frame." };
  }

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return { faceWidthPx: width, faceHeightPx: height, brightnessMean: 0, sharpnessVariance: 0, issue: "Image quality could not be checked in this browser." };
  }

  const insetX = Math.floor(width * 0.12);
  const insetY = Math.floor(height * 0.12);
  const cropX = x + insetX;
  const cropY = y + insetY;
  const cropWidth = Math.max(1, width - insetX * 2);
  const cropHeight = Math.max(1, height - insetY * 2);
  const pixels = context.getImageData(cropX, cropY, cropWidth, cropHeight).data;
  const gray = new Uint8Array(cropWidth * cropHeight);
  let brightnessTotal = 0;

  for (let py = 0; py < cropHeight; py += 1) {
    for (let px = 0; px < cropWidth; px += 1) {
      const index = (py * cropWidth + px) * 4;
      const luminance = 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
      gray[py * cropWidth + px] = luminance;
      brightnessTotal += luminance;
    }
  }

  let laplacianTotal = 0;
  let laplacianSquaredTotal = 0;
  let sharpnessSamples = 0;
  const step = Math.max(1, Math.floor(Math.min(cropWidth, cropHeight) / 100));
  for (let py = 1; py < cropHeight - 1; py += step) {
    for (let px = 1; px < cropWidth - 1; px += step) {
      const index = py * cropWidth + px;
      const laplacian =
        gray[index - 1] + gray[index + 1] +
        gray[index - cropWidth] + gray[index + cropWidth] -
        4 * gray[index];
      laplacianTotal += laplacian;
      laplacianSquaredTotal += laplacian * laplacian;
      sharpnessSamples += 1;
    }
  }

  const brightnessMean = brightnessTotal / (cropWidth * cropHeight);
  const laplacianMean = sharpnessSamples ? laplacianTotal / sharpnessSamples : 0;
  const sharpnessVariance = sharpnessSamples
    ? Math.max(0, laplacianSquaredTotal / sharpnessSamples - laplacianMean * laplacianMean)
    : 0;

  let issue: string | null = null;
  if (brightnessMean < 42) issue = "The face is too dark. Move to brighter, even lighting.";
  else if (brightnessMean > 225) issue = "The face is overexposed. Avoid direct light or a bright window behind you.";
  else if (sharpnessVariance < 8) issue = "The image looks blurred. Hold the phone still and retake it.";

  return {
    faceWidthPx: width,
    faceHeightPx: height,
    brightnessMean: Math.round(brightnessMean),
    sharpnessVariance: Math.round(sharpnessVariance * 10) / 10,
    issue,
  };
}

/**
 * Creates one stable template from 3–5 separately captured views. Each source is
 * evaluated independently; only the normalized mean descriptor is sent/stored.
 * Source images remain in browser memory and are not uploaded by this helper.
 */
/**
 * Keep each camera angle as its own descriptor. Averaging front and side
 * descriptors can blur their differences and make matching less reliable.
 */
export async function extractFaceDescriptorsFromSamples(samples: Blob[]): Promise<number[][]> {
  if (samples.length < 3 || samples.length > 5) {
    throw new Error("Select 3–5 clear photos of the same employee: one straight-on and two to four side views.");
  }

  const descriptors: number[][] = [];
  for (let index = 0; index < samples.length; index += 1) {
    try {
      descriptors.push(await extractFaceDescriptor(samples[index]));
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The image was not suitable.";
      throw new Error(`Face sample ${index + 1} of ${samples.length}: ${detail}`);
    }
  }
  return descriptors;
}

/** Backwards-compatible helper for older callers that need a single pooled vector. */
export async function extractFaceDescriptorFromSamples(samples: Blob[]): Promise<number[]> {
  const descriptors = await extractFaceDescriptorsFromSamples(samples);
  const length = descriptors[0]?.length || 0;
  if (!length || descriptors.some((descriptor) => descriptor.length !== length)) {
    throw new Error("The face samples produced incompatible descriptors. Retake all samples.");
  }

  const mean = new Array<number>(length).fill(0);
  for (const descriptor of descriptors) {
    for (let index = 0; index < length; index += 1) mean[index] += descriptor[index] / descriptors.length;
  }

  const norm = Math.sqrt(mean.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm < 1e-8) {
    throw new Error("The face samples could not be combined consistently. Retake the samples.");
  }

  return mean.map((value) => value / norm);
}

function loadImage(blob: Blob): Promise<{ image: HTMLImageElement; revoke: () => void }> {
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ image, revoke: () => URL.revokeObjectURL(url) });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("The registered employee photo could not be read."));
    };
    image.src = url;
  });
}

function readDescriptor(embedding: number[] | Float32Array | undefined, context: string): number[] {
  if (!embedding || embedding.length !== 1024) {
    throw new Error(`${context} did not produce a valid face descriptor. Retake the photo in good lighting.`);
  }
  const descriptor = Array.from(embedding, Number);
  if (!descriptor.every((value) => Number.isFinite(value) && Math.abs(value) <= 10)) {
    throw new Error(`${context} produced an invalid face descriptor. Please retry.`);
  }
  return descriptor;
}

/**
 * Extracts a face descriptor from a registered image Blob or live video frame.
 * Frames are resized in browser memory and are not uploaded by this helper.
 */
export async function extractFaceDescriptor(source: Blob | HTMLVideoElement): Promise<number[]> {
  const engine = await loadEngine();
  let image: { image: HTMLImageElement; revoke: () => void } | null = null;
  try {
    const input = source instanceof Blob ? (image = await loadImage(source)).image : source;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the face image.");
    const frame = drawOptimizedFrame(input, canvas, context);
    const result = await engine.detect(frame);
    const faces = result.face || [];
    if (faces.length === 0) throw new Error("No face was detected. Use a clear, front-facing employee photo and try again.");
    if (faces.length !== 1) throw new Error("More than one face was detected. Use a photo containing only this employee.");
    const quality = assessFaceImageQuality(frame, faces[0]);
    if (quality.issue) throw new Error(quality.issue);
    return readDescriptor(faces[0].embedding, "Face recognition");
  } finally {
    image?.revoke();
  }
}

async function createFacePreviewBlob(
  frame: HTMLCanvasElement,
  face: NonNullable<FaceDetection["face"]>[number],
): Promise<Blob | null> {
  const box = face.box;
  if (!box || box.length !== 4 || !box.every(Number.isFinite)) return null;
  const marginX = box[2] * 0.18;
  const marginY = box[3] * 0.18;
  const left = Math.max(0, Math.floor(box[0] - marginX));
  const top = Math.max(0, Math.floor(box[1] - marginY));
  const right = Math.min(frame.width, Math.ceil(box[0] + box[2] + marginX));
  const bottom = Math.min(frame.height, Math.ceil(box[1] + box[3] + marginY));
  const sourceWidth = right - left;
  const sourceHeight = bottom - top;
  if (sourceWidth < 1 || sourceHeight < 1) return null;

  const scale = Math.min(1, 512 / Math.max(sourceWidth, sourceHeight));
  const preview = document.createElement("canvas");
  preview.width = Math.max(1, Math.round(sourceWidth * scale));
  preview.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = preview.getContext("2d");
  if (!context) return null;
  context.drawImage(frame, left, top, sourceWidth, sourceHeight, 0, 0, preview.width, preview.height);
  return new Promise((resolve) => preview.toBlob((blob) => resolve(blob), "image/jpeg", 0.82));
}

export type LiveFaceProgressUpdate = {
  message: string;
  elapsedMs: number;
  timeoutMs: number;
  framesAnalysed: number;
  detectedFaces: number;
  inferenceMs: number;
  averageInferenceMs: number;
};

export type LiveFaceProgress = (progress: LiveFaceProgressUpdate) => void;

export type FaceCaptureDiagnostics = {
  totalMs: number;
  preBlinkAnalysisMs: number;
  blinkChallengeMs: number;
  postBlinkAnalysisMs: number;
  averageInferenceMs: number;
  maxInferenceMs: number;
  framesAnalysed: number;
  finalQuality: Omit<FaceImageQuality, "issue">;
};

export type LiveFaceCapture = {
  descriptor: number[];
  /** Local-only crop used for short-lived operator review if no employee matches. */
  previewFrame: Blob | null;
  diagnostics: FaceCaptureDiagnostics;
  /** Separate anti-spoof diagnostic; never gates identity matching or attendance. */
  miniFasNetShadow: Promise<MiniFasNetShadowResult>;
};

/**
 * Bound a model call to the remaining scan time and allow the UI's cancel action
 * to release the scanner even if WebGL inference stops responding.
 */
function detectWithTimeout(
  engine: FaceEngine,
  input: HTMLCanvasElement,
  config: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<FaceDetection> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Face verification was cancelled. Retry the scan."));
      return;
    }
    if (timeoutMs <= 0) {
      reject(new Error("The face scan reached its time limit before another frame could be analysed."));
      return;
    }

    let settled = false;
    const timeoutError = new Error(
      "The face engine did not return an analysed frame before the 20-second scan limit. Reopen the camera; if it happens again, try another supported browser or device.",
    );
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      reject(timeoutError);
    }, timeoutMs);

    function onAbort() {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Face verification was cancelled. Retry the scan."));
    }

    signal?.addEventListener("abort", onAbort, { once: true });
    engine.detect(input, config).then(
      (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        reject(new Error(`Face engine analysis failed: ${error instanceof Error ? error.message : "Unknown browser inference error."}`));
      },
    );
  });
}

/**
 * Performs a quality-first capture, a two-blink challenge and two consecutive
 * anti-spoof/liveness checks. Browser signals are supplementary, not certified PAD.
 */
export async function captureLiveFaceDescriptor(
  video: HTMLVideoElement,
  onProgress: LiveFaceProgress = () => undefined,
  timeoutMs = 20000,
  signal?: AbortSignal,
): Promise<LiveFaceCapture> {
  const engine = await loadEngine();
  if (signal?.aborted) throw new Error("Face verification was cancelled.");
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
    throw new Error("The live camera is not ready. Wait for the preview and try again.");
  }

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not prepare the live camera frame.");

  const startedAt = performance.now();
  // The timer measures gaps between inference samples, not the true eyelid movement.
  // Mobile inference can be slower than 800ms, so allow a wider sampling window.
  const maxBlinkSampleGapMs = 2500;
  let blinkStartedAt: number | null = null;
  let blinkCompletedCount = 0;
  let blinkPassed = false;
  let passingLivenessFrames = 0;
  let firstQualifiedFaceAt: number | null = null;
  let blinkCompletedAt: number | null = null;
  let preBlinkAnalysisMs = 0;
  let postBlinkAnalysisMs = 0;
  let totalInferenceMs = 0;
  let maxInferenceMs = 0;
  let framesAnalysed = 0;
  let lastQuality: FaceImageQuality | null = null;
  let noFaceFrames = 0;
  let multipleFaceFrames = 0;
  let qualityRejectedFrames = 0;
  let lowConfidenceFrames = 0;
  let blinkFrames = 0;
  let livenessRejectedFrames = 0;
  let lastBlocker = "No camera frame has been analysed yet.";
  let lastDetectedFaces = 0;
  let lastInferenceMs = 0;
  const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const report = (
    message: string,
    detectedFaces = lastDetectedFaces,
    inferenceMs = lastInferenceMs,
  ) => {
    onProgress({
      message,
      elapsedMs: Math.min(timeoutMs, Math.max(0, Math.round(performance.now() - startedAt))),
      timeoutMs,
      framesAnalysed,
      detectedFaces,
      inferenceMs,
      averageInferenceMs: framesAnalysed ? Math.round(totalInferenceMs / framesAnalysed) : 0,
    });
  };
  const blinkCheckConfig = {
    face: {
      description: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
    },
  };
  const fullCheckConfig = {
    face: {
      description: { enabled: true },
      antispoof: { enabled: true },
      liveness: { enabled: true },
    },
  };
  const resetChallenge = () => {
    blinkStartedAt = null;
    blinkCompletedCount = 0;
    blinkPassed = false;
    passingLivenessFrames = 0;
  };

  report("Looking for one clear face. Centre your face in the guide.", 0, 0);

  while (performance.now() - startedAt < timeoutMs) {
    if (signal?.aborted) throw new Error("Face verification was cancelled. Retry the scan.");

    const frame = drawOptimizedFrame(video, canvas, context);
    const inferenceStartedAt = performance.now();
    // Avoid expensive descriptor/liveness inference until the blink challenge is complete.
    const remainingMs = timeoutMs - (performance.now() - startedAt);
    const result = await detectWithTimeout(
      engine,
      frame,
      blinkPassed ? fullCheckConfig : blinkCheckConfig,
      remainingMs,
      signal,
    );
    const inferenceMs = Math.round(performance.now() - inferenceStartedAt);
    framesAnalysed += 1;
    totalInferenceMs += inferenceMs;
    maxInferenceMs = Math.max(maxInferenceMs, inferenceMs);
    lastInferenceMs = inferenceMs;
    if (blinkPassed) postBlinkAnalysisMs += inferenceMs;
    else preBlinkAnalysisMs += inferenceMs;
    if (signal?.aborted) throw new Error("Face verification was cancelled. Retry the scan.");

    const faces = result.face || [];
    lastDetectedFaces = faces.length;
    report("Analysing camera frame…", faces.length, inferenceMs);
    if (faces.length === 0) {
      noFaceFrames += 1;
      lastBlocker = "No face detected in the latest camera frames.";
      resetChallenge();
      report("No face detected. Centre your face in the guide.", 0, inferenceMs);
      await sleep(60);
      continue;
    }
    if (faces.length !== 1) {
      multipleFaceFrames += 1;
      lastBlocker = "More than one face is visible. Keep only the employee inside the camera frame.";
      resetChallenge();
      report("Only one person should be visible in the camera.", faces.length, inferenceMs);
      await sleep(60);
      continue;
    }

    const face = faces[0];
    const quality = assessFaceImageQuality(frame, face);
    lastQuality = quality;
    if (quality.issue) {
      qualityRejectedFrames += 1;
      lastBlocker = quality.issue;
      resetChallenge();
      firstQualifiedFaceAt = null;
      blinkCompletedAt = null;
      report(quality.issue, 1, inferenceMs);
      await sleep(60);
      continue;
    }
    if (firstQualifiedFaceAt === null) firstQualifiedFaceAt = performance.now();
    // Human reports faceScore (mesh confidence) separately from boxScore
    // (detector confidence). A zero mesh score means "not available/invalid";
    // do not let nullish coalescing suppress a valid detector score.
    const faceConfidence = face.faceScore || face.boxScore || face.score || 0;
    if (faceConfidence < 0.6) {
      lowConfidenceFrames += 1;
      resetChallenge();
      lastBlocker = `Face confidence is low (mesh ${Number(face.faceScore || 0).toFixed(2)}, detector ${Number(face.boxScore || 0).toFixed(2)}).`;
      report("Face found, but the detection confidence is low. Move a little closer and improve the lighting.", 1, inferenceMs);
      await sleep(60);
      continue;
    }

    const gestures = Object.values(result.gesture || {}).map((item) => item.gesture || "");
    const blinkActive = gestures.includes("blink left eye") || gestures.includes("blink right eye");
    const facingCenter = gestures.includes("facing center");
    const lookingCenter = gestures.includes("looking center");
    const isLookingAtCamera = facingCenter && lookingCenter;
    const now = performance.now();

    // Require a centred gaze before the challenge starts. Once the eyelids close,
    // do not cancel the blink just because iris/centering gestures temporarily vanish.
    if (!blinkPassed && blinkStartedAt === null && !isLookingAtCamera) {
      lastBlocker = "Face is detected, but the face direction and eye gaze are not both centred.";
      report("Look directly at the camera and keep your face straight.", 1, inferenceMs);
      await sleep(60);
      continue;
    }

    if (blinkActive) {
      blinkFrames += 1;
      lastBlocker = "Waiting to detect the end of the blink. Open your eyes and look at the camera.";
      if (blinkStartedAt === null) {
        blinkStartedAt = now;
        passingLivenessFrames = 0;
      }
      report("Eye closure detected. Open your eyes.", 1, inferenceMs);
    } else if (blinkStartedAt !== null) {
      const blinkDuration = now - blinkStartedAt;
      blinkStartedAt = null;
      const validBlink = blinkDuration >= 10 && blinkDuration <= maxBlinkSampleGapMs;
      if (validBlink) {
        blinkCompletedCount += 1;
        blinkPassed = blinkCompletedCount >= 2;
        if (blinkPassed) blinkCompletedAt = performance.now();
      }
      passingLivenessFrames = 0;
      report(
        !validBlink
          ? "Blink was not sampled clearly. Please blink twice, one blink at a time."
          : blinkPassed
            ? "Two-blink challenge passed. Keep looking at the camera."
            : "First blink detected (1/2). Blink once more.",
        1,
        inferenceMs,
      );
      if (!validBlink) resetChallenge();
    }

    // Once a blink is recorded, wait for the eyes to return to camera centre before
    // running the more expensive descriptor and liveness models. Do not erase the blink.
    if (blinkPassed && !isLookingAtCamera) {
      lastBlocker = "Blink was detected; waiting for the face and gaze to return to centre.";
      report("Blink detected. Look straight at the camera again.", 1, inferenceMs);
      await sleep(60);
      continue;
    }

    const antiSpoofScore = Number(face.real ?? 0);
    const livenessScore = Number(face.live ?? 0);
    if (blinkPassed && antiSpoofScore >= 0.6 && livenessScore >= 0.6) {
      passingLivenessFrames += 1;
      if (passingLivenessFrames >= 2) {
        const descriptor = readDescriptor(face.embedding, "Live face recognition");
        const previewFrame = await createFacePreviewBlob(frame, face);
        // MiniFASNet is an anti-spoof classifier, not an identity embedding model.
        // Run it on the same local frame without blocking the Human descriptor flow.
        const miniFasNetShadow: Promise<MiniFasNetShadowResult> = face.box
          ? runMiniFasNetShadow(frame, face.box)
          : Promise.resolve({
            status: "unavailable",
            liveScore: null,
            printAttackScore: null,
            replayAttackScore: null,
            modelLoadMs: null,
            inferenceMs: null,
            reason: "The face detector did not return a bounding box for the shadow model.",
          });
        const completedAt = performance.now();
        report("Face checks passed. Matching the employee reference…", 1, inferenceMs);
        const finalQuality = lastQuality || {
          faceWidthPx: 0, faceHeightPx: 0, brightnessMean: 0, sharpnessVariance: 0, issue: null,
        };
        return {
          descriptor,
          previewFrame,
          miniFasNetShadow,
          diagnostics: {
            totalMs: Math.round(completedAt - startedAt),
            preBlinkAnalysisMs: Math.round(preBlinkAnalysisMs),
            blinkChallengeMs: Math.round((blinkCompletedAt || completedAt) - (firstQualifiedFaceAt || startedAt)),
            postBlinkAnalysisMs: Math.round(postBlinkAnalysisMs),
            averageInferenceMs: framesAnalysed ? Math.round(totalInferenceMs / framesAnalysed) : 0,
            maxInferenceMs,
            framesAnalysed,
            finalQuality: {
              faceWidthPx: finalQuality.faceWidthPx,
              faceHeightPx: finalQuality.faceHeightPx,
              brightnessMean: finalQuality.brightnessMean,
              sharpnessVariance: finalQuality.sharpnessVariance,
            },
          },
        };
      }
      report("Live camera signal looks consistent. Confirming one more frame…", 1, inferenceMs);
    } else if (blinkPassed) {
      livenessRejectedFrames += 1;
      lastBlocker = `Blink was detected, but liveness scores did not pass (real ${antiSpoofScore.toFixed(2)}, live ${livenessScore.toFixed(2)}; both need 0.60).`;
      passingLivenessFrames = 0;
      report("Blink detected. Running the live-signal and face-descriptor checks…", 1, inferenceMs);
    } else {
      report(
        blinkCompletedCount === 0
          ? `Face centred. Blink twice, one at a time. Camera analysis: ${inferenceMs} ms per frame.`
          : `First blink accepted (1/2). Blink once more. Camera analysis: ${inferenceMs} ms per frame.`,
        1,
        inferenceMs,
      );
    }

    await sleep(60);
  }

  report(lastBlocker);
  const averageInferenceMs = framesAnalysed ? Math.round(totalInferenceMs / framesAnalysed) : 0;
  const qualitySummary = lastQuality
    ? ` Face crop ${lastQuality.faceWidthPx}×${lastQuality.faceHeightPx}px, brightness ${lastQuality.brightnessMean}, sharpness ${lastQuality.sharpnessVariance}.`
    : "";
  throw new Error(
    `Live face verification timed out after ${Math.round(performance.now() - startedAt)} ms. Last blocker: ${lastBlocker} ` +
    `Diagnostics: ${framesAnalysed} frames, average inference ${averageInferenceMs} ms, ` +
    `no-face ${noFaceFrames}, multiple-face ${multipleFaceFrames}, quality-rejected ${qualityRejectedFrames}, ` +
    `low-confidence ${lowConfidenceFrames}, blink frames ${blinkFrames}, liveness-rejected ${livenessRejectedFrames}.${qualitySummary}`,
  );
}


export type FaceDepartureProgress = (message: string) => void;

/**
 * Wait until the captured person has left the camera frame before accepting
 * another employee. Three consecutive empty frames prevent duplicate scans
 * caused by one missed detector frame.
 */
export async function waitForFaceToLeave(
  video: HTMLVideoElement,
  onProgress: FaceDepartureProgress = () => undefined,
  signal?: AbortSignal,
): Promise<void> {
  const engine = await loadEngine();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not prepare the camera frame.");

  const config = {
    face: {
      mesh: { enabled: false },
      description: { enabled: false },
      iris: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
    },
  };

  let emptyFrames = 0;
  const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  onProgress("Attendance capture complete. Please step away so the next employee can be scanned.");

  while (true) {
    if (signal?.aborted) throw new Error("Continuous attendance was stopped.");
    if (document.visibilityState !== "visible") {
      throw new Error("The scanner was moved to the background. Return to the attendance screen to resume.");
    }
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
      throw new Error("The camera preview was interrupted. Reopen the camera before continuing.");
    }

    const frame = drawOptimizedFrame(video, canvas, context);
    const result = await detectWithTimeout(engine, frame, config, 8000, signal);
    const count = result.face?.length || 0;

    if (count === 0) {
      emptyFrames += 1;
      onProgress(emptyFrames >= 3
        ? "Camera is clear. Waiting for the next employee."
        : "Waiting for the current employee to step away…");
      if (emptyFrames >= 3) return;
    } else {
      emptyFrames = 0;
      onProgress(count > 1
        ? "More than one person is visible. Keep the scanner clear for one employee at a time."
        : "Attendance saved or queued. Please step away from the camera.");
    }

    await sleep(140);
  }
}
