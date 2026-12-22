import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export const DEFAULT_API_TIMEOUT_MS = 15_000;
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_DEAD_LETTER_ENTRIES = 50;
export const MAX_JOURNAL_BACKOFF_MS = 60_000;
export const MAX_RETRY_AFTER_MS = 300_000;

export class AuthError extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   */
  constructor(message, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export class HttpError extends Error {
  /**
   * @param {string} message
   * @param {{ status: number; permanent: boolean; retryAfterMs?: number | null }} opts
   */
  constructor(message, opts) {
    super(message);
    this.name = "HttpError";
    this.status = opts.status;
    this.permanent = opts.permanent;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
}

/**
 * Safely parses a positive integer environment value, falling back cleanly on
 * empty, NaN, Infinity, zero, or negative inputs.
 *
 * @param {string | number | undefined | null} rawValue
 * @param {number} fallback
 * @param {number} [minValue]
 * @returns {number}
 */
export function parsePositiveIntEnv(rawValue, fallback, minValue = 1) {
  if (rawValue === undefined || rawValue === null) return fallback;
  const text = String(rawValue).trim();
  if (!text) return fallback;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(minValue, Math.floor(parsed));
}

/**
 * Classifies an HTTP status from Print Agent APIs into auth, permanent 4xx, or retryable.
 *
 * @param {number} status
 * @returns {"auth" | "permanent" | "retryable"}
 */
export function classifyHttpStatus(status) {
  if (status === 401 || status === 403) return "auth";
  if (status === 408 || status === 429) return "retryable";
  if (status >= 400 && status < 500) return "permanent";
  return "retryable";
}

/**
 * Parses an HTTP `Retry-After` header (delta-seconds or HTTP-date) into ms.
 *
 * @param {string | null | undefined} headerValue
 * @param {number} [nowMs]
 * @returns {number | null}
 */
export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1000);
    }
    return null;
  }

  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

/**
 * Computes the next retry delay in ms for a failed journal report.
 *
 * @param {number} attempts - 1-indexed failure count
 * @param {number | null | undefined} [retryAfterMs]
 * @returns {number}
 */
export function computeJournalRetryDelayMs(attempts, retryAfterMs = null) {
  if (
    typeof retryAfterMs === "number" &&
    Number.isFinite(retryAfterMs) &&
    retryAfterMs >= 0
  ) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, Math.ceil(retryAfterMs)));
  }
  const safeAttempts = Math.max(1, Math.floor(attempts));
  return Math.min(
    MAX_JOURNAL_BACKOFF_MS,
    2000 * Math.pow(2, safeAttempts - 1),
  );
}

/**
 * @typedef {Object} JournalRecord
 * @property {"launching" | "reporting"} [phase]
 * @property {"completed" | "failed" | "unknown"} [status]
 * @property {string | null} [errorMessage]
 * @property {string} [printerName]
 * @property {string} [startedAt]
 * @property {string} [updatedAt]
 * @property {number} [attempts]
 * @property {number} [nextRetryAt]
 * @property {string | null} [lastError]
 */

/**
 * @typedef {Object} DeadLetterEntry
 * @property {string} dispatchId
 * @property {string | null} status
 * @property {string | null} errorMessage
 * @property {number} statusCode
 * @property {string} lastError
 * @property {string} quarantinedAt
 * @property {number} attempts
 */

/**
 * @typedef {Object} AgentRuntimeOptions
 * @property {string} appUrl
 * @property {string} token
 * @property {string} journalPath
 * @property {string} [deadLetterPath]
 * @property {typeof fetch} [fetchImpl]
 * @property {() => number} [now]
 * @property {(level: string, message: string) => void} [log]
 * @property {number} [apiTimeoutMs]
 * @property {number} [downloadTimeoutMs]
 * @property {number} [maxDeadLetterEntries]
 */

/**
 * Creates an injectable Print Agent runtime handling authenticated API requests,
 * timed PDF downloads, crash-recovery journaling, dead-letter quarantine, and
 * single-flight report flushing.
 *
 * @param {AgentRuntimeOptions} options
 */
export function createAgentRuntime(options) {
  const appUrl = String(options.appUrl || "").trim().replace(/\/+$/, "");
  const token = String(options.token || "").trim();
  const journalPath = options.journalPath;
  const deadLetterPath =
    options.deadLetterPath ||
    path.join(path.dirname(journalPath), ".dispatch-journal-deadletter.json");
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const now = options.now || (() => Date.now());
  const log = options.log || (() => {});
  const apiTimeoutMs = parsePositiveIntEnv(
    options.apiTimeoutMs,
    DEFAULT_API_TIMEOUT_MS,
    100,
  );
  const downloadTimeoutMs = parsePositiveIntEnv(
    options.downloadTimeoutMs,
    DEFAULT_DOWNLOAD_TIMEOUT_MS,
    100,
  );
  const maxDeadLetterEntries = parsePositiveIntEnv(
    options.maxDeadLetterEntries,
    DEFAULT_MAX_DEAD_LETTER_ENTRIES,
    1,
  );

  /** @type {Promise<void>} */
  let fileQueue = Promise.resolve();
  /** @type {Set<string>} */
  const inFlightDispatches = new Set();
  /** @type {Promise<{ attempted: number; delivered: number; quarantined: number; deferred: number }> | null} */
  let activeFlushPromise = null;

  /**
   * @param {string} targetPath
   * @param {unknown} value
   */
  async function writeJsonAtomic(targetPath, value) {
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    const tmpFile = `${targetPath}.tmp.${suffix}`;
    await fsp.writeFile(tmpFile, JSON.stringify(value, null, 2), "utf8");
    await fsp.rename(tmpFile, targetPath);
  }

  /**
   * @returns {Record<string, JournalRecord>}
   */
  function loadJournalSync() {
    if (!fs.existsSync(journalPath)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(journalPath, "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  /**
   * @returns {DeadLetterEntry[]}
   */
  function loadDeadLetterSync() {
    if (!fs.existsSync(deadLetterPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(deadLetterPath, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Serializes journal mutations through a single atomic queue.
   *
   * @param {(journal: Record<string, JournalRecord>) => void} mutator
   * @returns {Promise<void>}
   */
  function updateJournal(mutator) {
    const run = fileQueue
      .catch(() => {})
      .then(async () => {
        const data = loadJournalSync();
        mutator(data);
        await writeJsonAtomic(journalPath, data);
      });
    fileQueue = run.catch((err) => {
      log(
        "WARN",
        `Lỗi ghi nhật ký cục bộ: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    return run;
  }

  /**
   * Records a permanently rejected dispatch in the bounded dead-letter file FIRST,
   * and only removes it from the active journal after the dead-letter write succeeds
   * (deduplicating by `dispatchId` so a crash mid-quarantine never loses both records).
   *
   * @param {string} dispatchId
   * @param {DeadLetterEntry} entry
   * @returns {Promise<void>}
   */
  function quarantineDispatch(dispatchId, entry) {
    const run = fileQueue
      .catch(() => {})
      .then(async () => {
        const deadLetters = loadDeadLetterSync().filter(
          (item) => item && item.dispatchId !== dispatchId,
        );
        deadLetters.push(entry);
        const bounded =
          deadLetters.length > maxDeadLetterEntries
            ? deadLetters.slice(deadLetters.length - maxDeadLetterEntries)
            : deadLetters;
        await writeJsonAtomic(deadLetterPath, bounded);

        const journal = loadJournalSync();
        delete journal[dispatchId];
        await writeJsonAtomic(journalPath, journal);
      });
    fileQueue = run.catch((err) => {
      log(
        "WARN",
        `Lỗi lưu nhật ký dead-letter: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    return run;
  }

  /**
   * @param {unknown} err
   * @returns {boolean}
   */
  function isTimeoutOrAbortError(err) {
    return Boolean(
      err &&
        typeof err === "object" &&
        "name" in err &&
        (err.name === "TimeoutError" || err.name === "AbortError"),
    );
  }

  /**
   * Authenticated POST call to Print Agent server APIs with explicit timeout
   * covering both headers and response body parsing, requiring valid JSON with
   * `ok: true` on 2xx responses.
   *
   * @param {string} endpoint
   * @param {Record<string, unknown>} [payload]
   * @returns {Promise<any>}
   */
  async function apiPost(endpoint, payload = {}) {
    const timeoutLabel = `Quá thời gian kết nối API (${Math.round(apiTimeoutMs / 1000)}s): ${endpoint}`;
    const signal = AbortSignal.timeout(apiTimeoutMs);

    /** @type {Response} */
    let res;
    try {
      res = await fetchImpl(`${appUrl}${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (err) {
      if (isTimeoutOrAbortError(err) || signal.aborted) {
        throw new Error(timeoutLabel);
      }
      throw err;
    }

    if (!res.ok) {
      let data = {};
      try {
        const parsed = await res.json();
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed;
        }
      } catch {
        // Non-JSON or timed-out error body -> preserve authoritative HTTP status & headers
      }
      const kind = classifyHttpStatus(res.status);
      const message =
        ("error" in data && typeof data.error === "string" && data.error) ||
        `HTTP ${res.status}`;
      if (kind === "auth") {
        throw new AuthError(message, res.status);
      }
      const retryAfterHeader = res.headers?.get?.("retry-after") ?? null;
      throw new HttpError(message, {
        status: res.status,
        permanent: kind === "permanent",
        retryAfterMs: parseRetryAfterMs(retryAfterHeader, now()),
      });
    }

    /** @type {any} */
    let data;
    try {
      data = await res.json();
    } catch (err) {
      if (isTimeoutOrAbortError(err) || signal.aborted) {
        throw new Error(timeoutLabel);
      }
      throw new Error(
        `Phản hồi JSON không hợp lệ từ máy chủ (${endpoint}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      data.ok !== true
    ) {
      throw new Error(
        `Phản hồi máy chủ không xác nhận thành công (ok !== true) tại ${endpoint}.`,
      );
    }

    return data;
  }

  /**
   * Downloads a PDF from a presigned storage URL with explicit timeout covering
   * both headers and response body streaming. Intentionally does NOT send agent
   * auth headers and NEVER throws AuthError on 403/401 so an expired storage URL
   * fails only that dispatch.
   *
   * @param {string} downloadUrl
   * @returns {Promise<Buffer>}
   */
  async function downloadPdfBuffer(downloadUrl) {
    const timeoutLabel = `Quá thời gian tải tệp PDF (${Math.round(downloadTimeoutMs / 1000)}s).`;
    const signal = AbortSignal.timeout(downloadTimeoutMs);

    try {
      const res = await fetchImpl(downloadUrl, {
        method: "GET",
        signal,
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error(
            `Liên kết tải tệp PDF đã hết hạn hoặc bị từ chối (HTTP ${res.status}).`,
          );
        }
        throw new Error(`Không tải được tệp PDF (HTTP ${res.status}).`);
      }

      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (isTimeoutOrAbortError(err) || signal.aborted) {
        throw new Error(timeoutLabel);
      }
      throw err;
    }
  }

  /**
   * Persists `launching` state before invoking SumatraPDF for crash recovery.
   *
   * @param {string} dispatchId
   * @param {string} printerName
   */
  async function recordLaunching(dispatchId, printerName) {
    const iso = new Date(now()).toISOString();
    await updateJournal((j) => {
      j[dispatchId] = {
        phase: "launching",
        printerName,
        startedAt: iso,
        updatedAt: iso,
      };
    });
  }

  /**
   * Delivers a single journaled report under per-dispatch single-flight protection.
   * Propagates AuthError immediately without mutating/deleting the journal entry.
   *
   * @param {string} dispatchId
   * @param {"completed" | "failed" | "unknown"} status
   * @param {string | null} errorMessage
   * @returns {Promise<"delivered" | "quarantined" | "retry_scheduled" | "skipped_in_flight">}
   */
  async function deliverSingleReport(dispatchId, status, errorMessage) {
    if (inFlightDispatches.has(dispatchId)) {
      return "skipped_in_flight";
    }
    inFlightDispatches.add(dispatchId);

    try {
      await apiPost(`/api/print-agent/dispatches/${dispatchId}/complete`, {
        status,
        errorMessage,
      });
      await updateJournal((j) => {
        delete j[dispatchId];
      });
      return "delivered";
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }

      const currentJournal = loadJournalSync();
      const prev = currentJournal[dispatchId] || {};
      const nextAttempts = Math.max(0, Number(prev.attempts || 0)) + 1;
      const errMsg = err instanceof Error ? err.message : String(err);

      if (err instanceof HttpError && err.permanent) {
        await quarantineDispatch(dispatchId, {
          dispatchId,
          status,
          errorMessage,
          statusCode: err.status,
          lastError: errMsg,
          quarantinedAt: new Date(now()).toISOString(),
          attempts: nextAttempts,
        });
        log(
          "WARN",
          `Đã cách ly lệnh ${dispatchId.slice(0, 8)} sang dead-letter vì lỗi vĩnh viễn HTTP ${err.status}: ${errMsg}`,
        );
        return "quarantined";
      }

      const retryAfterMs =
        err instanceof HttpError ? err.retryAfterMs : null;
      const delayMs = computeJournalRetryDelayMs(nextAttempts, retryAfterMs);
      const nextRetryAt = now() + delayMs;
      await updateJournal((j) => {
        const existing = j[dispatchId] || {};
        j[dispatchId] = {
          ...existing,
          phase: "reporting",
          status,
          errorMessage,
          attempts: nextAttempts,
          nextRetryAt,
          lastError: errMsg,
          updatedAt: new Date(now()).toISOString(),
        };
      });
      log(
        "WARN",
        `Chưa báo được kết quả (${status}) cho lệnh ${dispatchId.slice(0, 8)} (lần ${nextAttempts}, thử lại sau ${Math.round(delayMs / 1000)}s): ${errMsg}`,
      );
      return "retry_scheduled";
    } finally {
      inFlightDispatches.delete(dispatchId);
    }
  }

  /**
   * Records a dispatch outcome to the crash-recovery journal and immediately
   * attempts to deliver it.
   *
   * @param {string} dispatchId
   * @param {"completed" | "failed" | "unknown"} status
   * @param {string | null} [errorMessage]
   * @returns {Promise<boolean>}
   */
  async function reportDispatchOutcome(
    dispatchId,
    status,
    errorMessage = null,
  ) {
    const iso = new Date(now()).toISOString();
    await updateJournal((j) => {
      const existing = j[dispatchId] || {};
      j[dispatchId] = {
        ...existing,
        phase: "reporting",
        status,
        errorMessage,
        attempts: Math.max(0, Number(existing.attempts || 0)),
        nextRetryAt: 0,
        updatedAt: iso,
      };
    });

    const outcome = await deliverSingleReport(dispatchId, status, errorMessage);
    return outcome === "delivered";
  }

  /**
   * Flushes pending journal reports with overall single-flight locking,
   * backward compatibility with legacy journal records, and backoff checks.
   *
   * @param {boolean} [onStartup]
   * @returns {Promise<{ attempted: number; delivered: number; quarantined: number; deferred: number }>}
   */
  async function flushPendingJournalReports(onStartup = false) {
    if (activeFlushPromise) {
      return activeFlushPromise;
    }

    activeFlushPromise = (async () => {
      const stats = { attempted: 0, delivered: 0, quarantined: 0, deferred: 0 };
      const entries = Object.entries(loadJournalSync());
      if (entries.length === 0) return stats;

      const currentMs = now();

      for (const [dispatchId, record] of entries) {
        if (!record || typeof record !== "object") continue;

        const isLaunching = record.phase === "launching";
        if (isLaunching && !onStartup) {
          continue;
        }

        if (inFlightDispatches.has(dispatchId)) {
          continue;
        }

        /** @type {"completed" | "failed" | "unknown" | null} */
        let statusToReport = null;
        /** @type {string | null} */
        let message = record.errorMessage ?? null;

        if (isLaunching) {
          statusToReport = "unknown";
          message =
            "Print Agent bị tắt đột ngột trong lúc đang đẩy lệnh. Hãy kiểm tra khay giấy máy in trước khi in lại.";
          // Promote crashed launching entry to reporting so subsequent ticks see normalized state
          const iso = new Date(now()).toISOString();
          await updateJournal((j) => {
            if (j[dispatchId]?.phase === "launching") {
              j[dispatchId] = {
                ...j[dispatchId],
                phase: "reporting",
                status: statusToReport || "unknown",
                errorMessage: message,
                attempts: 0,
                nextRetryAt: 0,
                updatedAt: iso,
              };
            }
          });
        } else if (
          record.status === "completed" ||
          record.status === "failed" ||
          record.status === "unknown"
        ) {
          statusToReport = record.status;
          const nextRetryAt = Number(record.nextRetryAt || 0);
          if (Number.isFinite(nextRetryAt) && nextRetryAt > currentMs) {
            stats.deferred += 1;
            continue;
          }
        } else {
          // Malformed legacy entry without a valid status -> quarantine so it never blocks forever
          await quarantineDispatch(dispatchId, {
            dispatchId,
            status: null,
            errorMessage: record.errorMessage ?? null,
            statusCode: 400,
            lastError: "Bản ghi journal không hợp lệ (thiếu trạng thái).",
            quarantinedAt: new Date(now()).toISOString(),
            attempts: Math.max(0, Number(record.attempts || 0)),
          });
          stats.quarantined += 1;
          continue;
        }

        stats.attempted += 1;
        const outcome = await deliverSingleReport(
          dispatchId,
          statusToReport,
          message,
        );
        if (outcome === "delivered") stats.delivered += 1;
        else if (outcome === "quarantined") stats.quarantined += 1;
      }

      return stats;
    })().finally(() => {
      activeFlushPromise = null;
    });

    return activeFlushPromise;
  }

  return {
    apiPost,
    downloadPdfBuffer,
    loadJournalSync,
    loadDeadLetterSync,
    updateJournal,
    recordLaunching,
    reportDispatchOutcome,
    flushPendingJournalReports,
  };
}
