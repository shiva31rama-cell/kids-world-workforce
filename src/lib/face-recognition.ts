type FaceEngine = {
  detect: (input: HTMLImageElement | HTMLVideoElement) => Promise<{
    face?: Array<{
      embedding?: number[] | Float32Array;
      score?: number;
      faceScore?: number;
      boxScore?: number;
      real?: number;
      live?: number;
    }>;
    gesture?: Record<string, { gesture?: string }>;
  }>;
};

declare global {
  interface Window {
    Human?: { Human: new (config: Record<string, unknown>) => FaceEngine };
  }
}

const HUMAN_VERSION = "3.3.6";
const HUMAN_SCRIPT = `https://cdn.jsdelivr.net/npm/@vladmandic/human@${HUMAN_VERSION}/dist/human.js`;
const HUMAN_MODELS = `https://cdn.jsdelivr.net/npm/@vladmandic/human@${HUMAN_VERSION}/models/`;

let enginePromise: Promise<FaceEngine> | null = null;

async function loadEngine(): Promise<FaceEngine> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("Face recognition is available only in the browser.");
  }
  if (!enginePromise) {
    enginePromise = (async () => {
      if (!window.Human?.Human) await new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-kids-world-human="true"]');
      if (existing) {
        if (existing.dataset.loaded === "true") {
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
      script.onload = () => { script.dataset.loaded = "true"; resolve(); };
      script.onerror = () => reject(new Error("Face recognition library could not load. Check your internet connection."));
      document.head.appendChild(script);
    });
      if (!window.Human?.Human) throw new Error("Face recognition library loaded but its browser engine was not found.");
      return createEngine();
    })().catch((error) => {
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

function createEngine(): FaceEngine {
  if (!window.Human?.Human) throw new Error("Face recognition library is unavailable.");
  const config = {
    backend: "webgl",
    modelBasePath: HUMAN_MODELS,
    cacheModels: true,
    face: {
      enabled: true,
      detector: { rotation: true, maxDetected: 3 },
      mesh: { enabled: true },
      description: { enabled: true },
      iris: { enabled: true },
      antispoof: { enabled: true },
      liveness: { enabled: true },
      emotion: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    gesture: { enabled: true },
    segmentation: { enabled: false },
  };
  return new window.Human.Human(config);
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

/**
 * Extracts a face descriptor from either a registered image Blob or a live video frame.
 * The image/frame is processed in browser memory and is never uploaded by this helper.
 */
export async function extractFaceDescriptor(source: Blob | HTMLVideoElement): Promise<number[]> {
  const engine = await loadEngine();
  let image: { image: HTMLImageElement; revoke: () => void } | null = null;
  try {
    const input = source instanceof Blob ? (image = await loadImage(source)).image : source;
    if (input instanceof HTMLVideoElement && (!input.videoWidth || !input.videoHeight)) {
      throw new Error("The live camera is not ready. Wait for the preview and try again.");
    }
    const result = await engine.detect(input);
    const faces = result.face || [];
    if (faces.length === 0) throw new Error("No face was detected. Use a clear, front-facing employee photo and try again.");
    if (faces.length !== 1) throw new Error("More than one face was detected. Use a photo containing only this employee.");
    const embedding = faces[0].embedding;
    if (!embedding || embedding.length !== 1024) throw new Error("The face descriptor could not be generated. Retake the photo in good lighting.");
    const descriptor = Array.from(embedding, Number);
    if (!descriptor.every((value) => Number.isFinite(value) && Math.abs(value) <= 10)) {
      throw new Error("The generated face descriptor is invalid. Retake the photo.");
    }
    return descriptor;
  } finally {
    image?.revoke();
  }
}


export type LiveFaceProgress = (message: string, percent: number) => void;

/**
 * Performs a browser-only blink challenge before returning a live-frame face descriptor.
 * This is a usability/screen-replay deterrent, not a security-grade liveness guarantee.
 */
export async function captureLiveFaceDescriptor(
  video: HTMLVideoElement,
  onProgress: LiveFaceProgress = () => undefined,
  timeoutMs = 30000,
): Promise<number[]> {
  const engine = await loadEngine();
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
    throw new Error("The live camera is not ready. Wait for the preview and try again.");
  }

  const startedAt = performance.now();
  let blinkStartedAt: number | null = null;
  let blinkPassed = false;
  const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  onProgress("Position one face inside the circle.", 5);

  while (performance.now() - startedAt < timeoutMs) {
    const result = await engine.detect(video);
    const faces = result.face || [];

    if (faces.length === 0) {
      blinkStartedAt = null;
      onProgress("No face detected. Centre your face in the guide.", 5);
      await sleep(100);
      continue;
    }
    if (faces.length !== 1) {
      blinkStartedAt = null;
      onProgress("Only one person should be visible in the camera.", 5);
      await sleep(100);
      continue;
    }

    const face = faces[0];
    const faceConfidence = face.faceScore ?? face.boxScore ?? face.score ?? 0;
    if (faceConfidence < 0.6) {
      blinkStartedAt = null;
      onProgress("Move closer and improve the lighting.", 12);
      await sleep(100);
      continue;
    }

    const gestures = Object.values(result.gesture || {}).map((item) => item.gesture || "");
    const facingCenter = gestures.includes("facing center");
    const lookingCenter = gestures.includes("looking center");
    if (!facingCenter || !lookingCenter) {
      blinkStartedAt = null;
      onProgress("Look directly at the camera and keep your face straight.", 24);
      await sleep(100);
      continue;
    }

    const blinkActive = gestures.includes("blink left eye") || gestures.includes("blink right eye");
    const now = performance.now();
    if (blinkActive) {
      if (blinkStartedAt === null) blinkStartedAt = now;
      onProgress("Blink slowly, then open your eyes.", 52);
    } else if (blinkStartedAt !== null) {
      const blinkDuration = now - blinkStartedAt;
      blinkStartedAt = null;
      blinkPassed = blinkDuration >= 10 && blinkDuration <= 800;
      onProgress(blinkPassed ? "Blink detected. Checking the live camera signal…" : "Blink was not clear. Please blink once more.", blinkPassed ? 72 : 42);
    }

    const antiSpoofScore = face.real ?? 0;
    const livenessScore = face.live ?? 0;
    if (blinkPassed && antiSpoofScore >= 0.6 && livenessScore >= 0.6) {
      const embedding = face.embedding;
      if (!embedding || embedding.length !== 1024) {
        onProgress("Face was found, but its descriptor is not ready. Hold still.", 85);
        await sleep(100);
        continue;
      }
      const descriptor = Array.from(embedding, Number);
      if (!descriptor.every((value) => Number.isFinite(value) && Math.abs(value) <= 10)) {
        throw new Error("The live face descriptor is invalid. Please retry.");
      }
      onProgress("Live face checks completed. Matching the employee reference…", 100);
      return descriptor;
    }

    if (blinkPassed) {
      onProgress("Blink detected. Keep looking at the camera while the additional checks complete.", 78);
    } else {
      onProgress("Face centred. Slowly blink once.", 36);
    }
    await sleep(100);
  }

  throw new Error("Live face verification timed out. Keep one face centred, look at the camera and blink slowly. QR fallback remains available.");
}
