export const FACE_MODEL_VERSION = "human-3.3.6-faceres-720-v1";
export const FACE_DESCRIPTOR_LENGTH = 1024;

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function readDescriptor(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== FACE_DESCRIPTOR_LENGTH) {
    throw new Error("A valid 1024-value face descriptor is required.");
  }
  const descriptor = value.map(Number);
  if (!descriptor.every((item) => Number.isFinite(item) && Math.abs(item) <= 10)) {
    throw new Error("The face descriptor contains invalid values.");
  }
  return descriptor;
}

// Cloudflare Worker isolates are reused across requests. Cache only non-extractable
// CryptoKeys. Keep a one-way fingerprint rather than retaining the base64 secret string.
let importedKeyFingerprint: string | null = null;
let importedKeyPromise: Promise<CryptoKey> | null = null;

async function encryptionKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new Error("FACE_TEMPLATE_ENCRYPTION_KEY is not configured.");
  const fingerprintBytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  const fingerprint = encodeBase64(new Uint8Array(fingerprintBytes));

  if (importedKeyFingerprint !== fingerprint || !importedKeyPromise) {
    const keyPromise = (async () => {
      let raw: Uint8Array;
      try {
        raw = decodeBase64(secret);
      } catch {
        throw new Error("FACE_TEMPLATE_ENCRYPTION_KEY must be base64-encoded.");
      }
      if (raw.length !== 32) throw new Error("FACE_TEMPLATE_ENCRYPTION_KEY must decode to exactly 32 bytes.");
      return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    })();
    importedKeyFingerprint = fingerprint;
    importedKeyPromise = keyPromise;
  }

  const keyPromise = importedKeyPromise;
  try {
    return await keyPromise;
  } catch (error) {
    if (importedKeyPromise === keyPromise) {
      importedKeyPromise = null;
      importedKeyFingerprint = null;
    }
    throw error;
  }
}

export type FaceDescriptorContext = {
  employeeId: string;
  modelVersion: string;
  viewType: "front" | "left" | "right" | "other";
};
export const FACE_DESCRIPTOR_ENCRYPTION_VERSION = 2;

function additionalAuthenticatedData(context: FaceDescriptorContext): Uint8Array {
  if (!context.employeeId || !context.modelVersion || !["front", "left", "right", "other"].includes(context.viewType)) {
    throw new Error("A valid employee, model version and face view are required to bind this descriptor.");
  }
  return new TextEncoder().encode(JSON.stringify([
    "kids-world-face-descriptor",
    context.employeeId,
    context.modelVersion,
    context.viewType,
    FACE_DESCRIPTOR_ENCRYPTION_VERSION,
  ]));
}

export async function encryptFaceDescriptor(
  descriptorValue: unknown,
  secret: string | undefined,
  context?: FaceDescriptorContext,
) {
  const descriptor = readDescriptor(descriptorValue);
  const key = await encryptionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(descriptor));
  const encryptionVersion = context ? FACE_DESCRIPTOR_ENCRYPTION_VERSION : 1;
  const algorithm: AesGcmParams = {
    name: "AES-GCM",
    iv,
    ...(context ? { additionalData: additionalAuthenticatedData(context) } : {}),
  };
  const ciphertext = await crypto.subtle.encrypt(algorithm, key, plaintext);
  return {
    descriptorIv: encodeBase64(iv),
    descriptorCiphertext: encodeBase64(new Uint8Array(ciphertext)),
    encryptionVersion,
  };
}

export async function decryptFaceDescriptor(
  ciphertext: string,
  ivValue: string,
  secret: string | undefined,
  context?: FaceDescriptorContext,
  encryptionVersion = 1,
): Promise<number[]> {
  const key = await encryptionKey(secret);
  if (encryptionVersion !== 1 && encryptionVersion !== FACE_DESCRIPTOR_ENCRYPTION_VERSION) {
    throw new Error("This face descriptor uses an unsupported encryption version.");
  }
  if (encryptionVersion === FACE_DESCRIPTOR_ENCRYPTION_VERSION && !context) {
    throw new Error("The employee and view context is required to decrypt this face descriptor.");
  }
  const algorithm: AesGcmParams = {
    name: "AES-GCM",
    iv: decodeBase64(ivValue),
    ...(encryptionVersion === FACE_DESCRIPTOR_ENCRYPTION_VERSION && context
      ? { additionalData: additionalAuthenticatedData(context) }
      : {}),
  };
  const plaintext = await crypto.subtle.decrypt(algorithm, key, decodeBase64(ciphertext));
  return readDescriptor(JSON.parse(new TextDecoder().decode(plaintext)));
}

/**
 * Matches @vladmandic/human 3.3.6 default face descriptor similarity options.
 * This score is a matching signal, not proof of identity or liveness.
 */
export function faceDescriptorSimilarity(firstValue: unknown, secondValue: unknown): number {
  const first = readDescriptor(firstValue);
  const second = readDescriptor(secondValue);
  let sum = 0;
  for (let index = 0; index < FACE_DESCRIPTOR_LENGTH; index += 1) {
    const difference = first[index] - second[index];
    sum += difference * difference;
  }
  const distance = Math.round(100 * 25 * sum) / 100;
  if (distance === 0) return 1;
  const root = Math.sqrt(distance);
  const normalized = (1 - root / 100 - 0.2) / (0.8 - 0.2);
  return Math.round(100 * Math.max(Math.min(normalized, 1), 0)) / 100;
}
