export type LocationFix = { latitude: number; longitude: number; accuracy: number; capturedAt: string };

export function captureLocation(): Promise<LocationFix> {
  if (!navigator.geolocation) return Promise.reject(new Error("This browser does not support location services."));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        capturedAt: new Date(position.timestamp).toISOString(),
      }),
      (error) => {
        const message = error.code === error.PERMISSION_DENIED
          ? "Location permission was denied. Allow it in your browser settings."
          : error.code === error.TIMEOUT
            ? "The location request timed out. Retry in an open area."
            : "Your device location is unavailable.";
        reject(new Error(message));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}
