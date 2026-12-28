export type LocationFix = { latitude: number; longitude: number; accuracy: number; capturedAt: string };
export type LocationProgress = (accuracyMeters: number) => void;

/** Only explicit permission denial is terminal; timeout/unavailable readings can recover. */
export function isFatalLocationError(code: number): boolean {
  return code === 1; // GeolocationPositionError.PERMISSION_DENIED
}

export function locationErrorMessage(code: number | null): string {
  if (code === 1) return "Location permission was denied. Allow Location for this website in Chrome/Edge site settings, and check Windows Settings → Privacy & security → Location.";
  if (code === 3) return "Location timed out before a fresh fix arrived. On Windows, turn on Location services and Let desktop apps access your location; allow this site in the browser, then retry. A laptop without GPS may only return an approximate Wi-Fi location.";
  if (code === 2) return "Windows or the browser could not determine the device location. Check Windows Location services and desktop-app access, browser site permission and Wi-Fi. Many laptops have no GPS receiver and cannot meet a tight geofence accuracy requirement.";
  return "Your device did not return a location. Turn on Windows Location services, allow browser location access, and retry.";
}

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
    let lastErrorCode: number | null = null;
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
        reject(new Error(locationErrorMessage(lastErrorCode)));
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
      if (settled) return;
      lastErrorCode = error.code;
      if (!isFatalLocationError(error.code)) {
        // A transient timeout/unavailable callback must not freeze the first,
        // low-accuracy reading. Keep the watch alive until a better fix arrives
        // or the caller's overall timeout expires.
        return;
      }
      settled = true;
      cleanup();
      reject(new Error(locationErrorMessage(error.code)));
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


export type LocationMonitor = {
  /** Return a fresh, workplace-accurate fix, reusing the session GPS watch when safe. */
  getFix: (
    maxAccuracyMeters: number,
    timeoutMs?: number,
    maxAgeMs?: number,
    signal?: AbortSignal,
  ) => Promise<LocationFix>;
  stop: () => void;
};

/**
 * Keep one high-accuracy GPS watch for a continuous attendance session.
 * Reusing a recent valid fix avoids starting a new 20–25 second GPS search
 * for every employee. Server-side age, accuracy and geofence checks still apply.
 */
export function startLocationMonitor(onProgress?: LocationProgress): LocationMonitor {
  if (!navigator.geolocation) {
    throw new Error("This browser does not support location services.");
  }

  let watchId: number | null = null;
  let latestFix: LocationFix | null = null;
  let bestFix: LocationFix | null = null;
  let stopped = false;

  type Waiter = {
    maxAccuracyMeters: number;
    maxAgeMs: number;
    resolve: (fix: LocationFix) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    signal?: AbortSignal;
    abortHandler?: () => void;
  };
  const waiters = new Set<Waiter>();

  const ageOf = (fix: LocationFix) => Date.now() - Date.parse(fix.capturedAt);

  const freshFix = (maxAccuracyMeters: number, maxAgeMs: number): LocationFix | null => {
    const candidates = [latestFix, bestFix].filter((fix): fix is LocationFix =>
      fix !== null &&
      Number.isFinite(fix.accuracy) &&
      fix.accuracy <= maxAccuracyMeters &&
      ageOf(fix) >= -5000 &&
      ageOf(fix) <= maxAgeMs,
    );
    candidates.sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
    return candidates[0] || null;
  };

  const settleWaiter = (waiter: Waiter, fix: LocationFix) => {
    clearTimeout(waiter.timer);
    if (waiter.signal && waiter.abortHandler) {
      waiter.signal.removeEventListener("abort", waiter.abortHandler);
    }
    waiters.delete(waiter);
    waiter.resolve(fix);
  };

  const rejectWaiter = (waiter: Waiter, error: Error) => {
    clearTimeout(waiter.timer);
    if (waiter.signal && waiter.abortHandler) {
      waiter.signal.removeEventListener("abort", waiter.abortHandler);
    }
    waiters.delete(waiter);
    waiter.reject(error);
  };

  const resolveReadyWaiters = () => {
    for (const waiter of Array.from(waiters)) {
      const fix = freshFix(waiter.maxAccuracyMeters, waiter.maxAgeMs);
      if (fix) settleWaiter(waiter, fix);
    }
  };

  const handlePosition = (position: GeolocationPosition) => {
    const fix: LocationFix = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
      capturedAt: new Date(position.timestamp).toISOString(),
    };
    latestFix = fix;
    if (!bestFix || ageOf(bestFix) > 45000 || fix.accuracy < bestFix.accuracy) {
      bestFix = fix;
    }
    onProgress?.(Math.round(fix.accuracy));
    resolveReadyWaiters();
  };

  const handleError = (error: GeolocationPositionError) => {
    if (isFatalLocationError(error.code)) {
      stopped = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      const message = locationErrorMessage(error.code);
      for (const waiter of Array.from(waiters)) rejectWaiter(waiter, new Error(message));
      return;
    }
    // Position-unavailable and timeout errors are transient on some phones.
    // Keep the watch alive and let each waiter reach its own bounded timeout.
  };

  watchId = navigator.geolocation.watchPosition(
    handlePosition,
    handleError,
    { enableHighAccuracy: true, timeout: 60000, maximumAge: 0 },
  );

  return {
    getFix(maxAccuracyMeters, timeoutMs = 25000, maxAgeMs = 45000, signal) {
      if (stopped) return Promise.reject(new Error("The attendance GPS monitor is stopped."));
      if (signal?.aborted) return Promise.reject(new Error("Location capture was cancelled."));
      const requiredAccuracy = Math.max(1, Number(maxAccuracyMeters) || 35);
      const usable = freshFix(requiredAccuracy, maxAgeMs);
      if (usable) return Promise.resolve(usable);

      return new Promise<LocationFix>((resolve, reject) => {
        const waiter: Waiter = {
          maxAccuracyMeters: requiredAccuracy,
          maxAgeMs,
          resolve,
          reject,
          timer: setTimeout(() => {
            const best = freshFix(requiredAccuracy, maxAgeMs);
            if (best) {
              settleWaiter(waiter, best);
              return;
            }
            const recent = [latestFix, bestFix].filter((fix): fix is LocationFix =>
              fix !== null && ageOf(fix) >= -5000 && ageOf(fix) <= maxAgeMs,
            ).sort((a, b) => a.accuracy - b.accuracy)[0];
            const detail = recent
              ? ` The best recent reading is about ±${Math.round(recent.accuracy)} m; this workplace requires ±${requiredAccuracy} m or better.`
              : "";
            rejectWaiter(waiter, new Error(
              "The device could not provide a sufficiently accurate, fresh GPS fix. Keep Location/GPS enabled, allow browser access and retry." + detail,
            ));
          }, Math.max(1000, timeoutMs)),
          signal,
        };
        if (signal) {
          waiter.abortHandler = () => rejectWaiter(waiter, new Error("Location capture was cancelled."));
          signal.addEventListener("abort", waiter.abortHandler, { once: true });
        }
        waiters.add(waiter);
        resolveReadyWaiters();
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      for (const waiter of Array.from(waiters)) {
        rejectWaiter(waiter, new Error("Attendance GPS monitoring stopped."));
      }
    },
  };
}
