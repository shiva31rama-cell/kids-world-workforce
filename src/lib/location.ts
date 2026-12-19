export type LocationFix = { latitude: number; longitude: number; accuracy: number; capturedAt: string };
export type LocationProgress = (accuracyMeters: number) => void;

/** Collect successive GPS fixes and retain the most accurate reading. */
export function captureBestLocation(
  timeoutMs = 22000,
  targetAccuracyMeters = 35,
  onProgress?: LocationProgress,
  signal?: AbortSignal,
): Promise<LocationFix> {
  if (!navigator.geolocation) return Promise.reject(new Error("This browser does not support location services."));
  if (signal?.aborted) return Promise.reject(new Error("Location capture was cancelled."));

  return new Promise((resolve, reject) => {
    let best: GeolocationPosition | null = null;
    let watchId: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    let abortHandler: (() => void) | null = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (abortHandler && signal) signal.removeEventListener("abort", abortHandler);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!best) {
        reject(new Error("Your device did not return a location. Turn on Location/GPS, allow browser location access, and retry."));
        return;
      }
      resolve({
        latitude: best.coords.latitude,
        longitude: best.coords.longitude,
        accuracy: best.coords.accuracy,
        capturedAt: new Date(best.timestamp).toISOString(),
      });
    };

    const fail = (error: GeolocationPositionError) => {
      if (best) {
        finish();
        return;
      }
      if (settled) return;
      settled = true;
      cleanup();
      const message = error.code === error.PERMISSION_DENIED
        ? "Location permission was denied. Allow location access for this website in your browser settings."
        : error.code === error.TIMEOUT
          ? "The device could not get a GPS fix. Turn on Location/GPS and try again outdoors."
          : "Your device location is unavailable. Check that Location/GPS is turned on.";
      reject(new Error(message));
    };

    abortHandler = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Location capture was cancelled."));
    };
    signal?.addEventListener("abort", abortHandler, { once: true });

    watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (!best || position.coords.accuracy < best.coords.accuracy) {
          best = position;
          onProgress?.(Math.round(position.coords.accuracy));
        }
        if (best.coords.accuracy <= targetAccuracyMeters) finish();
      },
      fail,
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
    timer = setTimeout(finish, timeoutMs);
  });
}

/** Attendance only proceeds when the best available fix meets the configured threshold. */
export async function captureLocation(
  maxAccuracyMeters = 35,
  onProgress?: LocationProgress,
  timeoutMs = 45000,
  signal?: AbortSignal,
): Promise<LocationFix> {
  const fix = await captureBestLocation(timeoutMs, maxAccuracyMeters, onProgress, signal);
  if (fix.accuracy > maxAccuracyMeters) {
    throw new Error(
      `GPS accuracy is currently about ±${Math.round(fix.accuracy)} m; this workplace allows ±${maxAccuracyMeters} m or better. Keep Location/GPS on, move outdoors with a clear view of the sky, wait for the accuracy to improve, and retry. Attendance was not marked.`,
    );
  }
  return fix;
}
