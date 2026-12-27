export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type ApiRequestInit = RequestInit & {
  /** Optional per-call override, primarily for deliberately short client-side deadlines. */
  timeoutMs?: number;
};

const READ_TIMEOUT_MS = 20_000;
const WRITE_TIMEOUT_MS = 35_000;
const UPLOAD_TIMEOUT_MS = 90_000;

function timeoutMessage(method: string, timedOut: boolean): string {
  if (timedOut) {
    return ["GET", "HEAD", "OPTIONS"].includes(method)
      ? "The server did not respond in time. Check your connection and refresh the page before trying again."
      : "The server did not respond in time. This change may still have been saved; refresh the register or reopen the record before retrying.";
  }
  return "The network connection was interrupted. Check the register before repeating an action because the server may already have saved it.";
}

export async function api<T = any>(path: string, options: ApiRequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (typeof window !== "undefined") {
    const branchId = window.localStorage.getItem("kw.activeBranchId");
    if (branchId) headers.set("X-Branch-Id", branchId);
  }

  const normalizedPath = path.split("/").filter(Boolean).join("/");
  const method = String(options.method || "GET").toUpperCase();
  const defaultTimeout = isFormData
    ? UPLOAD_TIMEOUT_MS
    : ["GET", "HEAD", "OPTIONS"].includes(method)
      ? READ_TIMEOUT_MS
      : WRITE_TIMEOUT_MS;
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(1, Number(options.timeoutMs))
    : defaultTimeout;
  const { timeoutMs: _timeoutOverride, signal: callerSignal, ...requestOptions } = options;
  const controller = new AbortController();
  let timedOut = false;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) {
    abortFromCaller();
  } else {
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }

  timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch("/api/" + normalizedPath, {
      ...requestOptions,
      method,
      headers,
      signal: controller.signal,
      credentials: "same-origin",
      cache: "no-store",
    });

    const type = response.headers.get("Content-Type") || "";
    let payload: any = null;
    if (type.toLowerCase().includes("application/json")) {
      try {
        payload = await response.json();
      } catch {
        if (callerSignal?.aborted) throw new ApiError(499, "The request was cancelled.");
        if (timedOut) throw new ApiError(408, timeoutMessage(method, true));
        throw new ApiError(
          502,
          "The server returned an unreadable response. Refresh the register before repeating the action.",
        );
      }
    }

    if (!response.ok) {
      throw new ApiError(response.status, payload?.error || "The request could not be completed.");
    }
    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (timedOut) throw new ApiError(408, timeoutMessage(method, true));
    if (callerSignal?.aborted) throw new ApiError(499, "The request was cancelled.");
    throw new ApiError(0, timeoutMessage(method, false));
  } finally {
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}

export function jsonBody(value: unknown) {
  return JSON.stringify(value);
}
