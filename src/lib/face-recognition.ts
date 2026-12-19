type FaceEngine = {
  detect: (input: HTMLImageElement | HTMLVideoElement) => Promise<{
    face?: Array<{ embedding?: number[] | Float32Array; score?: number }>;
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
      iris: { enabled: false },
      emotion: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    gesture: { enabled: false },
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
