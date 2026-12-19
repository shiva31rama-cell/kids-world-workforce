type FaceDetection = {
  face?: Array<{
    embedding?: number[] | Float32Array;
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
    return readDescriptor(faces[0].embedding, "Face recognition");
  } finally {
    image?.revoke();
  }
}

export type LiveFaceProgress = (message: string) => void;

/**
 * Performs a blink challenge plus two consecutive anti-spoof/liveness checks.
 * These browser-side signals are supplementary controls, not certified liveness proof.
 */
export async function captureLiveFaceDescriptor(
  video: HTMLVideoElement,
  onProgress: LiveFaceProgress = () => undefined,
  timeoutMs = 20000,
  signal?: AbortSignal,
): Promise<number[]> {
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
  let blinkPassed = false;
  let passingLivenessFrames = 0;
  const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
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
    blinkPassed = false;
    passingLivenessFrames = 0;
  };

  onProgress("Looking for one clear face. Centre your face in the guide.");

  while (performance.now() - startedAt < timeoutMs) {
    if (signal?.aborted) throw new Error("Face verification was cancelled. Retry the scan.");

    const frame = drawOptimizedFrame(video, canvas, context);
    const inferenceStartedAt = performance.now();
    // Avoid expensive descriptor/liveness inference until the blink challenge is complete.
    const result = await engine.detect(frame, blinkPassed ? fullCheckConfig : blinkCheckConfig);
    const inferenceMs = Math.round(performance.now() - inferenceStartedAt);
    if (signal?.aborted) throw new Error("Face verification was cancelled. Retry the scan.");

    const faces = result.face || [];
    if (faces.length === 0) {
      resetChallenge();
      onProgress("No face detected. Centre your face in the guide.");
      await sleep(60);
      continue;
    }
    if (faces.length !== 1) {
      resetChallenge();
      onProgress("Only one person should be visible in the camera.");
      await sleep(60);
      continue;
    }

    const face = faces[0];
    const faceConfidence = face.faceScore ?? face.boxScore ?? face.score ?? 0;
    if (faceConfidence < 0.6) {
      resetChallenge();
      onProgress("Move a little closer and improve the lighting.");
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
      onProgress("Look directly at the camera and keep your face straight.");
      await sleep(60);
      continue;
    }

    if (blinkActive) {
      if (blinkStartedAt === null) {
        blinkStartedAt = now;
        blinkPassed = false;
        passingLivenessFrames = 0;
      }
      onProgress("Eye closure detected. Open your eyes.");
    } else if (blinkStartedAt !== null) {
      const blinkDuration = now - blinkStartedAt;
      blinkStartedAt = null;
      blinkPassed = blinkDuration >= 10 && blinkDuration <= maxBlinkSampleGapMs;
      passingLivenessFrames = 0;
      onProgress(
        blinkPassed
          ? "Blink transition detected. Look straight at the camera again."
          : "Blink was not sampled clearly. Blink once, then open your eyes again.",
      );
      if (!blinkPassed) resetChallenge();
    }

    // Once a blink is recorded, wait for the eyes to return to camera centre before
    // running the more expensive descriptor and liveness models. Do not erase the blink.
    if (blinkPassed && !isLookingAtCamera) {
      onProgress("Blink detected. Look straight at the camera again.");
      await sleep(60);
      continue;
    }

    const antiSpoofScore = Number(face.real ?? 0);
    const livenessScore = Number(face.live ?? 0);
    if (blinkPassed && antiSpoofScore >= 0.6 && livenessScore >= 0.6) {
      passingLivenessFrames += 1;
      if (passingLivenessFrames >= 2) {
        const descriptor = readDescriptor(face.embedding, "Live face recognition");
        onProgress("Face checks passed. Matching the employee reference…");
        return descriptor;
      }
      onProgress("Live camera signal looks consistent. Confirming one more frame…");
    } else if (blinkPassed) {
      passingLivenessFrames = 0;
      onProgress("Blink detected. Running the live-signal and face-descriptor checks…");
    } else {
      onProgress(`Face centred. Blink once, then reopen your eyes. Camera analysis: ${inferenceMs} ms per frame.`);
    }

    await sleep(60);
  }

  throw new Error("Live face verification timed out. Keep one face centred, look at the camera and blink slowly, then try again.");
}
