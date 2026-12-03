export async function openFrontCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access is not supported by this browser.");
  return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
}

export function captureFrame(video: HTMLVideoElement): Promise<Blob> {
  if (!video.videoWidth || !video.videoHeight) return Promise.reject(new Error("Camera preview is not ready."));
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1280 / video.videoWidth);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("Unable to capture the camera frame."));
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (!blob) reject(new Error("The camera did not produce an image."));
    else if (blob.size > 4 * 1024 * 1024) reject(new Error("Captured image is too large. Retry."));
    else resolve(blob);
  }, "image/jpeg", 0.86));
}

export function stopCamera(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}
