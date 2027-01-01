export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (typeof window !== "undefined") {
    const branchId = window.localStorage.getItem("kw.activeBranchId");
    if (branchId) headers.set("X-Branch-Id", branchId);
  }
  const normalizedPath = path.split("/").filter(Boolean).join("/");
  const response = await fetch("/api/" + normalizedPath, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  const type = response.headers.get("Content-Type") || "";
  const payload = type.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new ApiError(response.status, payload?.error || "The request could not be completed.");
  return payload as T;
}

export function jsonBody(value: unknown) {
  return JSON.stringify(value);
}
