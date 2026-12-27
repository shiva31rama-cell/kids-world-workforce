import assert from "node:assert/strict";
import test from "node:test";
import { api, ApiError } from "../src/lib/api.ts";

test("API client uses same-origin credentials and parses JSON responses", async () => {
  const originalFetch = globalThis.fetch;
  let requestInit: RequestInit | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestInit = init;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }) as typeof fetch;

  try {
    const result = await api<{ ok: boolean }>("attendance");
    assert.deepEqual(result, { ok: true });
    assert.equal(requestInit?.credentials, "same-origin");
    assert.equal(requestInit?.cache, "no-store");
    assert.equal(requestInit?.method, "GET");
    assert.ok(requestInit?.signal instanceof AbortSignal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("API client converts an interrupted network request into a safe uncertain-result error", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;

  try {
    await assert.rejects(
      api("attendance/manual", { method: "POST", body: JSON.stringify({}) }),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 0);
        assert.match(error.message, /may already have saved it/);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("API client aborts a request at its configured deadline and warns before retrying writes", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    return await new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) {
        reject(new Error("A timeout signal was not supplied."));
        return;
      }
      const abort = () => reject(new DOMException("The request was aborted.", "AbortError"));
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      api("attendance/manual", {
        method: "POST",
        body: JSON.stringify({}),
        timeoutMs: 10,
      }),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 408);
        assert.match(error.message, /may still have been saved/);
        assert.match(error.message, /refresh the register/i);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("API client preserves server error messages", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Branch GPS is not configured." }), {
    status: 409,
    headers: { "Content-Type": "application/json" },
  })) as typeof fetch;

  try {
    await assert.rejects(
      api("attendance"),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 409);
        assert.equal(error.message, "Branch GPS is not configured.");
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("API deadline also covers a stalled JSON response body", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener("abort", () => {
          controller.error(new DOMException("The response body was aborted.", "AbortError"));
        }, { once: true });
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      api("dashboard", { timeoutMs: 10 }),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 408);
        assert.match(error.message, /did not respond in time/);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("caller cancellation is not reported as a server timeout", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Caller cancelled the request.", "AbortError"));
      }, { once: true });
    });
  }) as typeof fetch;

  const caller = new AbortController();
  try {
    const pending = api("dashboard", { signal: caller.signal, timeoutMs: 1000 });
    caller.abort();
    await assert.rejects(
      pending,
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 499);
        assert.equal(error.message, "The request was cancelled.");
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
