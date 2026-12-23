export const APP_BUILD_ID = __APP_BUILD_ID__;
export const APP_BUILD_COMMIT = APP_BUILD_ID.split("@").at(-1) || APP_BUILD_ID;

// Human remains the identity-embedding model because stored employee templates
// are in this descriptor space. MiniFASNet is a separate anti-spoof diagnostic.
export const FACE_IDENTITY_MODEL_VERSION = "human-3.3.6-faceres-720-v1";
export const FACE_ANTI_SPOOF_MODEL_VERSION = "minifasnet-v2-shadow-only";
