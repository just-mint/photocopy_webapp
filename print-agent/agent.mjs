import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AGENT_VERSION = "1.1.0";

const EXIT_CONFIG_ERROR = 2;
const MAX_CONCURRENT_PRINTERS = 3;
const ACTIVE_BURST_WINDOW_MS = 60_000;
const SUMATRA_TIMEOUT_MS = 120_000;

const LOCK_FILE = path.join(__dirname, ".agent.lock");
const JOURNAL_FILE = path.join(__dirname, ".dispatch-journal.json");

const VIRTUAL_PRINTER_PATTERNS = [
  /microsoft print to pdf/i,
  /microsoft xps document writer/i,
  /\bonenote\b/i,
  /^fax$/i,
  /adobe pdf/i,
  /foxit .*pdf/i,
  /anydesk printer/i,
];

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.join(__dirname, ".env"));

const APP_URL = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
const PRINT_AGENT_TOKEN = (process.env.PRINT_AGENT_TOKEN || "").trim();
const ACTIVE_POLL_MS = Math.max(
  1000,
  Number(process.env.ACTIVE_POLL_MS || 1500),
);
const IDLE_POLL_MS = Math.max(
  2000,
  Number(process.env.POLL_INTERVAL_MS || 4000),
);
const CLOSED_POLL_MS = Math.max(
  5000,
  Number(process.env.CLOSED_POLL_MS || 20000),
);
const HEARTBEAT_INTERVAL_MS = Math.max(
  10000,
  Number(process.env.HEARTBEAT_INTERVAL_MS || 30000),
);
const INCLUDE_VIRTUAL_PRINTERS =
  process.env.INCLUDE_VIRTUAL_PRINTERS === "1" ||
  process.argv.includes("--include-virtual");
const DRY_RUN =
  process.env.DRY_RUN === "1" || process.argv.includes("--dry-run");

function log(level, message) {
  const ts = new Date().toLocaleTimeString("vi-VN", { hour12: false });
  console.log(`[${ts}] [${level}] ${message}`);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function acquireSingleInstanceLock() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = fs.openSync(LOCK_FILE, "wx");
      try {
        fs.writeFileSync(fd, String(process.pid), "utf8");
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (err) {
      if (!err || typeof err !== "object" || err.code !== "EEXIST") {
        throw err;
      }

      // If another instance just created the file and hasn't flushed its PID yet, wait briefly before reading
      let existingPid = 0;
      for (let readTry = 0; readTry < 3; readTry++) {
        try {
          existingPid = Number(fs.readFileSync(LOCK_FILE, "utf8").trim());
        } catch {
          existingPid = 0;
        }
        if (existingPid > 0) break;
        try {
          const stat = fs.statSync(LOCK_FILE);
          if (Date.now() - stat.mtimeMs < 2000) {
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
        } catch {
          break;
        }
        break;
      }

      if (existingPid && existingPid !== process.pid && isPidAlive(existingPid)) {
        log(
          "ERROR",
          `Print Agent đang chạy ở một cửa sổ khác (PID ${existingPid}). Không khởi chạy trùng lặp.`,
        );
        process.exit(EXIT_CONFIG_ERROR);
      }

      // If lockfile is still empty and brand-new, treat it as an active concurrent launch
      if (!existingPid) {
        try {
          const stat = fs.statSync(LOCK_FILE);
          if (Date.now() - stat.mtimeMs < 2000) {
            log(
              "ERROR",
              "Một tiến trình Print Agent khác đang khởi động đồng thời. Không khởi chạy trùng lặp.",
            );
            process.exit(EXIT_CONFIG_ERROR);
          }
        } catch {
          // Lockfile vanished; retry exclusive open
        }
      }

      // Stale lockfile from a dead process: remove and retry atomic exclusive open
      try {
        fs.unlinkSync(LOCK_FILE);
      } catch {
        // Another starter may have won the race; next iteration observes it
      }
      if (attempt === 2) {
        log(
          "ERROR",
          "Không thể khóa phiên chạy duy nhất của Print Agent.",
        );
        process.exit(EXIT_CONFIG_ERROR);
      }
    }
  }
  const cleanup = () => {
    try {
      if (fs.existsSync(LOCK_FILE)) {
        const current = Number(fs.readFileSync(LOCK_FILE, "utf8").trim());
        if (current === process.pid) fs.unlinkSync(LOCK_FILE);
      }
    } catch {
      // Ignore cleanup errors
    }
  };
  process.on("exit", cleanup);
  process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });
}

// Serialized atomic journal that recovers cleanly if an individual filesystem write fails
let journalQueue = Promise.resolve();

function loadJournalSync() {
  if (!fs.existsSync(JOURNAL_FILE)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(JOURNAL_FILE, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function updateJournal(mutator) {
  const run = journalQueue
    .catch(() => {})
    .then(async () => {
      const data = loadJournalSync();
      mutator(data);
      const tmpFile = `${JOURNAL_FILE}.tmp.${process.pid}.${Date.now()}`;
      await fsp.writeFile(tmpFile, JSON.stringify(data, null, 2), "utf8");
      await fsp.rename(tmpFile, JOURNAL_FILE);
    });
  // Keep chain alive even if this write fails
  journalQueue = run.catch((err) => {
    log(
      "WARN",
      `Lỗi ghi nhật ký cục bộ: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  return run;
}

function resolveSumatraPath() {
  const candidates = [
    process.env.SUMATRA_PATH?.trim(),
    path.join(__dirname, "bin", "SumatraPDF.exe"),
    path.join(process.env.LOCALAPPDATA || "", "SumatraPDF", "SumatraPDF.exe"),
    "C:\\Program Files\\SumatraPDF\\SumatraPDF.exe",
    "C:\\Program Files (x86)\\SumatraPDF\\SumatraPDF.exe",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function discoverWindowsPrinters() {
  if (process.platform !== "win32") {
    return [];
  }

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$printers = Get-Printer | ForEach-Object {
  $cfg = Get-PrintConfiguration -PrinterName $_.Name
  $jobs = @(Get-PrintJob -PrinterName $_.Name)
  $statusText = [string]$_.PrinterStatus
  $offline = ($statusText -match 'Offline|Error|NotAvailable|PaperOut|DoorOpen|UserIntervention|Paused')
  [PSCustomObject]@{
    systemName = $_.Name
    statusText = $statusText
    isOnline = (-not $offline)
    isColor = [bool]($cfg.Color)
    supportsDuplex = ($cfg.DuplexingMode -ne $null -and $cfg.DuplexingMode -ne 'OneSided')
    spoolerQueueCount = $jobs.Count
  }
}
@($printers) | ConvertTo-Json -Compress
`;

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { timeout: 12_000, windowsHide: true },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];

    return list
      .filter((p) => p && typeof p.systemName === "string" && p.systemName.trim())
      .filter((p) => {
        if (INCLUDE_VIRTUAL_PRINTERS) return true;
        return !VIRTUAL_PRINTER_PATTERNS.some((re) => re.test(p.systemName));
      })
      .map((p) => {
        const entry = {
          systemName: p.systemName.trim(),
          statusText: String(p.statusText || ""),
          isOnline: p.isOnline !== false,
          isColor: Boolean(p.isColor),
          spoolerQueueCount: Math.max(0, Number(p.spoolerQueueCount || 0)),
        };
        // Only advertise duplex capability when driver explicitly reports TwoSided mode;
        // a current OneSided default does NOT mean the hardware lacks duplex.
        if (p.supportsDuplex === true) {
          entry.supportsDuplex = true;
        }
        return entry;
      });
  } catch (err) {
    log(
      "WARN",
      `Không thể đọc danh sách máy in Windows: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}

async function preflightCheckWindowsPrinter(printerName) {
  if (process.platform !== "win32") {
    return { ok: true };
  }
  const printers = await discoverWindowsPrinters();
  const match = printers.find((p) => p.systemName === printerName);
  if (!match) {
    // Also check including virtual printers in case owner explicitly configured one
    const psSingle = `
$ErrorActionPreference = 'SilentlyContinue'
$p = Get-Printer -Name $env:TARGET_PRINTER_NAME
if ($null -eq $p) { 'MISSING' } else { [string]$p.PrinterStatus }
`;
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psSingle],
      {
        timeout: 8_000,
        windowsHide: true,
        env: { ...process.env, TARGET_PRINTER_NAME: printerName },
      },
    );
    const st = stdout.trim();
    if (!st || st === "MISSING") {
      return {
        ok: false,
        error: `Không tìm thấy máy in "${printerName}" trong Windows. Hãy kiểm tra cáp/mạng hoặc tên máy in.`,
      };
    }
    if (/Offline|Error|NotAvailable|PaperOut|DoorOpen|UserIntervention/i.test(st)) {
      return {
        ok: false,
        error: `Máy in "${printerName}" đang ở trạng thái lỗi (${st}).`,
      };
    }
    return { ok: true };
  }

  if (!match.isOnline) {
    return {
      ok: false,
      error: `Máy in "${printerName}" đang ngoại tuyến hoặc gặp lỗi (${match.statusText || "Offline"}).`,
    };
  }
  return { ok: true };
}

class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuthError";
  }
}

async function apiPost(endpoint, payload = {}) {
  const res = await fetch(`${APP_URL}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${PRINT_AGENT_TOKEN}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    throw new AuthError(data.error || `HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function reportDispatchOutcome(dispatchId, status, errorMessage = null) {
  await updateJournal((j) => {
    j[dispatchId] = {
      status,
      errorMessage,
      updatedAt: new Date().toISOString(),
    };
  });

  try {
    await apiPost(`/api/print-agent/dispatches/${dispatchId}/complete`, {
      status,
      errorMessage,
    });
    await updateJournal((j) => {
      delete j[dispatchId];
    });
    return true;
  } catch (err) {
    log(
      "WARN",
      `Chưa báo được kết quả (${status}) cho lệnh ${dispatchId.slice(0, 8)}: ${err instanceof Error ? err.message : String(err)} — sẽ tự thử lại.`,
    );
    return false;
  }
}

async function flushPendingJournalReports(onStartup = false) {
  const entries = Object.entries(loadJournalSync());
  if (entries.length === 0) return;

  for (const [dispatchId, record] of entries) {
    // Any entry left in `launching` phase from a prior process crash has an uncertain print result
    const statusToReport =
      record.phase === "launching"
        ? onStartup
          ? "unknown"
          : null
        : record.status;

    if (!statusToReport) continue;

    const message =
      record.phase === "launching"
        ? "Print Agent bị tắt đột ngột trong lúc đang đẩy lệnh. Hãy kiểm tra khay giấy máy in trước khi in lại."
        : record.errorMessage ?? null;

    await reportDispatchOutcome(dispatchId, statusToReport, message);
  }
}

let shopIsOpen = true;
let lastActivityMs = 0;
const busyPrinters = new Set();

async function sendHeartbeat() {
  const printers = await discoverWindowsPrinters();
  const res = await apiPost("/api/print-agent/heartbeat", {
    host: os.hostname(),
    version: AGENT_VERSION,
    dryRun: DRY_RUN,
    printers: printers.map((p) => ({
      systemName: p.systemName,
      isOnline: p.isOnline,
      isColor: p.isColor,
      ...(p.supportsDuplex === true ? { supportsDuplex: true } : {}),
      spoolerQueueCount: p.spoolerQueueCount,
    })),
  });
  if (typeof res.isOpen === "boolean") {
    shopIsOpen = res.isOpen;
  }
  return { count: printers.length, printers, isOpen: shopIsOpen };
}

async function executeDispatch(dispatch) {
  const tempDir = path.join(os.tmpdir(), "photocopy-print-agent");
  await fsp.mkdir(tempDir, { recursive: true });
  const rawPdfPath = path.join(tempDir, `${dispatch.id}.pdf`);
  const imposedPdfPath = path.join(tempDir, `${dispatch.id}-2up.pdf`);

  let launchedSumatra = false;

  try {
    log(
      "PRINT",
      `[${dispatch.printerDisplayName}] Nhận lệnh ${dispatch.pickupCode || dispatch.id.slice(0, 8)} · "${dispatch.filename}" [${dispatch.sumatraSettings}]`,
    );

    // 1. Pre-flight check before downloading or invoking SumatraPDF
    const sumatraPath = resolveSumatraPath();
    if (!sumatraPath) {
      throw new Error(
        "Chưa tìm thấy SumatraPDF.exe. Hãy chạy setup.ps1 hoặc đặt SUMATRA_PATH trong .env.",
      );
    }

    const printerCheck = await preflightCheckWindowsPrinter(dispatch.printerName);
    if (!printerCheck.ok) {
      throw new Error(printerCheck.error);
    }

    // 2. Prepare PDF (either synthetic test calibration sheet or downloaded order PDF)
    let fileToPrint = rawPdfPath;
    if (dispatch.kind === "test") {
      const { generateCalibrationTestPdf } = await import("./test-sheet.mjs");
      const testBytes = await generateCalibrationTestPdf(dispatch);
      await fsp.writeFile(rawPdfPath, Buffer.from(testBytes));
    } else {
      if (!dispatch.downloadUrl) {
        throw new Error("Thiếu đường dẫn tải tệp PDF.");
      }
      const pdfRes = await fetch(dispatch.downloadUrl);
      if (!pdfRes.ok) {
        throw new Error(`Không tải được tệp PDF (HTTP ${pdfRes.status}).`);
      }
      const pdfBuffer = Buffer.from(await pdfRes.arrayBuffer());
      await fsp.writeFile(rawPdfPath, pdfBuffer);

      if (dispatch.pagesPerSide === 2) {
        // Fail closed on 2-up imposition error — NEVER fall back to printing the raw PDF
        const { imposeTwoUpPdf } = await import("./impose-2up.mjs");
        const imposedBytes = await imposeTwoUpPdf(pdfBuffer, {
          paperSize: dispatch.paperSize,
          pageRange: dispatch.pageRange,
        });
        await fsp.writeFile(imposedPdfPath, Buffer.from(imposedBytes));
        fileToPrint = imposedPdfPath;
        log("INFO", `[${dispatch.printerDisplayName}] Đã dàn 2 trang/mặt (2-up).`);
      }
    }

    // 3. Verify & renew dispatch lease right before launching SumatraPDF so stale recovery
    // or order cancellation during a slow download/2-up pass can never cause a duplicate print
    try {
      await apiPost(`/api/print-agent/dispatches/${dispatch.id}/lease`);
    } catch (leaseErr) {
      log(
        "WARN",
        `[${dispatch.printerDisplayName}] Bỏ qua lệnh ${dispatch.id.slice(0, 8)} vì lệnh không còn hiệu lực trên server: ${leaseErr instanceof Error ? leaseErr.message : String(leaseErr)}`,
      );
      return;
    }

    // 4. Persist local crash-recovery journal BEFORE invoking SumatraPDF
    await updateJournal((j) => {
      j[dispatch.id] = {
        phase: "launching",
        printerName: dispatch.printerName,
        startedAt: new Date().toISOString(),
      };
    });

    launchedSumatra = true;

    const args = [
      "-print-to",
      dispatch.printerName,
      "-silent",
      "-exit-on-print",
      "-print-settings",
      dispatch.sumatraSettings,
      fileToPrint,
    ];

    await execFileAsync(sumatraPath, args, {
      timeout: SUMATRA_TIMEOUT_MS,
      windowsHide: true,
    });

    // 5. SumatraPDF exited cleanly -> report `completed` (retried via journal on network error)
    await reportDispatchOutcome(dispatch.id, "completed", null);
    log("OK", `[${dispatch.printerDisplayName}] Đã đẩy lệnh thành công vào máy in.`);
  } catch (err) {
    const isTimeout = Boolean(err && typeof err === "object" && err.killed);
    const rawMsg = err instanceof Error ? err.message : String(err);

    if (launchedSumatra && isTimeout) {
      const msg =
        "Quá thời gian chờ SumatraPDF phản hồi (2 phút). Hãy kiểm tra khay giấy máy in trước khi in lại.";
      log("WARN", `[${dispatch.printerDisplayName}] ${msg}`);
      await reportDispatchOutcome(dispatch.id, "unknown", msg);
    } else if (launchedSumatra) {
      // Sumatra exited non-zero after launch: may or may not have queued partial output
      const msg = `SumatraPDF báo lỗi khi đẩy lệnh: ${rawMsg}`.slice(0, 480);
      log("ERROR", `[${dispatch.printerDisplayName}] ${msg}`);
      await reportDispatchOutcome(dispatch.id, "unknown", msg);
    } else {
      // Confirmed failure BEFORE launching SumatraPDF -> safe to report `failed`
      const msg = rawMsg.slice(0, 480);
      log("ERROR", `[${dispatch.printerDisplayName}] Lỗi trước khi in: ${msg}`);
      await reportDispatchOutcome(dispatch.id, "failed", msg);
    }
  } finally {
    busyPrinters.delete(dispatch.printerName);
    lastActivityMs = Date.now();
    await fsp.rm(rawPdfPath, { force: true }).catch(() => {});
    await fsp.rm(imposedPdfPath, { force: true }).catch(() => {});
  }
}

function computeNextPollDelayMs(consecutiveErrors) {
  if (consecutiveErrors > 0) {
    return Math.min(30_000, 2000 * Math.pow(2, consecutiveErrors - 1));
  }
  if (Date.now() - lastActivityMs <= ACTIVE_BURST_WINDOW_MS) {
    return ACTIVE_POLL_MS;
  }
  return shopIsOpen ? IDLE_POLL_MS : CLOSED_POLL_MS;
}

async function main() {
  if (!APP_URL || !PRINT_AGENT_TOKEN) {
    log(
      "ERROR",
      "Thiếu APP_URL hoặc PRINT_AGENT_TOKEN trong file print-agent/.env.",
    );
    log(
      "INFO",
      "Vào /counter/settings#printers -> bấm 'Tạo khóa kết nối Agent' và dán vào print-agent/.env.",
    );
    process.exit(EXIT_CONFIG_ERROR);
  }

  const sumatraPath = resolveSumatraPath();
  log("INFO", `Photocopy Print Agent v${AGENT_VERSION} đang khởi động...`);
  log("INFO", `Máy chủ: ${APP_URL} · Máy quầy: ${os.hostname()}`);

  if (DRY_RUN) {
    log(
      "DRY-RUN",
      "Chế độ kiểm tra kết nối (KHÔNG nhận lệnh in thật, KHÔNG ảnh hưởng trạng thái quầy).",
    );
    try {
      const { count, printers, isOpen } = await sendHeartbeat();
      log(
        "OK",
        `Xác thực thành công! Cửa hàng đang ${isOpen ? "MỞ" : "ĐÓNG"}. Tìm thấy ${count} máy in Windows:`,
      );
      for (const p of printers) {
        log(
          "INFO",
          `  - ${p.systemName} [${p.isOnline ? "Online" : "Offline"} · ${p.isColor ? "Màu" : "Đen trắng"} · Hàng đợi: ${p.spoolerQueueCount}]`,
        );
      }
      if (sumatraPath) {
        log("OK", `SumatraPDF sẵn sàng tại: ${sumatraPath}`);
      } else {
        log(
          "WARN",
          "Chưa tìm thấy SumatraPDF.exe — chạy setup.ps1 để tải tự động.",
        );
      }
      process.exit(0);
    } catch (err) {
      log(
        "ERROR",
        `Kiểm tra kết nối thất bại: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(err instanceof AuthError ? EXIT_CONFIG_ERROR : 1);
    }
  }

  await acquireSingleInstanceLock();

  if (sumatraPath) {
    log("INFO", `SumatraPDF: ${sumatraPath}`);
  } else {
    log(
      "WARN",
      "Chưa tìm thấy SumatraPDF.exe! Hãy chạy setup.ps1 để tải SumatraPDF portable.",
    );
  }

  // Recover any journaled reports from prior crashes before claiming new jobs
  await flushPendingJournalReports(true);

  try {
    const { count } = await sendHeartbeat();
    log("OK", `Đã kết nối máy chủ và đồng bộ ${count} máy in Windows.`);
  } catch (err) {
    if (err instanceof AuthError) {
      log(
        "ERROR",
        `Khóa PRINT_AGENT_TOKEN không hợp lệ (${err.message}). Hãy cập nhật lại print-agent/.env.`,
      );
      process.exit(EXIT_CONFIG_ERROR);
    }
    log(
      "WARN",
      `Heartbeat đầu tiên thất bại: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  setInterval(async () => {
    try {
      await flushPendingJournalReports(false);
      await sendHeartbeat();
    } catch (err) {
      if (err instanceof AuthError) {
        log(
          "ERROR",
          "Khóa Print Agent đã bị thay đổi hoặc thu hồi. Dừng Agent để tránh lỗi lặp.",
        );
        process.exit(EXIT_CONFIG_ERROR);
      }
      log(
        "WARN",
        `Lỗi heartbeat: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, HEARTBEAT_INTERVAL_MS);

  let consecutiveErrors = 0;

  const pollLoop = async () => {
    try {
      await flushPendingJournalReports(false);

      if (busyPrinters.size < MAX_CONCURRENT_PRINTERS) {
        const res = await apiPost("/api/print-agent/claim", {
          busyPrinters: Array.from(busyPrinters),
          dryRun: false,
        });
        consecutiveErrors = 0;

        if (res.dispatch) {
          lastActivityMs = Date.now();
          busyPrinters.add(res.dispatch.printerName);
          // Launch independent worker for this printer and immediately check if another printer has work
          void executeDispatch(res.dispatch).catch((workerErr) => {
            log(
              "ERROR",
              `Lỗi không mong đợi trong worker máy in: ${workerErr instanceof Error ? workerErr.message : String(workerErr)}`,
            );
          });
          if (busyPrinters.size < MAX_CONCURRENT_PRINTERS) {
            setImmediate(pollLoop);
            return;
          }
        }
      }
    } catch (err) {
      if (err instanceof AuthError) {
        log(
          "ERROR",
          "Khóa Print Agent không hợp lệ hoặc đã bị đổi. Dừng Agent.",
        );
        process.exit(EXIT_CONFIG_ERROR);
      }
      consecutiveErrors += 1;
      log(
        "WARN",
        `Lỗi kiểm tra lệnh in (lần ${consecutiveErrors}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    setTimeout(pollLoop, computeNextPollDelayMs(consecutiveErrors));
  };

  void pollLoop();
}

void main();
