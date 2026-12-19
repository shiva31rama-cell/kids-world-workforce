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

async function encryptionKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new Error("FACE_TEMPLATE_ENCRYPTION_KEY is not configured.");
  let raw: Uint8Array;
  try {
    raw = decodeBase64(secret);
  } catch {
    throw new Error("FACE_TEMPLATE_ENCRYPTION_KEY must be base64-encoded.");
  }
  if (raw.length !== 32) throw new Error("FACE_TEMPLATE_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptFaceDescriptor(descriptorValue: unknown, secret: string | undefined) {
  const descriptor = readDescriptor(descriptorValue);
  const key = await encryptionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(descriptor));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return { descriptorIv: encodeBase64(iv), descriptorCiphertext: encodeBase64(new Uint8Array(ciphertext)) };
}

export async function decryptFaceDescriptor(ciphertext: string, ivValue: string, secret: string | undefined): Promise<number[]> {
  const key = await encryptionKey(secret);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBase64(ivValue) }, key, decodeBase64(ciphertext));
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
