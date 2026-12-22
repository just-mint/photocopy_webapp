import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AuthError,
  HttpError,
  classifyHttpStatus,
  computeJournalRetryDelayMs,
  createAgentRuntime,
  parsePositiveIntEnv,
  parseRetryAfterMs,
} from "../print-agent/runtime.mjs";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "photocopy-agent-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("Print Agent runtime (retry, quarantine, single-flight, auth, timeout)", () => {
  it("validates positive integer env vars, HTTP status classification, and Retry-After parsing", () => {
    expect(parsePositiveIntEnv(undefined, 15000, 1000)).toBe(15000);
    expect(parsePositiveIntEnv("", 15000, 1000)).toBe(15000);
    expect(parsePositiveIntEnv("NaN", 15000, 1000)).toBe(15000);
    expect(parsePositiveIntEnv("-500", 15000, 1000)).toBe(15000);
    expect(parsePositiveIntEnv("0", 15000, 1000)).toBe(15000);
    expect(parsePositiveIntEnv("250", 15000, 1000)).toBe(1000);
    expect(parsePositiveIntEnv("12000", 15000, 1000)).toBe(12000);

    expect(classifyHttpStatus(401)).toBe("auth");
    expect(classifyHttpStatus(403)).toBe("auth");
    expect(classifyHttpStatus(400)).toBe("permanent");
    expect(classifyHttpStatus(404)).toBe("permanent");
    expect(classifyHttpStatus(409)).toBe("permanent");
    expect(classifyHttpStatus(408)).toBe("retryable");
    expect(classifyHttpStatus(429)).toBe("retryable");
    expect(classifyHttpStatus(500)).toBe("retryable");
    expect(classifyHttpStatus(503)).toBe("retryable");

    const nowMs = Date.parse("2026-12-22T15:00:00.000Z");
    expect(parseRetryAfterMs("7", nowMs)).toBe(7000);
    expect(parseRetryAfterMs("2.5", nowMs)).toBe(2500);
    expect(parseRetryAfterMs("Tue, 22 Dec 2026 15:00:12 GMT", nowMs)).toBe(
      12000,
    );
    expect(parseRetryAfterMs("invalid-header", nowMs)).toBeNull();

    expect(computeJournalRetryDelayMs(1)).toBe(2000);
    expect(computeJournalRetryDelayMs(2)).toBe(4000);
    expect(computeJournalRetryDelayMs(10)).toBe(60000);
    expect(computeJournalRetryDelayMs(1, 15000)).toBe(15000);
    expect(computeJournalRetryDelayMs(1, 999999)).toBe(300000);
  });

  it("quarantines permanent 404/400 responses into a bounded dead-letter file (max 50) without infinite retry", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");
    const deadLetterPath = path.join(dir, ".dispatch-journal-deadletter.json");

    let completeCalls = 0;
    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      deadLetterPath,
      maxDeadLetterEntries: 50,
      fetchImpl: (async () => {
        completeCalls += 1;
        return jsonResponse(404, {
          error: "Lệnh in đã kết thúc với trạng thái khác.",
        });
      }) as typeof fetch,
    });

    // Report 55 permanently-404 dispatches -> journal must stay empty and dead-letter capped at 50
    for (let i = 1; i <= 55; i++) {
      const ok = await runtime.reportDispatchOutcome(
        `dispatch-${String(i).padStart(3, "0")}`,
        "completed",
        null,
      );
      expect(ok).toBe(false);
    }

    expect(completeCalls).toBe(55);
    expect(runtime.loadJournalSync()).toEqual({});

    const deadLetters = runtime.loadDeadLetterSync();
    expect(deadLetters).toHaveLength(50);
    expect(deadLetters[0].dispatchId).toBe("dispatch-006");
    expect(deadLetters[49].dispatchId).toBe("dispatch-055");
    expect(deadLetters[49].statusCode).toBe(404);

    // Subsequent flushes must NOT re-attempt quarantined dispatches
    const flushStats = await runtime.flushPendingJournalReports(false);
    expect(flushStats.attempted).toBe(0);
    expect(completeCalls).toBe(55);
  });

  it("applies backoff and respects Retry-After on 429/500, then delivers cleanly on recovery", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");
    let nowMs = 1_700_000_000_000;
    let attempt = 0;

    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      now: () => nowMs,
      fetchImpl: (async () => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            429,
            { error: "Too many requests" },
            { "Retry-After": "12" },
          );
        }
        if (attempt === 2) {
          return jsonResponse(503, { error: "Temporary outage" });
        }
        return jsonResponse(200, { ok: true });
      }) as typeof fetch,
    });

    // Attempt 1 -> 429 with Retry-After: 12s
    const first = await runtime.reportDispatchOutcome("d-retry-1", "completed");
    expect(first).toBe(false);
    expect(attempt).toBe(1);

    const afterFirst = runtime.loadJournalSync()["d-retry-1"];
    expect(afterFirst.attempts).toBe(1);
    expect(afterFirst.nextRetryAt).toBe(nowMs + 12_000);

    // 5s later: still deferred, must not hit network
    nowMs += 5_000;
    const deferredStats = await runtime.flushPendingJournalReports(false);
    expect(deferredStats.deferred).toBe(1);
    expect(deferredStats.attempted).toBe(0);
    expect(attempt).toBe(1);

    // 7s more (12s total): due -> hits 503 -> exponential backoff for attempt 2 (4s)
    nowMs += 7_000;
    const secondStats = await runtime.flushPendingJournalReports(false);
    expect(secondStats.attempted).toBe(1);
    expect(secondStats.delivered).toBe(0);
    expect(attempt).toBe(2);
    expect(runtime.loadJournalSync()["d-retry-1"].nextRetryAt).toBe(
      nowMs + 4_000,
    );

    // 4s later: succeeds -> removed from journal
    nowMs += 4_000;
    const finalStats = await runtime.flushPendingJournalReports(false);
    expect(finalStats.delivered).toBe(1);
    expect(attempt).toBe(3);
    expect(runtime.loadJournalSync()).toEqual({});
  });

  it("prevents duplicate /complete requests across overlapping direct report and flush calls", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");

    let notifyFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      notifyFetchStarted = resolve;
    });
    let releaseFirstRequest!: () => void;
    let calls = 0;

    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      fetchImpl: (async () => {
        calls += 1;
        notifyFetchStarted();
        await new Promise<void>((resolve) => {
          releaseFirstRequest = resolve;
        });
        return jsonResponse(200, { ok: true });
      }) as typeof fetch,
    });

    const directPromise = runtime.reportDispatchOutcome("d-single", "completed");
    // Deterministic wait until the first HTTP call is actually in-flight
    await fetchStarted;

    // Overlapping flushes from pollLoop & heartbeat must skip the in-flight dispatch
    const [f1, f2] = await Promise.all([
      runtime.flushPendingJournalReports(false),
      runtime.flushPendingJournalReports(false),
    ]);
    expect(f1.attempted).toBe(0);
    expect(f2.attempted).toBe(0);
    expect(calls).toBe(1);

    releaseFirstRequest();
    expect(await directPromise).toBe(true);
    expect(calls).toBe(1);
    expect(runtime.loadJournalSync()).toEqual({});
  });

  it("handles legacy journal records and promotes crashed launching records to unknown only on startup", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");

    // Seed pre-existing journal containing:
    // 1. Legacy record (no phase, attempts, or nextRetryAt)
    // 2. Launching record from an abrupt process crash
    fs.writeFileSync(
      journalPath,
      JSON.stringify({
        "d-legacy": {
          status: "completed",
          errorMessage: null,
          updatedAt: "2026-12-21T10:00:00.000Z",
        },
        "d-crashed": {
          phase: "launching",
          printerName: "Canon LBP2900",
          startedAt: "2026-12-21T10:01:00.000Z",
        },
      }),
      "utf8",
    );

    const sent: Array<{ url: string; status: string; errorMessage: string | null }> = [];
    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || "{}"));
        sent.push({
          url: String(url),
          status: body.status,
          errorMessage: body.errorMessage,
        });
        return jsonResponse(200, { ok: true });
      }) as typeof fetch,
    });

    // Regular non-startup flush must deliver legacy record but leave active launching alone
    const normalStats = await runtime.flushPendingJournalReports(false);
    expect(normalStats.delivered).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain("/d-legacy/complete");
    expect(sent[0].status).toBe("completed");
    expect(runtime.loadJournalSync()["d-crashed"]?.phase).toBe("launching");

    // Startup flush promotes crashed launching record to `unknown` (never auto-reprints)
    const startupStats = await runtime.flushPendingJournalReports(true);
    expect(startupStats.delivered).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].url).toContain("/d-crashed/complete");
    expect(sent[1].status).toBe("unknown");
    expect(sent[1].errorMessage).toContain("khay giấy");
    expect(runtime.loadJournalSync()).toEqual({});
  });

  it("propagates AuthError on agent API 401/403 without losing journal, while treating PDF download 403 as non-auth failure", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");

    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_revoked_token_1234567890",
      journalPath,
      fetchImpl: (async (url: string | URL | Request) => {
        if (String(url).startsWith("https://r2.storage.test/")) {
          return new Response("AccessDenied", { status: 403 });
        }
        return jsonResponse(403, { error: "Khóa xác thực bị thu hồi." });
      }) as typeof fetch,
    });

    // Agent API 403 -> AuthError propagated and journal preserved on disk for restart after token fix
    await expect(
      runtime.reportDispatchOutcome("d-auth", "completed"),
    ).rejects.toBeInstanceOf(AuthError);
    expect(runtime.loadJournalSync()["d-auth"]?.status).toBe("completed");
    expect(runtime.loadDeadLetterSync()).toHaveLength(0);

    await expect(
      runtime.flushPendingJournalReports(false),
    ).rejects.toBeInstanceOf(AuthError);
    expect(runtime.loadJournalSync()["d-auth"]?.status).toBe("completed");

    // Storage presigned URL 403 -> normal Error (NOT AuthError) so agent stays alive
    let downloadErr: unknown = null;
    try {
      await runtime.downloadPdfBuffer("https://r2.storage.test/expired.pdf");
    } catch (err) {
      downloadErr = err;
    }
    expect(downloadErr).toBeInstanceOf(Error);
    expect(downloadErr).not.toBeInstanceOf(AuthError);
    expect(downloadErr).not.toBeInstanceOf(HttpError);
    expect(String((downloadErr as Error).message)).toContain("403");
  });

  it("aborts hung API and PDF download requests via active timeouts", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");

    const hangingFetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener("abort", () => {
          reject(signal.reason);
        });
      })) as typeof fetch;

    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      apiTimeoutMs: 120,
      downloadTimeoutMs: 120,
      fetchImpl: hangingFetch,
    });

    await expect(
      runtime.apiPost("/api/print-agent/claim", {}),
    ).rejects.toThrow("Quá thời gian kết nối API");

    await expect(
      runtime.downloadPdfBuffer("https://r2.storage.test/slow.pdf"),
    ).rejects.toThrow("Quá thời gian tải tệp PDF");
  });

  it("rejects HTTP 200 with corrupt JSON or ok !== true and preserves journal entry for retry", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");
    let call = 0;

    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      fetchImpl: (async () => {
        call += 1;
        if (call === 1) {
          // Captive portal / truncated proxy body on HTTP 200
          return new Response("<html>Gateway glitch</html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
        }
        return jsonResponse(200, { ok: false, error: "unexpected" });
      }) as typeof fetch,
    });

    await expect(runtime.apiPost("/api/print-agent/claim", {})).rejects.toThrow(
      "Phản hồi JSON không hợp lệ",
    );

    const delivered = await runtime.reportDispatchOutcome(
      "d-bad-200",
      "completed",
    );
    expect(delivered).toBe(false);
    // Must remain queued in journal rather than being dropped as delivered
    expect(runtime.loadJournalSync()["d-bad-200"]?.status).toBe("completed");
    expect(runtime.loadJournalSync()["d-bad-200"]?.attempts).toBe(1);
  });

  it("aborts when timeout fires AFTER HTTP 200 headers while reading response body", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");

    const stalledBodyFetch = ((_url: string | URL | Request, init?: RequestInit) => {
      const signal = init?.signal;
      const stalledResponse = {
        ok: true,
        status: 200,
        headers: new Headers({ "Content-Type": "application/json" }),
        json: () =>
          new Promise((_resolve, reject) => {
            if (signal?.aborted) {
              reject(signal.reason);
              return;
            }
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
        arrayBuffer: () =>
          new Promise((_resolve, reject) => {
            if (signal?.aborted) {
              reject(signal.reason);
              return;
            }
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      } as unknown as Response;
      return Promise.resolve(stalledResponse);
    }) as typeof fetch;

    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      apiTimeoutMs: 120,
      downloadTimeoutMs: 120,
      fetchImpl: stalledBodyFetch,
    });

    await expect(
      runtime.apiPost("/api/print-agent/dispatches/d1/lease", {}),
    ).rejects.toThrow("Quá thời gian kết nối API");

    const delivered = await runtime.reportDispatchOutcome(
      "d-stalled-body",
      "completed",
    );
    expect(delivered).toBe(false);
    expect(runtime.loadJournalSync()["d-stalled-body"]?.status).toBe("completed");

    await expect(
      runtime.downloadPdfBuffer("https://r2.storage.test/stalled.pdf"),
    ).rejects.toThrow("Quá thời gian tải tệp PDF");
  });

  it("preserves HTTP status classification (401/404/429 + Retry-After) even if error body times out", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");
    const deadLetterPath = path.join(dir, ".dispatch-journal-deadletter.json");
    const nowMs = 1_700_000_000_000;

    const makeStalledErrorResponse = (
      status: number,
      headers: Record<string, string>,
      signal?: AbortSignal | null,
    ) =>
      ({
        ok: false,
        status,
        headers: new Headers(headers),
        json: () =>
          new Promise((_resolve, reject) => {
            if (signal?.aborted) {
              reject(signal.reason);
              return;
            }
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      }) as unknown as Response;

    let step = 0;
    const runtime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      deadLetterPath,
      now: () => nowMs,
      apiTimeoutMs: 110,
      fetchImpl: ((_url: string | URL | Request, init?: RequestInit) => {
        step += 1;
        if (step === 1) {
          return Promise.resolve(
            makeStalledErrorResponse(401, {}, init?.signal),
          );
        }
        if (step === 2) {
          return Promise.resolve(
            makeStalledErrorResponse(404, {}, init?.signal),
          );
        }
        return Promise.resolve(
          makeStalledErrorResponse(429, { "Retry-After": "18" }, init?.signal),
        );
      }) as typeof fetch,
    });

    // 401 with stalled body -> still AuthError (not generic timeout Error)
    await expect(
      runtime.apiPost("/api/print-agent/claim", {}),
    ).rejects.toBeInstanceOf(AuthError);

    // 404 with stalled body -> still quarantined into dead-letter
    const ok404 = await runtime.reportDispatchOutcome(
      "d-stalled-404",
      "completed",
    );
    expect(ok404).toBe(false);
    expect(runtime.loadJournalSync()["d-stalled-404"]).toBeUndefined();
    expect(runtime.loadDeadLetterSync().map((e) => e.dispatchId)).toContain(
      "d-stalled-404",
    );

    // 429 with stalled body -> still respects Retry-After: 18s
    const ok429 = await runtime.reportDispatchOutcome(
      "d-stalled-429",
      "completed",
    );
    expect(ok429).toBe(false);
    expect(runtime.loadJournalSync()["d-stalled-429"]?.nextRetryAt).toBe(
      nowMs + 18_000,
    );
  });

  it("writes dead-letter BEFORE deleting journal and preserves reporting nextRetryAt across restarts", async () => {
    const dir = await makeTempDir();
    const journalPath = path.join(dir, ".dispatch-journal.json");
    // Make deadLetterPath point to an existing directory so rename to deadLetterPath fails
    const invalidDeadLetterPath = path.join(dir, "deadletter-dir");
    fs.mkdirSync(invalidDeadLetterPath);

    const failQuarantineRuntime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath,
      deadLetterPath: invalidDeadLetterPath,
      fetchImpl: (async () =>
        jsonResponse(404, { error: "Not found" })) as typeof fetch,
    });

    await expect(
      failQuarantineRuntime.reportDispatchOutcome("d-keep-on-err", "completed"),
    ).rejects.toThrow();
    // Because dead-letter write failed first, the active journal entry must NOT have been deleted
    expect(
      failQuarantineRuntime.loadJournalSync()["d-keep-on-err"]?.status,
    ).toBe("completed");

    // Now test restart preserving nextRetryAt for reporting entries while recovering launching immediately
    const dir2 = await makeTempDir();
    const journalPath2 = path.join(dir2, ".dispatch-journal.json");
    const nowMs = 1_700_000_000_000;
    fs.writeFileSync(
      journalPath2,
      JSON.stringify({
        "d-rate-limited": {
          phase: "reporting",
          status: "completed",
          errorMessage: null,
          attempts: 1,
          nextRetryAt: nowMs + 30_000,
          updatedAt: new Date(nowMs).toISOString(),
        },
        "d-crashed-startup": {
          phase: "launching",
          printerName: "Ricoh MP",
          startedAt: new Date(nowMs - 5000).toISOString(),
        },
      }),
      "utf8",
    );

    const calledUrls: string[] = [];
    const startupRuntime = createAgentRuntime({
      appUrl: "https://shop.test",
      token: "pa_test_token_1234567890",
      journalPath: journalPath2,
      now: () => nowMs,
      fetchImpl: (async (url: string | URL | Request) => {
        calledUrls.push(String(url));
        return jsonResponse(200, { ok: true });
      }) as typeof fetch,
    });

    const stats = await startupRuntime.flushPendingJournalReports(true);
    expect(stats.delivered).toBe(1);
    expect(stats.deferred).toBe(1);
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain("/d-crashed-startup/complete");
    // Rate-limited reporting entry stays deferred until nextRetryAt passes
    expect(startupRuntime.loadJournalSync()["d-rate-limited"]?.nextRetryAt).toBe(
      nowMs + 30_000,
    );
  });
});
