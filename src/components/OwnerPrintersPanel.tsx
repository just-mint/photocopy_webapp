"use client";

import {
  Check,
  Copy,
  Eye,
  FileCheck2,
  KeyRound,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentOnlineStatus, PrinterOption } from "@/domain/print-dispatch";
import type { DuplexEdge, PrinterCapability } from "@/domain/types";

interface EditablePrinter {
  id?: string;
  systemName: string;
  displayName: string;
  capability: PrinterCapability;
  supportsA3: boolean;
  supportsDuplex: boolean;
  portraitDuplexEdge: DuplexEdge;
  landscapeDuplexEdge: DuplexEdge;
  isDefaultBw: boolean;
  isDefaultColor: boolean;
  isEnabled: boolean;
  isHidden: boolean;
  isOnline: boolean;
  lastSeenAt: string | null;
}

export function OwnerPrintersPanel() {
  const [agent, setAgent] = useState<AgentOnlineStatus | null>(null);
  const [printers, setPrinters] = useState<EditablePrinter[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingPrinterId, setTestingPrinterId] = useState<string | null>(null);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const mapPrinters = (rows: PrinterOption[]): EditablePrinter[] =>
    rows.map((p) => ({
      id: p.id,
      systemName: p.systemName,
      displayName: p.displayName,
      capability: p.capability,
      supportsA3: p.supportsA3,
      supportsDuplex: p.supportsDuplex,
      portraitDuplexEdge: p.portraitDuplexEdge,
      landscapeDuplexEdge: p.landscapeDuplexEdge,
      isDefaultBw: p.isDefaultBw,
      isDefaultColor: p.isDefaultColor,
      isEnabled: p.isEnabled,
      isHidden: p.isHidden,
      isOnline: p.isOnline,
      lastSeenAt: p.lastSeenAt,
    }));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/owner/printers", { cache: "no-store" });
      if (!res.ok) {
        setError("Không thể tải cấu hình máy in.");
        return;
      }
      const data = (await res.json()) as {
        agent: AgentOnlineStatus;
        printers: PrinterOption[];
      };
      setAgent(data.agent);
      setPrinters(mapPrinters(data.printers));
    } catch {
      setError("Lỗi kết nối khi tải danh sách máy in.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const visiblePrinters = useMemo(
    () =>
      printers
        .map((p, originalIndex) => ({ printer: p, originalIndex }))
        .filter(({ printer }) => !printer.isHidden),
    [printers],
  );
  const hiddenCount = useMemo(
    () => printers.filter((p) => p.isHidden).length,
    [printers],
  );

  async function handleGenerateToken() {
    setGeneratingToken(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/owner/print-agent/token", {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error ?? "Không thể tạo khóa Print Agent.");
        return;
      }
      setFreshToken(data.token);
      setAgent((prev) => (prev ? { ...prev, configured: true } : prev));
      setSuccess(
        "Đã tạo khóa kết nối mới (khóa cũ đã bị vô hiệu hóa ngay). Hãy dán vào file print-agent/.env trên máy quầy.",
      );
    } catch {
      setError("Lỗi kết nối khi tạo khóa Print Agent.");
    } finally {
      setGeneratingToken(false);
    }
  }

  function addManualPrinter() {
    setPrinters((prev) => [
      ...prev,
      {
        systemName: "",
        displayName: `Máy in ${prev.filter((p) => !p.isHidden).length + 1}`,
        capability: "bw",
        supportsA3: false,
        supportsDuplex: true,
        portraitDuplexEdge: "long",
        landscapeDuplexEdge: "short",
        isDefaultBw: false,
        isDefaultColor: false,
        isEnabled: true,
        isHidden: false,
        isOnline: false,
        lastSeenAt: null,
      },
    ]);
  }

  function updatePrinter(index: number, patch: Partial<EditablePrinter>) {
    setPrinters((prev) =>
      prev.map((item, i) => {
        if (i === index) {
          const next = { ...item, ...patch };
          if (patch.capability === "bw") next.isDefaultColor = false;
          if (patch.capability === "color") next.isDefaultBw = false;
          return next;
        }
        if (patch.isDefaultBw) {
          return { ...item, isDefaultBw: false };
        }
        if (patch.isDefaultColor) {
          return { ...item, isDefaultColor: false };
        }
        return item;
      }),
    );
  }

  async function removeOrHidePrinter(index: number) {
    const target = printers[index];
    if (!target) return;
    setError(null);
    setSuccess(null);
    if (target.id) {
      try {
        const res = await fetch(
          `/api/owner/printers?id=${encodeURIComponent(target.id)}`,
          { method: "DELETE" },
        );
        const data = (await res.json().catch(() => ({}))) as {
          hidden?: boolean;
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? "Không thể ẩn/xóa máy in.");
          return;
        }
        if (data.hidden) {
          setPrinters((prev) =>
            prev.map((item, i) =>
              i === index
                ? {
                    ...item,
                    isHidden: true,
                    isEnabled: false,
                    isDefaultBw: false,
                    isDefaultColor: false,
                  }
                : item,
            ),
          );
          setSuccess(
            `Đã ẩn "${target.displayName}" (Agent sẽ không tự hiện lại).`,
          );
          return;
        }
      } catch {
        setError("Lỗi kết nối khi xóa máy in.");
        return;
      }
    }
    setPrinters((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleRestoreHidden() {
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/owner/printers", { method: "PATCH" });
      const data = (await res.json().catch(() => ({}))) as {
        printers?: PrinterOption[];
        restoredCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Không thể khôi phục máy in đã ẩn.");
        return;
      }
      if (data.printers) {
        setPrinters(mapPrinters(data.printers));
      }
      setSuccess(`Đã hiện lại ${data.restoredCount ?? 0} máy in đã ẩn.`);
    } catch {
      setError("Lỗi kết nối khi khôi phục máy in.");
    }
  }

  async function handleTestPrint(printer: EditablePrinter) {
    if (!printer.id) return;
    setTestingPrinterId(printer.id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/owner/printers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          printerId: printer.id,
          sides: printer.supportsDuplex ? "duplex" : "simplex",
          paperOrientation: "portrait",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Không thể gửi lệnh in thử.");
        return;
      }
      setSuccess(
        `Đã gửi tờ in thử ${printer.supportsDuplex ? "2 mặt" : "1 mặt"} tới "${printer.displayName}". Kiểm tra mũi tên mặt trước/sau trên giấy để chỉnh cạnh lật nếu bị ngược.`,
      );
    } catch {
      setError("Lỗi kết nối khi gửi lệnh in thử.");
    } finally {
      setTestingPrinterId(null);
    }
  }

  async function handleSavePrinters() {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/owner/printers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          printers: printers.map((p, idx) => ({
            id: p.id,
            systemName: p.systemName.trim(),
            displayName: p.displayName.trim(),
            capability: p.capability,
            supportsA3: p.supportsA3,
            supportsDuplex: p.supportsDuplex,
            portraitDuplexEdge: p.portraitDuplexEdge,
            landscapeDuplexEdge: p.landscapeDuplexEdge,
            isDefaultBw: p.isDefaultBw,
            isDefaultColor: p.isDefaultColor,
            isEnabled: p.isEnabled,
            isHidden: p.isHidden,
            sortOrder: idx,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        printers?: PrinterOption[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Không thể lưu danh sách máy in.");
        return;
      }
      if (data.printers) {
        setPrinters(mapPrinters(data.printers));
      }
      setSuccess("Đã lưu cấu hình máy in thành công.");
    } catch {
      setError("Lỗi kết nối khi lưu máy in.");
    } finally {
      setSaving(false);
    }
  }

  const envSnippet = freshToken
    ? `APP_URL=${origin || "https://your-shop.vercel.app"}\nPRINT_AGENT_TOKEN=${freshToken}`
    : "";

  async function copyEnvSnippet() {
    if (!envSnippet) return;
    try {
      await navigator.clipboard.writeText(envSnippet);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <section id="printers" className="paper-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-[#176347]" />
            <h2 className="text-base font-semibold text-[#291B16]">
              In trực tiếp ra máy in (Print Agent Windows)
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#685046]">
            Cài tool <code className="font-mono">print-agent</code> trên máy
            tính Windows ở quầy để tự nhận danh sách máy in và in song song trên
            nhiều máy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {agent ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                agent.online
                  ? "border-[#BFE6C5] bg-[#D6EED9] text-[#176347]"
                  : "border-[#FFC83D] bg-[#FFEDAB] text-[#984500]"
              }`}
            >
              {agent.online ? (
                <>
                  <Wifi className="h-3.5 w-3.5" />
                  <span>
                    Agent trực tuyến{agent.host ? ` · ${agent.host}` : ""}
                  </span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>
                    {agent.configured
                      ? "Agent đang ngoại tuyến"
                      : "Chưa kết nối Agent"}
                  </span>
                </>
              )}
            </span>
          ) : null}

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#291B16] hover:bg-[#FFF3D9] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            <span>Làm mới</span>
          </button>

          <button
            type="button"
            disabled={generatingToken}
            onClick={() => void handleGenerateToken()}
            className="inline-flex select-none items-center gap-1.5 rounded-lg bg-[#291B16] px-3 py-1.5 text-xs font-semibold text-[#FFC83D] hover:bg-[#3f2b23] disabled:opacity-50"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>
              {generatingToken
                ? "Đang tạo..."
                : agent?.configured
                  ? "Đổi khóa Agent"
                  : "Tạo khóa kết nối Agent"}
            </span>
          </button>
        </div>
      </div>

      {/* Freshly generated token box */}
      {freshToken ? (
        <div className="mt-4 rounded-xl border-2 border-[#176347] bg-[#D6EED9]/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#176347]">
              Khóa kết nối mới (chỉ hiện 1 lần — hãy dán vào file{" "}
              <code className="font-mono">print-agent/.env</code> trên máy
              quầy):
            </p>
            <button
              type="button"
              onClick={() => void copyEnvSnippet()}
              className="inline-flex items-center gap-1 rounded-lg bg-[#176347] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#104632]"
            >
              {copiedEnv ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Đã sao chép</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Sao chép cấu hình .env</span>
                </>
              )}
            </button>
          </div>
          <pre className="mt-2 overflow-x-auto rounded-lg border border-[#BFE6C5] bg-white p-2.5 font-mono text-xs text-[#291B16]">
            {envSnippet}
          </pre>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-[#F5C2C0] bg-[#FCE8E6] px-3 py-2 text-xs font-medium text-[#861B16]"
        >
          {error}
        </p>
      ) : null}
      {success ? (
        <p
          role="status"
          className="mt-4 rounded-lg border border-[#BFE6C5] bg-[#D6EED9] px-3 py-2 text-xs font-medium text-[#176347]"
        >
          {success}
        </p>
      ) : null}

      {/* Printer list */}
      <div className="mt-5 space-y-3">
        {visiblePrinters.length === 0 && !loading ? (
          <div className="rounded-xl border border-dashed border-[#D9C7AA] bg-[#FFFCF2] p-4 text-xs text-[#685046]">
            Chưa có máy in nào hiển thị. Khi bạn chạy{" "}
            <code className="font-mono">print-agent</code> trên máy Windows ở
            quầy, các máy in đang kết nối sẽ tự động hiện ra tại đây (hoặc bấm
            &ldquo;Thêm máy in thủ công&rdquo; bên dưới).
          </div>
        ) : (
          visiblePrinters.map(({ printer, originalIndex }) => (
            <div
              key={printer.id ?? `new-${originalIndex}`}
              className="rounded-xl border border-[#F2E3C5] bg-[#FFFCF2] p-3.5"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-[#685046]">
                    Tên hiển thị ở quầy
                  </label>
                  <input
                    type="text"
                    value={printer.displayName}
                    placeholder="VD: Đen trắng 1 (Ricoh)"
                    onChange={(e) =>
                      updatePrinter(originalIndex, {
                        displayName: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#291B16] outline-none focus:border-[#176347]"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-[#685046]">
                    Tên máy in trong Windows
                  </label>
                  <input
                    type="text"
                    value={printer.systemName}
                    placeholder="VD: RICOH MP 5055"
                    onChange={(e) =>
                      updatePrinter(originalIndex, {
                        systemName: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 font-mono text-xs text-[#291B16] outline-none focus:border-[#176347]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#685046]">
                    Loại máy
                  </label>
                  <select
                    value={printer.capability}
                    onChange={(e) =>
                      updatePrinter(originalIndex, {
                        capability: e.target.value as PrinterCapability,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2 py-1.5 text-xs font-semibold text-[#291B16] outline-none focus:border-[#176347]"
                  >
                    <option value="bw">Đen trắng</option>
                    <option value="color">In màu</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2 sm:col-span-2 sm:justify-end">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      printer.isOnline
                        ? "bg-[#D6EED9] text-[#176347]"
                        : "bg-[#F2E3C5] text-[#685046]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        printer.isOnline ? "bg-[#176347]" : "bg-[#685046]"
                      }`}
                    />
                    {printer.isOnline ? "Online" : "Offline"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void removeOrHidePrinter(originalIndex)}
                    title={
                      printer.lastSeenAt
                        ? "Ẩn máy in này (không tự hiện lại)"
                        : "Xóa máy in"
                    }
                    aria-label={
                      printer.lastSeenAt ? "Ẩn máy in" : "Xóa máy in"
                    }
                    className="rounded-lg p-1.5 text-[#861B16] hover:bg-[#FCE8E6]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-[#F2E3C5] pt-2.5 text-xs text-[#291B16]">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={printer.isEnabled}
                      onChange={(e) =>
                        updatePrinter(originalIndex, {
                          isEnabled: e.target.checked,
                        })
                      }
                      className="accent-[#176347]"
                    />
                    <span>Hiện ở quầy</span>
                  </label>

                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={printer.supportsA3}
                      onChange={(e) =>
                        updatePrinter(originalIndex, {
                          supportsA3: e.target.checked,
                        })
                      }
                      className="accent-[#176347]"
                    />
                    <span>Hỗ trợ A3</span>
                  </label>

                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={printer.supportsDuplex}
                      onChange={(e) =>
                        updatePrinter(originalIndex, {
                          supportsDuplex: e.target.checked,
                        })
                      }
                      className="accent-[#176347]"
                    />
                    <span>Đảo 2 mặt</span>
                  </label>

                  {printer.capability === "bw" ? (
                    <label className="flex cursor-pointer items-center gap-1.5 font-medium text-[#176347]">
                      <input
                        type="checkbox"
                        checked={printer.isDefaultBw}
                        onChange={(e) =>
                          updatePrinter(originalIndex, {
                            isDefaultBw: e.target.checked,
                          })
                        }
                        className="accent-[#176347]"
                      />
                      <span>Mặc định Đen trắng</span>
                    </label>
                  ) : (
                    <label className="flex cursor-pointer items-center gap-1.5 font-medium text-[#984500]">
                      <input
                        type="checkbox"
                        checked={printer.isDefaultColor}
                        onChange={(e) =>
                          updatePrinter(originalIndex, {
                            isDefaultColor: e.target.checked,
                          })
                        }
                        className="accent-[#176347]"
                      />
                      <span>Mặc định In màu</span>
                    </label>
                  )}
                </div>

                {printer.id && printer.isEnabled ? (
                  <button
                    type="button"
                    disabled={testingPrinterId === printer.id}
                    onClick={() => void handleTestPrint(printer)}
                    className="inline-flex select-none items-center gap-1 rounded-lg border border-[#176347] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#176347] hover:bg-[#D6EED9] disabled:opacity-50"
                  >
                    <FileCheck2 className="h-3.5 w-3.5" />
                    <span>
                      {testingPrinterId === printer.id
                        ? "Đang gửi..."
                        : printer.supportsDuplex
                          ? "In thử 2 mặt"
                          : "In thử 1 trang"}
                    </span>
                  </button>
                ) : null}
              </div>

              {printer.supportsDuplex ? (
                <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-[#685046]">
                  <label className="flex items-center gap-1.5">
                    <span>Cạnh lật khổ dọc:</span>
                    <select
                      value={printer.portraitDuplexEdge}
                      onChange={(e) =>
                        updatePrinter(originalIndex, {
                          portraitDuplexEdge: e.target.value as DuplexEdge,
                        })
                      }
                      className="rounded border border-[#F2E3C5] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#291B16]"
                    >
                      <option value="long">Cạnh dài (duplexlong)</option>
                      <option value="short">Cạnh ngắn (duplexshort)</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span>Cạnh lật ngang / 2 trang:</span>
                    <select
                      value={printer.landscapeDuplexEdge}
                      onChange={(e) =>
                        updatePrinter(originalIndex, {
                          landscapeDuplexEdge: e.target.value as DuplexEdge,
                        })
                      }
                      className="rounded border border-[#F2E3C5] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#291B16]"
                    >
                      <option value="short">Cạnh ngắn (duplexshort)</option>
                      <option value="long">Cạnh dài (duplexlong)</option>
                    </select>
                  </label>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addManualPrinter}
            className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3.5 py-2 text-xs font-semibold text-[#291B16] hover:bg-[#FFF3D9]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Thêm máy in thủ công</span>
          </button>

          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={() => void handleRestoreHidden()}
              className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 text-xs font-medium text-[#685046] hover:bg-[#FFF3D9] hover:text-[#291B16]"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Hiện lại {hiddenCount} máy in đã ẩn</span>
            </button>
          ) : null}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSavePrinters()}
          className="select-none rounded-lg bg-[#176347] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
        >
          {saving ? "Đang lưu..." : "Lưu cấu hình máy in"}
        </button>
      </div>
    </section>
  );
}
