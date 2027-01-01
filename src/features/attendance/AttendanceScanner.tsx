import { useEffect, useRef, useState } from "react";
import {
  Camera, CheckCircle2, LoaderCircle, MapPin, RotateCcw,
  ScanFace, ShieldCheck, UserRoundCheck
} from "lucide-react";
import { api, jsonBody } from "@/lib/api";
import { captureLocation, startLocationMonitor, type LocationFix, type LocationMonitor } from "@/lib/location";
import { captureLiveFaceDescriptor, prepareFaceRecognition, waitForFaceToLeave, type FaceCaptureDiagnostics, type LiveFaceProgressUpdate } from "@/lib/face-recognition";
import type { MiniFasNetShadowResult } from "@/lib/minifasnet-shadow";
import { FACE_IDENTITY_MODEL_VERSION, FACE_ANTI_SPOOF_MODEL_VERSION } from "@/lib/build-info";
import { Notice, button, card, outline } from "@/components/workforce/primitives";

type ScanEvent = "check_in" | "check_out";

function describeCameraError(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error
    ? String((error as { name?: unknown }).name || "")
    : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Camera access was blocked. In Chrome, select the lock/site-controls icon beside the address, set Camera to Allow, check Windows Settings → Privacy & security → Camera, then reload this page.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera was found. Connect or enable a webcam, close other camera applications, and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The camera is already in use or Windows could not start it. Close Camera, Teams, Zoom and other browser tabs using the webcam, then retry.";
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return "The webcam does not support the requested video mode. Retry with the browser's default camera settings.";
  }
  if (name === "AbortError") return "Camera startup was interrupted. Close the camera preview and try again.";
  if (name === "TypeError") return "Camera access is unavailable in this browser context. Open the HTTPS staging URL directly in current Chrome or Edge.";
  return error instanceof Error ? error.message : "The camera could not start. Check browser and Windows camera permissions, then retry.";
}

async function requestCameraStream(facing: "user" | "environment"): Promise<MediaStream> {
  if (!window.isSecureContext) {
    throw new Error("Camera access requires HTTPS. Open the Cloudflare staging URL directly; do not use an HTTP LAN address.");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser does not expose camera access. Use a current Chrome or Edge browser over HTTPS.");
  }
  const attempts: MediaStreamConstraints[] = [
    { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }, audio: false },
    { video: { facingMode: { ideal: facing } }, audio: false },
    { video: true, audio: false },
  ];
  let lastError: unknown;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      lastError = error;
      const name = error && typeof error === "object" && "name" in error
        ? String((error as { name?: unknown }).name || "")
        : "";
      // Permission denial and missing hardware cannot be fixed by relaxing resolution.
      if (["NotAllowedError", "PermissionDeniedError", "SecurityError", "NotFoundError", "DevicesNotFoundError"].includes(name)) {
        break;
      }
    }
  }
  throw new Error(describeCameraError(lastError));
}
type Stage = "ready" | "camera" | "liveness" | "location" | "matching" | "review" | "saving" | "success";
type EmployeeMatch = {
  id: string;
  employeeCode: string;
  fullName: string;
  designation: string;
  profileImageUrl?: string | null;
};
type GpsValidation = {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  distanceMeters: number;
  radiusMeters: number;
  maxAccuracyMeters: number;
  withinGeofence: boolean;
};

type Candidate = {
  employee: EmployeeMatch;
  eventType: ScanEvent;
  similarity: number;
  sampleCount: number;
  gps: GpsValidation;
  confirmationToken: string;
  expiresAt: string;
};
type AttendanceReceipt = {
  verified: boolean;
  attendanceId: string;
  eventId: string;
  eventType: ScanEvent;
  workDate: string;
  occurredAt: string;
  employeeCode: string;
  employeeName: string;
  gpsAccuracyMeters: number;
  distanceMeters: number;
  operatorName: string;
  auditAction: string;
  auditAt: string;
};

type ScanDiagnostics = FaceCaptureDiagnostics & {
  gpsMs: number;
  serverMatchMs: number | null;
  captureId: string;
  miniFasNetShadow: MiniFasNetShadowResult | { status: "pending" };
};

type QueueStatus = "queued" | "processing" | "saved" | "saved_unverified" | "unidentified" | "failed" | "already_complete";
type QueueItem = {
  id: string;
  status: QueueStatus;
  employeeName?: string;
  employeeCode?: string;
  eventType?: ScanEvent;
  message: string;
  createdAt: string;
  receiptVerified?: boolean;
  previewUrl?: string;
};
type AttendanceJob = {
  id: string;
  descriptor: number[];
  fix: LocationFix;
  previewFrame: Blob | null;
};
type WakeLockHandle = { release: () => Promise<void> };

type ScanResult = {
  event: ScanEvent;
  attendanceId: string;
  eventId: string;
  date: string;
  timestamp: string;
  state?: string;
  distanceMeters: number;
  accuracyMeters: number;
  employee: EmployeeMatch;
  receipt?: AttendanceReceipt | null;
  receiptVerified?: boolean;
  receiptError?: string;
  gps?: GpsValidation;
};

const stages: { key: Stage; title: string; detail: string }[] = [
  { key: "liveness", title: "Live face check", detail: "Position, two blinks and anti-spoof signals" },
  { key: "location", title: "Workplace check", detail: "Validate the scanner device location" },
  { key: "matching", title: "Identify employee", detail: "Compare against all active, enrolled employees" },
  { key: "saving", title: "Attendance record", detail: "Save the confirmed event" },
];

export function AttendanceScanner({
  employee,
  onDone,
  onCancel,
}: {
  employee?: EmployeeMatch | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [cameraFacing, setCameraFacing] = useState<"user" | "environment">("user");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Stage>("ready");
  const initialFaceProgress: LiveFaceProgressUpdate = {
    message: "Position one face inside the guide, then blink twice.",
    elapsedMs: 0,
    timeoutMs: 20000,
    framesAnalysed: 0,
    detectedFaces: 0,
    inferenceMs: 0,
    averageInferenceMs: 0,
  };
  const [faceProgress, setFaceProgress] = useState<LiveFaceProgressUpdate>(initialFaceProgress);
  const faceScanStartedAt = useRef<number | null>(null);
  const [scanDiagnostics, setScanDiagnostics] = useState<ScanDiagnostics | null>(null);
  const [faceScanClockActive, setFaceScanClockActive] = useState(false);
  const [locationStatus, setLocationStatus] = useState("");
  const [gpsValidation, setGpsValidation] = useState<GpsValidation | null>(null);
  const [error, setError] = useState("");
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [matchedAt, setMatchedAt] = useState("");
  const [modelReady, setModelReady] = useState(false);
  const [modelError, setModelError] = useState("");
  const scanAbort = useRef<AbortController | null>(null);
  const locationFix = useRef<LocationFix | null>(null);
  const settingsCache = useRef<any>(null);
  const settingsPromise = useRef<Promise<any> | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const [sessionStopping, setSessionStopping] = useState(false);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [activeJobs, setActiveJobs] = useState(0);
  const queueRef = useRef<AttendanceJob[]>([]);
  const activeJobsRef = useRef(0);
  const sessionActiveRef = useRef(false);
  const wakeLockRef = useRef<WakeLockHandle | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const locationMonitorRef = useRef<LocationMonitor | null>(null);
  // Prevent a repeated capture in one continuous session from being interpreted
  // as the opposite action (for example, a duplicate check-in becoming check-out).
  const seenEmployeeIdsRef = useRef<Set<string>>(new Set());

  const loadSettings = () => {
    if (settingsCache.current) return Promise.resolve(settingsCache.current);
    if (!settingsPromise.current) {
      settingsPromise.current = api<any>("settings")
        .then((value) => {
          settingsCache.current = value;
          return value;
        })
        .catch((error) => {
          settingsPromise.current = null;
          throw error;
        });
    }
    return settingsPromise.current;
  };

  const updateQueueItem = (id: string, patch: Partial<QueueItem>) => {
    setQueueItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  };

  const discardReviewImage = (id: string, url?: string) => {
    if (url) {
      URL.revokeObjectURL(url);
      previewUrlsRef.current.delete(url);
    }
    updateQueueItem(id, { previewUrl: undefined });
  };

  const releaseScreenWakeLock = async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) {
      try { await lock.release(); } catch { /* The operating system may already have released it. */ }
    }
  };

  const finishContinuousSession = () => {
    if (sessionActiveRef.current || activeJobsRef.current > 0 || queueRef.current.length > 0) return;
    stop();
    setBusy(false);
    setSessionActive(false);
    setSessionStopping(false);
    setStage("ready");
    setFaceScanClockActive(false);
    faceScanStartedAt.current = null;
    setLocationStatus("Attendance session stopped. All captured jobs have finished processing.");
    locationMonitorRef.current?.stop();
    locationMonitorRef.current = null;
    void releaseScreenWakeLock();
  };

  const processAttendanceJob = async (job: AttendanceJob) => {
    updateQueueItem(job.id, { status: "processing", message: "Matching against enrolled employees…" });
    let identifiedEmployee: EmployeeMatch | null = null;
    let identifiedEvent: ScanEvent | null = null;
    try {
      let fix = job.fix;
      const gpsAge = Date.now() - Date.parse(fix.capturedAt);
      if (!Number.isFinite(gpsAge) || gpsAge < -5000 || gpsAge > 45000) {
        const rules = await loadSettings();
        updateQueueItem(job.id, { status: "processing", message: "Refreshing the session GPS fix because this job waited in the processing queue…" });
        const monitor = locationMonitorRef.current;
        fix = monitor
          ? await monitor.getFix(Number(rules.maxAccuracyMeters) || 35, 12000, 45000)
          : await captureLocation(Number(rules.maxAccuracyMeters) || 35, undefined, 25000);
      }
      const match = await api<any>("operator/face-match", {
        method: "POST",
        body: jsonBody({ ...fix, descriptor: job.descriptor }),
      });

      if (!match.matched) {
        if ((match.reasonCode === "already_complete" || match.reasonCode === "daily_limit_reached") && match.employee?.id) {
          const completedEmployee = match.employee as Pick<EmployeeMatch, "id" | "employeeCode" | "fullName">;
          seenEmployeeIdsRef.current.add(completedEmployee.id);
          updateQueueItem(job.id, {
            status: "already_complete",
            employeeName: completedEmployee.fullName,
            employeeCode: completedEmployee.employeeCode,
            message: match.reason || "The configured daily attendance cycle limits have been reached. No new event was created.",
          });
          return;
        }
        const previewUrl = job.previewFrame ? URL.createObjectURL(job.previewFrame) : undefined;
        if (previewUrl) previewUrlsRef.current.add(previewUrl);
        updateQueueItem(job.id, {
          status: "unidentified",
          previewUrl,
          message: (match.reason || "No sufficiently confident employee match. No attendance was recorded.") + (previewUrl ? " A temporary face crop is retained on this device for operator review." : ""),
        });
        return;
      }

      const employee = match.employee as EmployeeMatch;
      const eventType = match.eventType as ScanEvent;
      identifiedEmployee = employee;
      identifiedEvent = eventType;
      if (seenEmployeeIdsRef.current.has(employee.id)) {
        updateQueueItem(job.id, {
          status: "failed",
          employeeName: employee.fullName,
          employeeCode: employee.employeeCode,
          eventType,
          message: "This employee was already captured in this continuous session. A second scan is blocked so it cannot accidentally become the opposite attendance action. Check the register before starting a new session.",
        });
        return;
      }
      // Reserve synchronously before the next await so concurrent jobs cannot
      // both confirm attendance for the same person in this session.
      seenEmployeeIdsRef.current.add(employee.id);
      updateQueueItem(job.id, {
        status: "processing",
        employeeName: employee.fullName,
        employeeCode: employee.employeeCode,
        eventType,
        message: `Unique match found. Saving ${eventType === "check_in" ? "check-in" : "check-out"}…`,
      });

      const confirmationBody = jsonBody({ ...fix, confirmationToken: match.confirmationToken });
      let saved: ScanResult;
      try {
        saved = await api<ScanResult>("operator/face-confirm", { method: "POST", body: confirmationBody });
      } catch (firstError) {
        // Retrying the same one-use challenge is safe: the Worker returns the
        // original event if the first request committed but its response was lost.
        const status = firstError && typeof firstError === "object" && "status" in firstError
          ? Number((firstError as { status?: unknown }).status)
          : null;
        const retryable = status === null || status === 408 || status === 429 || status >= 500;
        if (!retryable) throw firstError;
        updateQueueItem(job.id, { status: "processing", message: "Connection interrupted. Safely retrying the same attendance confirmation…" });
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        saved = await api<ScanResult>("operator/face-confirm", { method: "POST", body: confirmationBody });
      }

      let receipt: AttendanceReceipt | null = null;
      try {
        receipt = await api<AttendanceReceipt>("attendance/receipt/" + encodeURIComponent(saved.eventId));
      } catch {
        // The write may have succeeded. Keep it visible as saved but unverified;
        // the operator must check the attendance register before attempting a retry.
      }
      const receiptVerified = Boolean(
        receipt?.verified &&
        receipt.attendanceId === saved.attendanceId &&
        receipt.eventId === saved.eventId,
      );

      updateQueueItem(job.id, {
        status: receiptVerified ? "saved" : "saved_unverified",
        employeeName: saved.employee.fullName,
        employeeCode: saved.employee.employeeCode,
        eventType: saved.event,
        receiptVerified,
        message: receiptVerified
          ? `${saved.event === "check_in" ? "Check-in" : "Check-out"} saved and verified from the database.`
          : "Attendance API reported a save, but the read-back receipt is incomplete. Check the register before retrying.",
      });
      onDone();
    } catch (cause) {
      // Retain a local preview only when the person could not be identified.
      // Once identity is known, discard the crop even if attendance saving fails.
      const previewUrl = identifiedEmployee || !job.previewFrame
        ? undefined
        : URL.createObjectURL(job.previewFrame);
      if (previewUrl) previewUrlsRef.current.add(previewUrl);
      const failureMessage = identifiedEmployee
        ? "Employee identified, but attendance confirmation was not verified. Check the register before retrying."
        : "Attendance processing failed before the employee could be identified. Check the register before retrying.";
      updateQueueItem(job.id, {
        status: "failed",
        employeeName: identifiedEmployee?.fullName,
        employeeCode: identifiedEmployee?.employeeCode,
        eventType: identifiedEvent || undefined,
        previewUrl,
        message: (cause instanceof Error ? cause.message : failureMessage) + " " + failureMessage + (previewUrl ? " A temporary face crop is retained on this device for operator review." : ""),
      });
    }
  };

  const drainAttendanceQueue = () => {
    const maxWorkers = 2;
    while (activeJobsRef.current < maxWorkers && queueRef.current.length > 0) {
      const job = queueRef.current.shift();
      if (!job) break;
      activeJobsRef.current += 1;
      setActiveJobs(activeJobsRef.current);
      void processAttendanceJob(job).finally(() => {
        activeJobsRef.current = Math.max(0, activeJobsRef.current - 1);
        setActiveJobs(activeJobsRef.current);
        drainAttendanceQueue();
        if (!sessionActiveRef.current && activeJobsRef.current === 0 && queueRef.current.length === 0) {
          finishContinuousSession();
        }
      });
    }
  };

  const stopContinuousSession = () => {
    if (!sessionActiveRef.current && !sessionStopping) return;
    sessionActiveRef.current = false;
    setSessionActive(false);
    setSessionStopping(true);
    scanAbort.current?.abort();
    stop();
    setLocationStatus("Stopping new captures. Already captured employees will finish processing.");
    if (activeJobsRef.current === 0 && queueRef.current.length === 0) finishContinuousSession();
  };

  const startContinuousSession = async () => {
    if (!open || !video.current || busy || !modelReady || sessionActiveRef.current ||
      sessionStopping || activeJobsRef.current > 0 || queueRef.current.length > 0) return;
    const activeVideo = video.current;
    const controller = new AbortController();
    scanAbort.current?.abort();
    scanAbort.current = controller;
    sessionActiveRef.current = true;
    setSessionActive(true);
    setSessionStopping(false);
    setBusy(true);
    setError("");
    setCandidate(null);
    setResult(null);
    // Keep unidentified review images from the previous session until the operator discards them.
    // A new session starts only after all earlier jobs have drained.
    seenEmployeeIdsRef.current.clear();
    setLocationStatus("Starting continuous attendance. Keep this scanner screen visible.");

    try {
      const wakeLockApi = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockHandle> } }).wakeLock;
      if (wakeLockApi) {
        try { wakeLockRef.current = await wakeLockApi.request("screen"); } catch { /* Screen lock is optional and browser-controlled. */ }
      }
      const rules = await loadSettings();
      // Start one high-accuracy GPS watch for the whole session. Each employee
      // reuses a recent valid fix instead of starting a slow GPS search again.
      locationMonitorRef.current?.stop();
      locationMonitorRef.current = startLocationMonitor((accuracy) => {
        setLocationStatus(`GPS monitor: latest reported accuracy ±${accuracy} m; required ±${Number(rules.maxAccuracyMeters) || 35} m or better.`);
      });
      const delay = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

      while (sessionActiveRef.current && !controller.signal.aborted) {
        // Limit the number of unconfirmed jobs so challenge tickets do not expire
        // while waiting in a client-side backlog.
        while (queueRef.current.length + activeJobsRef.current >= 3 && sessionActiveRef.current && !controller.signal.aborted) {
          setLocationStatus("Recognition queue is busy. Captured employees are being processed; waiting before the next scan…");
          await delay(200);
        }
        if (!sessionActiveRef.current || controller.signal.aborted) break;

        let faceStartedAt = 0;
        try {
          if (!activeVideo.videoWidth || activeVideo.readyState < 2) {
            throw new Error("The camera preview is not ready. Keep the scanner open and retry.");
          }
          setStage("liveness");
          setError("");
          setLocationStatus("Checking face quality, two blinks and fresh workplace GPS in parallel…");
          faceStartedAt = performance.now();
          faceScanStartedAt.current = faceStartedAt;
          setFaceScanClockActive(true);

          const facePromise = captureLiveFaceDescriptor(
            activeVideo,
            (progress) => setFaceProgress({ ...progress, timeoutMs: 60000 }),
            60000,
            controller.signal,
          );
          const gpsStartedAt = performance.now();
          const gpsPromise = (locationMonitorRef.current
            ? locationMonitorRef.current.getFix(Number(rules.maxAccuracyMeters) || 35, 25000, 45000, controller.signal)
            : captureLocation(
                Number(rules.maxAccuracyMeters) || 35,
                (accuracy) => setLocationStatus(`Improving GPS accuracy… current best ±${accuracy} m; required ±${Number(rules.maxAccuracyMeters) || 35} m or better.`),
                25000,
                controller.signal,
              )
          ).then((fix) => ({ fix, gpsMs: Math.round(performance.now() - gpsStartedAt) }));

          const [faceOutcome, gpsOutcome] = await Promise.allSettled([facePromise, gpsPromise]);
          if (faceOutcome.status === "rejected") throw faceOutcome.reason;
          const faceCapture = faceOutcome.value;
          let locationResult: { fix: LocationFix; gpsMs: number };
          if (gpsOutcome.status === "fulfilled") {
            locationResult = gpsOutcome.value;
          } else {
            setLocationStatus("Face checks passed. Refreshing the workplace GPS fix before matching…");
            const retryGpsStartedAt = performance.now();
            const fix = await captureLocation(
              Number(rules.maxAccuracyMeters) || 35,
              (accuracy) => setLocationStatus(`Improving GPS accuracy… current best ±${accuracy} m.`),
              25000,
              controller.signal,
            );
            locationResult = { fix, gpsMs: Math.round(performance.now() - retryGpsStartedAt) };
          }
          if (!sessionActiveRef.current || controller.signal.aborted) break;

          const id = crypto.randomUUID();
          setScanDiagnostics({
            ...faceCapture.diagnostics,
            gpsMs: locationResult.gpsMs,
            serverMatchMs: null,
            captureId: id,
            miniFasNetShadow: { status: "pending" },
          });
          void faceCapture.miniFasNetShadow.then((shadow) => {
            setScanDiagnostics((current) => current?.captureId === id
              ? { ...current, miniFasNetShadow: shadow }
              : current);
          });
          queueRef.current.push({ id, descriptor: faceCapture.descriptor, fix: locationResult.fix, previewFrame: faceCapture.previewFrame });
          setQueueItems((current) => [
            ...current,
            { id, status: "queued" as const, message: "Face passed quality and liveness checks; queued for server matching.", createdAt: new Date().toISOString() },
          ]);
          setGpsValidation({
            latitude: locationResult.fix.latitude,
            longitude: locationResult.fix.longitude,
            accuracyMeters: locationResult.fix.accuracy,
            distanceMeters: 0,
            radiusMeters: Number(rules.radiusMeters) || 100,
            maxAccuracyMeters: Number(rules.maxAccuracyMeters) || 35,
            withinGeofence: false,
          });
          faceScanStartedAt.current = null;
          setFaceScanClockActive(false);
          setStage("ready");
          setLocationStatus("Face accepted. Server recognition and attendance saving are running in the background queue.");
          drainAttendanceQueue();

          // Do not accept another face until the current employee has left the frame.
          // If presence cannot be verified, pause instead of risking a second punch
          // for the same person (for example, a check-in followed by an accidental checkout).
          try {
            await waitForFaceToLeave(activeVideo, (message) => setLocationStatus(message), controller.signal);
          } catch (departureError) {
            if (controller.signal.aborted || !sessionActiveRef.current) break;
            setError(departureError instanceof Error ? departureError.message : "The scanner could not verify that the employee left the frame. Session paused to prevent duplicate attendance.");
            sessionActiveRef.current = false;
            setSessionActive(false);
            break;
          }
          setLocationStatus("Camera clear. Ready for the next employee.");
        } catch (cause) {
          if (controller.signal.aborted || !sessionActiveRef.current) break;
          faceScanStartedAt.current = null;
          setFaceScanClockActive(false);
          setStage("ready");
          setError(cause instanceof Error ? cause.message : "Face capture failed. Keep the employee at the scanner and retry.");
          setLocationStatus("No new attendance was recorded for this failed capture. Correct the issue and retrying the same employee…");
          await delay(900);
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Continuous attendance could not start.");
      }
      sessionActiveRef.current = false;
      setSessionActive(false);
    } finally {
      faceScanStartedAt.current = null;
      setFaceScanClockActive(false);
      if (scanAbort.current === controller) scanAbort.current = null;
      if (!sessionActiveRef.current) {
        setSessionStopping(activeJobsRef.current > 0 || queueRef.current.length > 0);
        if (activeJobsRef.current === 0 && queueRef.current.length === 0) finishContinuousSession();
      }
    }
  };

  const retryModelPreparation = async () => {
    setModelError("");
    setModelReady(false);
    try {
      await prepareFaceRecognition();
      setModelReady(true);
    } catch (cause) {
      setModelError(cause instanceof Error ? cause.message : "Face recognition could not be prepared.");
    }
  };

  const stop = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setOpen(false);
  };

  useEffect(() => {
    let active = true;
    void prepareFaceRecognition()
      .then(() => { if (active) setModelReady(true); })
      .catch((cause) => {
        if (active) setModelError(cause instanceof Error ? cause.message : "Face recognition could not be prepared.");
      });
    void api<any>("settings")
      .then((value) => { settingsCache.current = value; })
      .catch(() => undefined);
    return () => {
      active = false;
      scanAbort.current?.abort();
      stream.current?.getTracks().forEach((track) => track.stop());
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
      locationMonitorRef.current?.stop();
      locationMonitorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden" && sessionActiveRef.current) {
        sessionActiveRef.current = false;
        setSessionActive(false);
        setSessionStopping(true);
        scanAbort.current?.abort();
        stream.current?.getTracks().forEach((track) => track.stop());
        stream.current = null;
        setOpen(false);
        setError("Attendance capture paused because the browser app moved to the background. Return to this screen and start a new session.");
        setLocationStatus("Already submitted jobs will finish, but camera capture cannot continue in the background.");
        if (activeJobsRef.current === 0 && queueRef.current.length === 0) finishContinuousSession();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    if (!open || !video.current || !stream.current) return;
    video.current.srcObject = stream.current;
    void video.current.play().catch(() => setError("The camera preview could not start. Check camera permission and retry."));
  }, [open, cameraFacing]);

  // Keep elapsed time moving even when the device takes several seconds to analyse a frame.
  useEffect(() => {
    if (stage !== "liveness" || !busy || !faceScanClockActive || faceScanStartedAt.current === null) return;
    const timer = window.setInterval(() => {
      const startedAt = faceScanStartedAt.current;
      if (startedAt === null) return;
      setFaceProgress((current) => ({
        ...current,
        elapsedMs: Math.min(current.timeoutMs, Math.round(performance.now() - startedAt)),
      }));
    }, 200);
    return () => window.clearInterval(timer);
  }, [stage, busy, faceScanClockActive]);

  const start = async (facing: "user" | "environment" = cameraFacing) => {
    if (sessionStopping || activeJobsRef.current > 0 || queueRef.current.length > 0) {
      setError("The previous attendance queue is still processing. Wait until it finishes before opening another camera session.");
      return;
    }
    setError("");
    setCandidate(null);
    setResult(null);
    setScanDiagnostics(null);
    setLocationStatus("");
    setGpsValidation(null);
    locationFix.current = null;
    setGpsValidation(null);
    setFaceProgress(initialFaceProgress);
    setStage("camera");
    try {
      stream.current?.getTracks().forEach((track) => track.stop());
      const media = await requestCameraStream(facing);
      stream.current = media;
      const videoTrack = media.getVideoTracks()[0];
      // Ask the device camera to continuously refocus and auto-expose where supported.
      // Unsupported controls are ignored; the face-quality gate remains authoritative.
      if (videoTrack && typeof videoTrack.getCapabilities === "function") {
        try {
          const capabilities = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            focusMode?: string[];
            exposureMode?: string[];
            whiteBalanceMode?: string[];
          };
          const automaticControls: Record<string, string> = {};
          if (capabilities.focusMode?.includes("continuous")) automaticControls.focusMode = "continuous";
          if (capabilities.exposureMode?.includes("continuous")) automaticControls.exposureMode = "continuous";
          if (capabilities.whiteBalanceMode?.includes("continuous")) automaticControls.whiteBalanceMode = "continuous";
          if (Object.keys(automaticControls).length) {
            await videoTrack.applyConstraints({ advanced: [automaticControls] } as unknown as MediaTrackConstraints);
          }
        } catch {
          // Camera control support varies by browser and hardware.
        }
      }
      const actualFacing = videoTrack?.getSettings().facingMode;
      setCameraFacing(actualFacing === "environment" ? "environment" : actualFacing === "user" ? "user" : facing);
      setOpen(true);
    } catch (cause) {
      setStage("ready");
      setError(describeCameraError(cause));
    }
  };

  const switchCamera = async () => {
    const next = cameraFacing === "user" ? "environment" : "user";
    stop();
    await start(next);
  };

  const findEmployee = async () => {
    if (!open || !video.current || busy || !modelReady) return;
    const activeVideo = video.current;
    const controller = new AbortController();
    scanAbort.current?.abort();
    scanAbort.current = controller;
    setBusy(true);
    setError("");
    setCandidate(null);
    setResult(null);
    setScanDiagnostics(null);
    locationFix.current = null;
    setStage("liveness");
    setLocationStatus("Checking workplace GPS while the face is being verified…");

    try {
      // Both checks run at the same time. The backend still validates the GPS fix
      // before returning a match and again before writing the attendance event.
      const rules = await loadSettings();
      if (controller.signal.aborted) throw new Error("Face verification was cancelled. Retry the scan.");
      faceScanStartedAt.current = performance.now();
      setFaceScanClockActive(true);
      const faceCapturePromise = captureLiveFaceDescriptor(
        activeVideo,
        (progress) => setFaceProgress(progress),
        20000,
        controller.signal,
      );
      const gpsStartedAt = performance.now();
      const locationPromise = captureLocation(
        Number(rules.maxAccuracyMeters) || 35,
        (accuracy) => {
        setLocationStatus(`Improving GPS accuracy… current best ±${accuracy} m. Required: ±${Number(rules.maxAccuracyMeters) || 35} m or better.`);
        setGpsValidation((current) => current ? { ...current, accuracyMeters: accuracy, withinGeofence: false } : null);
      },
        25000,
        controller.signal,
      ).then((fix) => ({ fix, gpsMs: Math.round(performance.now() - gpsStartedAt) }));
      const [faceCapture, locationResult] = await Promise.all([faceCapturePromise, locationPromise]);
      const { fix, gpsMs } = locationResult;
      locationFix.current = fix;
      setGpsValidation({
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracyMeters: fix.accuracy,
        distanceMeters: 0,
        radiusMeters: Number(rules.radiusMeters) || 100,
        maxAccuracyMeters: Number(rules.maxAccuracyMeters) || 35,
        withinGeofence: false,
      });
      const captureId = crypto.randomUUID();
      setScanDiagnostics({
        ...faceCapture.diagnostics,
        gpsMs,
        serverMatchMs: null,
        captureId,
        miniFasNetShadow: { status: "pending" },
      });
      void faceCapture.miniFasNetShadow.then((shadow) => {
        setScanDiagnostics((current) => current?.captureId === captureId
          ? { ...current, miniFasNetShadow: shadow }
          : current);
      });
      stop();

      setStage("matching");
      setLocationStatus("Verifying the workplace boundary and identifying the employee against all enrolled faces…");
      const matchingStartedAt = performance.now();
      const response = await api<any>("operator/face-match", {
        method: "POST",
        body: jsonBody({ ...fix, descriptor: faceCapture.descriptor }),
      });
      if (response.gps) setGpsValidation(response.gps as GpsValidation);
      setScanDiagnostics((current) => current
        ? { ...current, serverMatchMs: Math.round(performance.now() - matchingStartedAt) }
        : current);
      if (!response.matched) {
        if (response.gps) setLocationStatus(`GPS verified: ±${Math.round(response.gps.accuracyMeters)} m accuracy, ${Math.round(response.gps.distanceMeters)} m from workplace pin (radius ${Math.round(response.gps.radiusMeters)} m).`);
        locationFix.current = null;
        const score = typeof response.topSimilarity === "number"
          ? ` Closest match score: ${Math.round(response.topSimilarity * 100)}% (a comparison score, not a probability).`
          : "";
        throw new Error((response.reason || "No confident employee match was found.") + score + " Check the reference photo and lighting, then scan again.");
      }
      setCandidate(response as Candidate);
      setMatchedAt(new Date().toISOString());
      setStage("review");
      setLocationStatus(`GPS verified: ±${Math.round(response.gps.accuracyMeters)} m accuracy, ${Math.round(response.gps.distanceMeters)} m from workplace pin (radius ${Math.round(response.gps.radiusMeters)} m).`);
    } catch (cause) {
      const wasCancelled = controller.signal.aborted;
      controller.abort();
      locationFix.current = null;
      setLocationStatus("");
      setStage("ready");
      if (!wasCancelled) setError(cause instanceof Error ? cause.message : "Live face verification could not be completed.");
    } finally {
      if (scanAbort.current === controller) scanAbort.current = null;
      faceScanStartedAt.current = null;
      setFaceScanClockActive(false);
      setBusy(false);
    }
  };

  const confirmAttendance = async () => {
    if (!candidate || busy) return;
    setBusy(true);
    setError("");
    try {
      setStage("location");
      let fix = locationFix.current;
      const fixAge = fix ? Date.now() - Date.parse(fix.capturedAt) : Number.POSITIVE_INFINITY;
      // Reuse the just-validated fix for a quick operator confirmation. Refresh it
      // if the review took too long; the server independently enforces its 60-second limit.
      if (!fix || fixAge < -5000 || fixAge > 45000) {
        const tokenTimeRemaining = Date.parse(candidate.expiresAt) - Date.now();
        if (tokenTimeRemaining <= 35000) {
          throw new Error("This face match is about to expire. Start a new scan so the location can be checked without risking an expired confirmation.");
        }
        setLocationStatus("Refreshing workplace GPS before saving…");
        const rules = await loadSettings();
        fix = await captureLocation(
          Number(rules.maxAccuracyMeters) || 35,
          (accuracy) => setLocationStatus(`Improving GPS accuracy… current best ±${accuracy} m.`),
          25000,
        );
        locationFix.current = fix;
      }
      setLocationStatus("");
      setStage("saving");
      const saved = await api<ScanResult>("operator/face-confirm", {
        method: "POST",
        body: jsonBody({ ...fix, confirmationToken: candidate.confirmationToken }),
      });

      // Read the saved event back from D1. A client-side match alone is never shown
      // as completed attendance; the receipt must correspond to the server event.
      let receipt: AttendanceReceipt | null = null;
      let receiptError = "";
      try {
        receipt = await api<AttendanceReceipt>("attendance/receipt/" + encodeURIComponent(saved.eventId));
      } catch (cause) {
        receiptError = cause instanceof Error ? cause.message : "The saved record could not be read back.";
      }
      const receiptVerified = Boolean(
        receipt?.verified &&
        receipt.attendanceId === saved.attendanceId &&
        receipt.eventId === saved.eventId,
      );
      setResult({ ...saved, receipt, receiptVerified, receiptError, gps: saved.gps || candidate.gps });
      setCandidate(null);
      locationFix.current = null;
      setStage("success");
      onDone();
    } catch (cause) {
      setLocationStatus("");
      setStage(candidate ? "review" : "ready");
      setError(cause instanceof Error ? cause.message : "Attendance could not be confirmed.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    if (sessionActiveRef.current || sessionStopping) stopContinuousSession();
    scanAbort.current?.abort();
    scanAbort.current = null;
    faceScanStartedAt.current = null;
    setFaceScanClockActive(false);
    locationFix.current = null;
    stop();
    setCandidate(null);
    setResult(null);
    setError("");
    setLocationStatus("");
    setFaceProgress(initialFaceProgress);
    setScanDiagnostics(null);
    setStage("ready");
  };

  const stageIndex: Record<Stage, number> = {
    ready: -1, camera: 0, liveness: 0, location: 1, matching: 2, review: 2, saving: 3, success: 4,
  };
  const scanWindowPercent = Math.min(
    100,
    Math.round((faceProgress.elapsedMs / Math.max(1, faceProgress.timeoutMs)) * 100),
  );

  return (
    <section className={card + " overflow-hidden !p-0"}>
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 px-4 py-5 text-white sm:px-7 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-cyan-300">KIDS WORLD · IDENTITY DESK</p>
            <h2 className="mt-2 text-xl font-extrabold tracking-tight sm:text-2xl">Face attendance</h2>
            <p className="mt-1 max-w-xl text-sm leading-5 text-slate-300">Identify the person in front of the camera against all active, enrolled employees.</p>
            {employee && <p className="mt-2 text-sm font-bold text-white">Opened from: {employee.fullName} · {employee.employeeCode} (all employees are still checked)</p>}
            {!employee && <p className="mt-2 text-sm font-bold text-white">Automatic employee identification · All active employees</p>}
          </div>
          <div className="grid h-12 w-12 place-items-center rounded-2xl border border-white/15 bg-white/10 text-cyan-200">
            <ScanFace size={25}/>
          </div>
        </div>
        <div className="mt-5 max-w-2xl rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs leading-5 text-slate-200">
          Continuous mode captures one employee at a time after two blinks and strict image-quality checks. The server selects that employee's next valid action (check-in or check-out), rejects ambiguous matches, then saves unique matches automatically. Keep this screen open and visible while attendance is running.
        </div>
      </div>

      <div className="grid min-w-0 gap-4 p-3 sm:gap-5 sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,.7fr)]">
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 lg:col-span-2">
          {modelReady ? <span className="font-semibold text-emerald-700">Face engine ready · model cached on this device</span> : <span className="font-semibold text-slate-700">Preparing face engine · first load downloads and compiles the face models</span>}
          <span className="ml-1">The first scan may take longer; later scans reuse the prepared model.</span>
          <p className="mt-1 text-[10px] leading-4 text-slate-500">Identity: {FACE_IDENTITY_MODEL_VERSION} · Anti-spoof: {FACE_ANTI_SPOOF_MODEL_VERSION}</p>
        </div>
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-slate-950">
            {open ? (
              <div className="relative">
                <video
                  ref={video}
                  autoPlay
                  muted
                  playsInline
                  className="aspect-[4/3] max-h-[620px] min-h-[230px] w-full object-cover sm:min-h-[320px]"
                  style={{ transform: cameraFacing === "user" ? "scaleX(-1)" : undefined }}
                />
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div className="relative h-[min(58vw,250px)] w-[min(58vw,250px)] rounded-[46%] border-[3px] border-cyan-300/90 shadow-[0_0_0_999px_rgba(2,6,23,.28)]">
                    <span className="absolute -left-1 -top-1 h-6 w-6 rounded-tl-xl border-l-4 border-t-4 border-white"/>
                    <span className="absolute -right-1 -top-1 h-6 w-6 rounded-tr-xl border-r-4 border-t-4 border-white"/>
                    <span className="absolute -bottom-1 -left-1 h-6 w-6 rounded-bl-xl border-b-4 border-l-4 border-white"/>
                    <span className="absolute -bottom-1 -right-1 h-6 w-6 rounded-br-xl border-b-4 border-r-4 border-white"/>
                  </div>
                </div>
                <div className="absolute bottom-3 left-3 rounded-full border border-white/15 bg-slate-950/75 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur">
                  {cameraFacing === "user" ? "Front camera" : "Rear camera"} · Live
                </div>
                {busy && stage !== "ready" && <div className="absolute right-3 top-3 inline-flex items-center gap-2 rounded-full bg-slate-950/75 px-3 py-1.5 text-xs font-semibold text-white"><LoaderCircle size={13} className="animate-spin"/> {stage === "matching" ? "Identifying" : stage === "saving" ? "Saving attendance" : stage === "location" ? "Checking GPS" : "Analysing face"}</div>}
              </div>
            ) : (
              <div className="grid aspect-[4/3] min-h-[230px] place-items-center p-4 text-center text-slate-300 sm:min-h-[320px] sm:p-8">
                <div>
                  {result ? <CheckCircle2 className="mx-auto mb-3 text-emerald-400" size={48}/> : <ScanFace className="mx-auto mb-3 text-slate-500" size={52}/>}
                  <p className="text-base font-bold text-white">{result ? "Attendance saved" : candidate ? "Employee identified" : "Camera ready"}</p>
                  <p className="mt-2 max-w-sm text-sm text-slate-400">{result ? "The attendance event is saved successfully." : candidate ? "Review the matched employee before confirming the record." : "Open the camera and follow the live verification instruction."}</p>
                </div>
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-wrap items-stretch gap-2">
            {!open && !candidate && !result && <button type="button" className={button + " min-h-11 flex-1"} onClick={() => void start("user")} disabled={busy || sessionStopping || activeJobs > 0 || queueItems.some((item) => item.status === "queued" || item.status === "processing")}><Camera size={16}/> {sessionStopping || activeJobs > 0 ? "Finishing attendance queue…" : "Open face camera"}</button>}
            {open && !sessionActive && <button type="button" className={outline + " min-h-11 flex-1"} disabled title="Disabled until face matching has been calibrated on representative, consented staff samples"><ShieldCheck size={16}/> Continuous auto-punch paused</button>}
            {open && sessionActive && <button type="button" className={button + " min-h-11 flex-1"} onClick={stopContinuousSession}><CheckCircle2 size={16}/> Stop capture & finish queue</button>}
            {open && !sessionActive && <button type="button" className={outline + " min-h-11"} onClick={() => void findEmployee()} disabled={busy || !modelReady || sessionStopping || activeJobs > 0 || queueItems.some((item) => item.status === "queued" || item.status === "processing")}><ScanFace size={15}/> Single scan</button>}
            {open && <button type="button" className={outline + " min-h-11"} onClick={() => void switchCamera()} disabled={busy || sessionActive}><RotateCcw size={15}/> Switch camera</button>}
            {open && busy && !sessionActive && <button type="button" className={outline + " min-h-11"} onClick={reset}>Cancel scan</button>}
            {candidate && <button type="button" className={button + " min-h-11 flex-1"} onClick={() => void confirmAttendance()} disabled={busy}>{busy ? <><LoaderCircle size={16} className="animate-spin"/> Validating…</> : `Confirm ${candidate.eventType === "check_in" ? "check-in" : "check-out"} & save`}</button>}
            {result && !employee && <button type="button" className={button + " min-h-11 flex-1"} onClick={() => { reset(); void start("user"); }} disabled={busy}><Camera size={15}/> Scan next employee</button>}
            {(candidate || error || (result && employee)) && <button type="button" className={outline + " min-h-11"} onClick={reset} disabled={busy}>{result && employee ? "Scan again" : "New scan"}</button>}
            {!open && !candidate && !result && error && <button type="button" className={outline + " min-h-11"} onClick={() => void start("user")}>Retry camera</button>}
          </div>

          {open && stage === "liveness" && (
            <div className="rounded-2xl border border-cyan-200 bg-cyan-50 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-bold text-cyan-950"><LoaderCircle size={15} className="animate-spin"/> Live verification in progress</div>
                <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-cyan-900">{faceProgress.framesAnalysed} frames</span>
              </div>
              <p className="mt-2 text-sm text-cyan-950">{faceProgress.message}</p>
              <div className="mt-3 flex items-center justify-between text-[11px] font-semibold text-cyan-900">
                <span>Time window used</span>
                <span>{(faceProgress.elapsedMs / 1000).toFixed(1)}s / {(faceProgress.timeoutMs / 1000).toFixed(0)}s · {scanWindowPercent}%</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-cyan-100" role="progressbar" aria-label="Face scan time window used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={scanWindowPercent}>
                <div className="h-full rounded-full bg-cyan-700 transition-[width] duration-200" style={{ width: `${scanWindowPercent}%` }}/>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-cyan-900 sm:grid-cols-3">
                <p>Faces in latest frame: <strong>{faceProgress.detectedFaces}</strong></p>
                <p>Latest analysis: <strong>{faceProgress.inferenceMs} ms</strong></p>
                <p>Average analysis: <strong>{faceProgress.averageInferenceMs} ms</strong></p>
              </div>
              <p className="mt-2 text-[11px] leading-4 text-cyan-800">The bar shows time used, not recognition accuracy. Scanning can finish as soon as image quality, two-blink liveness and the final face checks pass (up to 60 seconds per capture).</p>
            </div>
          )}
          {locationStatus && <div className="rounded-2xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950"><span className="inline-flex items-center gap-2">{sessionActive || sessionStopping ? <LoaderCircle size={15} className="animate-spin"/> : <MapPin size={15} />}{locationStatus}</span></div>}
          {(sessionActive || sessionStopping || queueItems.length > 0) && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">Attendance processing queue</p>
                  <p className="mt-1 text-xs text-slate-500">{sessionActive ? "Camera active · recognition and saving continue in parallel" : sessionStopping ? "Finishing submitted attendance jobs" : "Last session results"}</p>
                </div>
                <span className={"rounded-full px-3 py-1 text-xs font-bold " + (sessionActive ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700")}>
                  {sessionActive ? "LIVE" : sessionStopping ? "DRAINING" : "STOPPED"}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-2"><p className="text-[11px] text-slate-500">Saved</p><p className="text-lg font-extrabold text-emerald-700">{queueItems.filter((item) => item.status === "saved").length}</p></div>
                <div className="rounded-xl bg-slate-50 p-2"><p className="text-[11px] text-slate-500">Processing</p><p className="text-lg font-extrabold text-blue-700">{activeJobs + queueItems.filter((item) => item.status === "queued").length}</p></div>
                <div className="rounded-xl bg-slate-50 p-2"><p className="text-[11px] text-slate-500">Unidentified</p><p className="text-lg font-extrabold text-amber-700">{queueItems.filter((item) => item.status === "unidentified").length}</p></div>
                <div className="rounded-xl bg-slate-50 p-2"><p className="text-[11px] text-slate-500">Needs review</p><p className="text-lg font-extrabold text-rose-700">{queueItems.filter((item) => item.status === "failed" || item.status === "saved_unverified").length}</p></div>
              </div>
              {queueItems.length > 0 && <div className="mt-3 max-h-64 space-y-2 overflow-y-auto" aria-live="polite">
                {[...queueItems].reverse().map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 rounded-xl border border-slate-100 p-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="break-words font-bold text-slate-800">{item.employeeName || "Employee capture"}{item.employeeCode ? ` · ${item.employeeCode}` : ""}</p>
                      <p className="mt-1 break-words leading-4 text-slate-500">{item.message}</p>
                      {item.previewUrl && <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
                        <img src={item.previewUrl} alt="Unidentified face crop retained for local operator review" className="h-16 w-16 rounded-lg object-cover"/>
                        <div className="min-w-0"><p className="text-[11px] font-semibold text-amber-900">Temporary review image · this device only</p><button type="button" className="mt-1 text-[11px] font-bold text-rose-700 underline" onClick={() => discardReviewImage(item.id, item.previewUrl)}>Discard image</button></div>
                      </div>}
                    </div>
                    <span className={"shrink-0 rounded-full px-2 py-1 font-bold " + (
                      item.status === "saved" || item.status === "already_complete" ? "bg-emerald-100 text-emerald-800" :
                      item.status === "queued" || item.status === "processing" ? "bg-blue-100 text-blue-800" :
                      item.status === "unidentified" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"
                    )}>{item.status.replace("_", " ")}</span>
                  </div>
                ))}
              </div>}
              {sessionStopping && <p className="mt-3 text-xs font-medium text-blue-800">The camera is stopped. Already submitted jobs are being completed; do not repeat those employees until the register is checked.</p>}
            </div>
          )}

          {modelError && <div className="space-y-2"><Notice tone="error" message={modelError}/><button type="button" className={outline + " min-h-10 w-full"} onClick={() => void retryModelPreparation()}>Retry face model preparation</button></div>}
          {error && <Notice tone="error" message={error}/>}
        </div>

        <aside className="space-y-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900"><MapPin size={17} className="text-blue-700"/> Workplace GPS check</div>
            <p className="mt-1 text-xs leading-5 text-slate-500">The server checks the live GPS point, its uncertainty and the saved workplace geofence. Attendance is not recorded if any check fails.</p>
            {gpsValidation && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-xs">
                <p className={gpsValidation.withinGeofence ? "font-bold text-emerald-700" : "font-bold text-amber-700"}>{gpsValidation.withinGeofence ? "GPS accepted by server" : "GPS fix captured — server check pending"}</p>
                <p className="mt-2 text-slate-700">Accuracy: <strong>±{Math.round(gpsValidation.accuracyMeters)} m</strong> · Required: <strong>±{Math.round(gpsValidation.maxAccuracyMeters)} m or better</strong></p>
                {gpsValidation.withinGeofence && <p className="mt-1 text-slate-700">Workplace distance: <strong>{Math.round(gpsValidation.distanceMeters)} m</strong> · Allowed radius: <strong>{Math.round(gpsValidation.radiusMeters)} m</strong></p>}
                <p className="mt-1 break-all text-[10px] text-slate-500">{gpsValidation.latitude.toFixed(6)}, {gpsValidation.longitude.toFixed(6)}</p>
                <a className="mt-2 inline-block font-semibold text-blue-700 underline" href={`https://www.google.com/maps?q=${gpsValidation.latitude},${gpsValidation.longitude}`} target="_blank" rel="noreferrer">View reported GPS point in Maps</a>
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-slate-200 p-4">
            <h3 className="text-sm font-bold text-slate-900">Verification progress</h3>
            <div className="mt-3 space-y-3">
              {stages.map((item, index) => {
                const done = stage === "success" || (stageIndex[stage] > index) || (stage === "review" && index <= 2);
                const active = !done && stage !== "ready" && stageIndex[stage] === index;
                return <div key={item.key} className="flex items-start gap-3">
                  <span className={"mt-0.5 grid h-7 w-7 flex-none place-items-center rounded-full " + (done ? "bg-emerald-100 text-emerald-700" : active ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-400")}>
                    {done ? <CheckCircle2 size={15}/> : active ? <LoaderCircle size={15} className="animate-spin"/> : <span className="text-xs font-bold">{index + 1}</span>}
                  </span>
                  <div><p className={"text-sm font-semibold " + (done || active ? "text-slate-900" : "text-slate-500")}>{item.title}</p><p className="mt-0.5 text-xs leading-5 text-slate-400">{item.detail}</p></div>
                </div>;
              })}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Attendance method</p>
            <p className="mt-1 text-sm font-bold text-slate-900">Face recognition only</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">Use Single scan for each employee: the operator reviews the matched name and profile photo, then explicitly confirms check-in or check-out. Continuous auto-punch is paused until the face threshold and false-accept/false-reject rates are validated on consented samples from the actual devices.</p>
          </div>
        </aside>
      </div>

      {scanDiagnostics && (
        <div className="mx-3 mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 sm:mx-6 sm:mb-5 sm:p-4">
          <p className="font-bold text-slate-900">Scan performance diagnostics</p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <p>Face + blink: <strong>{scanDiagnostics.totalMs} ms</strong></p>
            <p>Pre-blink inference: <strong>{scanDiagnostics.preBlinkAnalysisMs} ms</strong></p>
            <p>Blink challenge: <strong>{scanDiagnostics.blinkChallengeMs} ms</strong></p>
            <p>Post-blink inference: <strong>{scanDiagnostics.postBlinkAnalysisMs} ms</strong></p>
            <p>GPS fix: <strong>{scanDiagnostics.gpsMs} ms</strong></p>
            <p>Server match: <strong>{scanDiagnostics.serverMatchMs === null ? "pending" : scanDiagnostics.serverMatchMs + " ms"}</strong></p>
          </div>
          <p className="mt-2 text-slate-500">Frames analysed: {scanDiagnostics.framesAnalysed} · Average inference: {scanDiagnostics.averageInferenceMs} ms · Slowest frame: {scanDiagnostics.maxInferenceMs} ms · Face crop: {scanDiagnostics.finalQuality.faceWidthPx} × {scanDiagnostics.finalQuality.faceHeightPx} px · Brightness: {scanDiagnostics.finalQuality.brightnessMean} · Sharpness variance: {scanDiagnostics.finalQuality.sharpnessVariance}</p>
          <p className="mt-1 text-[11px] text-slate-500">These timings are diagnostic measurements from this device, not a recognition-confidence score.</p>
          <div className="mt-3 rounded-xl border border-violet-200 bg-white p-3">
            <p className="font-bold text-violet-950">MiniFASNet-V2 · shadow-only anti-spoof diagnostic</p>
            {scanDiagnostics.miniFasNetShadow.status === "pending" ? (
              <p className="mt-1 text-xs text-slate-600">Loading the pinned model and analysing one captured frame in the background. Attendance does not wait for this result.</p>
            ) : scanDiagnostics.miniFasNetShadow.status === "ok" ? (
              <>
                <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <p>Live class<br/><strong>{scanDiagnostics.miniFasNetShadow.liveScore?.toFixed(1)}%</strong></p>
                  <p>Print attack<br/><strong>{scanDiagnostics.miniFasNetShadow.printAttackScore?.toFixed(1)}%</strong></p>
                  <p>Replay attack<br/><strong>{scanDiagnostics.miniFasNetShadow.replayAttackScore?.toFixed(1)}%</strong></p>
                </div>
                <p className="mt-2 text-[11px] text-slate-500">Model load: {scanDiagnostics.miniFasNetShadow.modelLoadMs} ms · Inference: {scanDiagnostics.miniFasNetShadow.inferenceMs} ms</p>
              </>
            ) : (
              <p className="mt-1 text-xs text-amber-800">Shadow model unavailable: {scanDiagnostics.miniFasNetShadow.reason || "No diagnostic result."}</p>
            )}
            <p className="mt-2 text-[11px] leading-4 text-violet-800">Research diagnostic only. Scores are not identity probabilities, calibrated risk scores, certified liveness, or attendance decisions. Human 3.3.6 remains the identity-descriptor model for existing employee templates.</p>
          </div>
        </div>
      )}

      {candidate && (
        <div className="mx-3 mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 sm:mx-6 sm:mb-5 sm:rounded-3xl sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-100 text-emerald-700"><UserRoundCheck size={20}/></span>
              <div><p className="text-sm font-extrabold text-emerald-950">Employee match found</p><p className="text-xs text-emerald-800">Suggested action: {candidate.eventType === "check_in" ? "Check-in" : "Check-out"}. Review the person and profile photo before confirming.</p></div>
            </div>
            <span className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-emerald-800">Match pending confirmation</span>
          </div>
          <div className="mt-4 flex min-w-0 items-start gap-3 rounded-2xl border border-emerald-100 bg-white p-3">
            {candidate.employee.profileImageUrl
              ? <img src={candidate.employee.profileImageUrl} alt={candidate.employee.fullName} className="h-14 w-14 flex-none rounded-xl object-cover sm:h-16 sm:w-16"/>
              : <div className="grid h-14 w-14 flex-none place-items-center rounded-xl bg-slate-100 text-lg font-bold text-slate-600 sm:h-16 sm:w-16">{candidate.employee.fullName.split(" ").map((part) => part[0]).slice(0, 2).join("")}</div>}
            <div className="min-w-0"><p className="break-words text-base font-extrabold text-slate-900 sm:text-lg">{candidate.employee.fullName}</p><p className="mt-1 text-sm text-slate-600">{candidate.employee.employeeCode} · {candidate.employee.designation}</p><p className="mt-1 text-xs text-slate-400">Matched at {new Date(matchedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}</p></div>
          </div>
          <p className="mt-3 text-xs leading-5 text-emerald-900">The face match is an automated signal, not a guarantee of identity. Confirm that the person in front of you matches the profile photo.</p>
          <p className="mt-1 text-xs text-emerald-800">This confirmation expires at {new Date(candidate.expiresAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" })}.</p>
        </div>
      )}

      {result && (
        <div className="mx-3 mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 sm:mx-6 sm:mb-5 sm:rounded-3xl sm:p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 size={22} className="mt-0.5 flex-none text-emerald-700"/>
            <div className="min-w-0">
              <p className="font-extrabold text-emerald-950">{result.receiptVerified ? "Attendance saved and verified" : "Attendance saved — receipt check incomplete"}</p>
              <p className="mt-1 break-words text-xs leading-5 text-emerald-800">{result.event === "check_in" ? "Check-in" : "Check-out"} saved for {result.employee.fullName}.</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm text-slate-700 sm:grid-cols-3">
            <p><span className="text-xs text-slate-500">Employee ID</span><br/><strong>{result.employee.employeeCode}</strong></p>
            <p><span className="text-xs text-slate-500">Server time</span><br/><strong>{new Date(result.timestamp).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</strong></p>
            <p><span className="text-xs text-slate-500">Workplace distance</span><br/><strong>{result.distanceMeters} m</strong></p>
            <p><span className="text-xs text-slate-500">GPS uncertainty</span><br/><strong>±{Math.round(result.accuracyMeters)} m</strong></p>
          </div>
          <div className="mt-4 rounded-xl border border-emerald-200 bg-white p-3">
            {result.gps && <div className="mb-3 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-900"><strong>GPS verified:</strong> ±{Math.round(result.gps.accuracyMeters)} m accuracy · {Math.round(result.gps.distanceMeters)} m from workplace pin · {Math.round(result.gps.radiusMeters)} m allowed radius. <a className="ml-1 underline" href={`https://www.google.com/maps?q=${result.gps.latitude},${result.gps.longitude}`} target="_blank" rel="noreferrer">View map</a></div>}
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">Server record receipt</p>
            <p className="mt-2 text-[11px] text-slate-500">Attendance record ID</p>
            <p className="break-all font-mono text-xs font-semibold text-slate-800">{result.attendanceId}</p>
            <p className="mt-2 text-[11px] text-slate-500">Attendance event ID</p>
            <p className="break-all font-mono text-xs font-semibold text-slate-800">{result.eventId}</p>
            {result.receiptVerified && result.receipt && <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-5 text-emerald-800">Read back from the database: {result.receipt.auditAction} · {result.receipt.operatorName} · {new Date(result.receipt.auditAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>}
          </div>
          {!result.receiptVerified && <Notice tone="error" message={result.receiptError || "The attendance API confirmed a save, but the separate database receipt could not be verified. Refresh Attendance records before attempting another scan."}/>}
        </div>
      )}

      <div className="border-t border-slate-100 px-3 py-4 sm:px-6">
        <div className="mb-3 flex justify-end"><button type="button" className={outline + " min-h-9"} onClick={onCancel} disabled={busy || sessionStopping}>Back to employee list</button></div>
        <p className="flex items-start gap-2 text-xs leading-5 text-slate-500"><ShieldCheck size={16} className="mt-0.5 flex-none text-blue-700"/> The live camera frame is processed on this device and is not uploaded or saved as a photo/video; a numeric face descriptor is sent to the server for matching. Blink and anti-spoof/liveness signals are browser-side checks, not certified liveness detection or proof against a modified browser. The server writes a timestamped attendance event with GPS and an Admin audit row, then the scanner reads that record back. Test printed images, screen replay, recorded video and real devices before relying on attendance for payroll or disciplinary decisions.</p>
      </div>
    </section>
  );
}
