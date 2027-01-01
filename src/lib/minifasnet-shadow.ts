/**
 * MiniFASNet-V2 presentation-attack classifier (shadow mode only).
 * One frame runs after Human's existing challenge. It never gates attendance.
 * Camera pixels remain on-device; only the static model is downloaded.
 */
export type MiniFasNetShadowResult = {
  status: "ok" | "unavailable";
  liveScore: number | null;
  printAttackScore: number | null;
  replayAttackScore: number | null;
  modelLoadMs: number | null;
  inferenceMs: number | null;
  reason?: string;
};

type OrtTensor = { data: ArrayLike<number>; dims?: number[] };
type OrtSession = {
  inputNames: string[];
  outputNames: string[];
  run: (feeds: Record<string, unknown>) => Promise<Record<string, OrtTensor>>;
};
type OrtRuntime = {
  env: { wasm: { wasmPaths: string; numThreads?: number } };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create: (model: ArrayBuffer, options: {
      executionProviders: string[];
      graphOptimizationLevel: "all";
    }) => Promise<OrtSession>;
  };
};

declare global {
  interface Window { ort?: OrtRuntime }
}

const ORT_VERSION = "1.31.1";
const ORT_SCRIPT_URL = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort.min.js`;
const ORT_WASM_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const MODEL_URL = "https://huggingface.co/garciafido/minifasnet-v2-anti-spoofing-onnx/resolve/d29c87568ca9b5662da803b10f217c4db20b142b/minifasnet_v2.onnx";
const MODEL_SHA256 = "d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b";
const MODEL_BYTES = 1_744_116;
const SIDE = 80;
let ortPromise: Promise<OrtRuntime> | null = null;
let sessionPromise: Promise<{ session: OrtSession; modelLoadMs: number }> | null = null;

function loadOrt(): Promise<OrtRuntime> {
  if (window.ort?.InferenceSession) return Promise.resolve(window.ort);
  if (!ortPromise) {
    ortPromise = new Promise<OrtRuntime>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-minifasnet-ort="true"]');
      const finish = () => {
        if (window.ort?.InferenceSession) resolve(window.ort);
        else reject(new Error("ONNX Runtime loaded but its browser API was not exposed."));
      };
      const fail = () => reject(new Error("ONNX Runtime could not load from its CDN."));
      if (existing) {
        if (existing.dataset.loaded === "true") finish();
        else {
          existing.addEventListener("load", finish, { once: true });
          existing.addEventListener("error", fail, { once: true });
        }
        return;
      }
      const script = document.createElement("script");
      script.src = ORT_SCRIPT_URL;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.minifasnetOrt = "true";
      script.onload = () => {
        script.dataset.loaded = "true";
        finish();
      };
      script.onerror = () => {
        script.remove();
        fail();
      };
      document.head.appendChild(script);
    }).catch((error) => {
      ortPromise = null;
      throw error;
    });
  }
  return ortPromise;
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadSession(): Promise<{ session: OrtSession; modelLoadMs: number }> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const startedAt = performance.now();
      const ort = await loadOrt();
      ort.env.wasm.wasmPaths = ORT_WASM_BASE;
      ort.env.wasm.numThreads = 1;

      const response = await fetch(MODEL_URL, { mode: "cors", cache: "force-cache" });
      if (!response.ok) throw new Error(`MiniFASNet model download failed (HTTP ${response.status}).`);
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== MODEL_BYTES) throw new Error("MiniFASNet model size verification failed.");
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      if (hex(digest) !== MODEL_SHA256) throw new Error("MiniFASNet model SHA-256 verification failed.");

      const session = await ort.InferenceSession.create(buffer, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      if (session.inputNames.length !== 1 || session.outputNames.length < 1) {
        throw new Error("MiniFASNet model input/output signature was unexpected.");
      }
      return { session, modelLoadMs: Math.round(performance.now() - startedAt) };
    })().catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

function makeTensor(
  ort: OrtRuntime,
  source: HTMLCanvasElement,
  box: [number, number, number, number],
): unknown {
  const [x, y, width, height] = box;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error("MiniFASNet face bounding box was invalid.");
  }
  const side = Math.max(width, height) * 2.7;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const sx = Math.max(0, cx - side / 2);
  const sy = Math.max(0, cy - side / 2);
  const ex = Math.min(source.width, cx + side / 2);
  const ey = Math.min(source.height, cy + side / 2);
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 8 || sh < 8) throw new Error("MiniFASNet face crop was too small.");

  const crop = document.createElement("canvas");
  crop.width = SIDE;
  crop.height = SIDE;
  const context = crop.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("MiniFASNet could not prepare the face crop.");
  context.drawImage(source, sx, sy, sw, sh, 0, 0, SIDE, SIDE);

  const pixels = context.getImageData(0, 0, SIDE, SIDE).data;
  const plane = SIDE * SIDE;
  const data = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    const p = i * 4;
    // Upstream input contract: BGR, NCHW, float32 values in [0, 1].
    data[i] = pixels[p + 2] / 255;
    data[plane + i] = pixels[p + 1] / 255;
    data[plane * 2 + i] = pixels[p] / 255;
  }
  return new ort.Tensor("float32", data, [1, 3, SIDE, SIDE]);
}

function probabilities(values: number[]): [number, number, number] {
  if (values.length !== 3 || !values.every(Number.isFinite)) {
    throw new Error("MiniFASNet returned an invalid three-class output.");
  }
  const sum = values.reduce((total, value) => total + value, 0);
  if (values.every((value) => value >= 0 && value <= 1) && Math.abs(sum - 1) <= 0.05) {
    return [values[0] / sum, values[1] / sum, values[2] / sum];
  }
  const max = Math.max(...values);
  const exp = values.map((value) => Math.exp(value - max));
  const total = exp.reduce((acc, value) => acc + value, 0);
  if (!Number.isFinite(total) || total <= 0) throw new Error("MiniFASNet output could not be normalised.");
  return [exp[0] / total, exp[1] / total, exp[2] / total];
}

/** Runs one frame asynchronously. Any error returns 'unavailable' and is non-blocking. */
export async function runMiniFasNetShadow(
  source: HTMLCanvasElement,
  faceBox: [number, number, number, number],
): Promise<MiniFasNetShadowResult> {
  try {
    const ort = await loadOrt();
    const { session, modelLoadMs } = await loadSession();
    const tensor = makeTensor(ort, source, faceBox);
    const startedAt = performance.now();
    const output = await session.run({ [session.inputNames[0]]: tensor });
    const inferenceMs = Math.round(performance.now() - startedAt);
    const values = output[session.outputNames[0]]?.data;
    if (!values || values.length !== 3) throw new Error("MiniFASNet output tensor shape was unexpected.");
    const [live, printAttack, replayAttack] = probabilities(Array.from(values, Number));
    return {
      status: "ok",
      liveScore: Math.round(live * 1000) / 10,
      printAttackScore: Math.round(printAttack * 1000) / 10,
      replayAttackScore: Math.round(replayAttack * 1000) / 10,
      modelLoadMs,
      inferenceMs,
    };
  } catch (error) {
    return {
      status: "unavailable",
      liveScore: null,
      printAttackScore: null,
      replayAttackScore: null,
      modelLoadMs: null,
      inferenceMs: null,
      reason: error instanceof Error ? error.message : "MiniFASNet shadow inference failed.",
    };
  }
}
