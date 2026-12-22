"use client";

import { Printer, QrCode, Trash2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState, type FormEvent } from "react";
import { COVER_LABELS, FINISHING_LABELS } from "@/domain/labels";
import { formatVnd, type PricingRulesConfig } from "@/domain/pricing";
import type { CoverType, FinishingType, PaperSize } from "@/domain/types";
import { VIETNAM_BANKS, buildVietQrPayload } from "@/domain/vietqr";
import type { CleanupResult } from "@/server/cleanup";
import type { OwnerSettingsData } from "@/server/owner";
import { OwnerPrintersPanel } from "./OwnerPrintersPanel";

interface OwnerSettingsClientProps {
  initialSettings: OwnerSettingsData;
}

const PAPER_CATEGORIES: Array<{
  size: PaperSize;
  mode: "bw" | "color";
  label: string;
}> = [
  { size: "A4", mode: "bw", label: "A4 · Đen trắng" },
  { size: "A4", mode: "color", label: "A4 · In màu" },
  { size: "A3", mode: "bw", label: "A3 · Đen trắng" },
  { size: "A3", mode: "color", label: "A3 · In màu" },
  { size: "A5", mode: "bw", label: "A5 · Đen trắng" },
  { size: "A5", mode: "color", label: "A5 · In màu" },
];

export function OwnerSettingsClient({
  initialSettings,
}: OwnerSettingsClientProps) {
  const [shopName, setShopName] = useState(initialSettings.shopName);
  const [openingHoursText, setOpeningHoursText] = useState(
    initialSettings.openingHoursText,
  );
  const [retentionHours, setRetentionHours] = useState(String(initialSettings.retentionHours));
  const [depositThresholdVnd, setDepositThresholdVnd] = useState(
    initialSettings.depositThresholdVnd,
  );
  const [roundingUnitVnd, setRoundingUnitVnd] = useState<1 | 500 | 1000>(
    (initialSettings.roundingUnitVnd === 500 ||
    initialSettings.roundingUnitVnd === 1
      ? initialSettings.roundingUnitVnd
      : 1000) as 1 | 500 | 1000,
  );
  const [bankBin, setBankBin] = useState(initialSettings.bankBin);
  const [bankAccountNo, setBankAccountNo] = useState(
    initialSettings.bankAccountNo,
  );
  const [bankAccountName, setBankAccountName] = useState(
    initialSettings.bankAccountName,
  );
  const [rules, setRules] = useState<PricingRulesConfig>(
    initialSettings.pricingRules,
  );
  const [newCounterPin, setNewCounterPin] = useState("");
  const [newOwnerPin, setNewOwnerPin] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const [vietQrPreviewUrl, setVietQrPreviewUrl] = useState<string | null>(null);
  const [standUrl, setStandUrl] = useState("");
  const [standQrUrl, setStandQrUrl] = useState<string | null>(null);

  const [cleanupError, setCleanupError] = useState("");
  const [cleaning, setCleaning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<CleanupResult | null>(
    null,
  );

  useEffect(() => {
    const payload = buildVietQrPayload({
      bankBin,
      bankAccountNo,
      amountVnd: 50000,
      description: "IN A01",
    });
    if (!payload) {
      setVietQrPreviewUrl(null);
      return;
    }
    void QRCode.toDataURL(payload, { width: 180, margin: 1 })
      .then(setVietQrPreviewUrl)
      .catch(() => setVietQrPreviewUrl(null));
  }, [bankBin, bankAccountNo]);

  useEffect(() => {
    const directUrl = `${window.location.origin}/in-truc-tiep`;
    setStandUrl(directUrl);
    void QRCode.toDataURL(directUrl, { width: 240, margin: 1 })
      .then(setStandQrUrl)
      .catch(() => setStandQrUrl(null));
  }, []);

  function updateTier(
    size: PaperSize,
    mode: "bw" | "color",
    index: number,
    field: "minSheets" | "simplexRateVnd" | "duplexRateVnd",
    value: number,
  ) {
    setRules((prev) => {
      const nextTiers = prev.paperRates[size][mode].map((t, i) =>
        i === index ? { ...t, [field]: Math.max(0, value) } : t,
      );
      return {
        ...prev,
        paperRates: {
          ...prev.paperRates,
          [size]: {
            ...prev.paperRates[size],
            [mode]: nextTiers,
          },
        },
      };
    });
  }

  function addTier(size: PaperSize, mode: "bw" | "color") {
    setRules((prev) => {
      const existing = prev.paperRates[size][mode];
      const last = existing[existing.length - 1];
      const nextMin = last ? last.minSheets + 50 : 1;
      return {
        ...prev,
        paperRates: {
          ...prev.paperRates,
          [size]: {
            ...prev.paperRates[size],
            [mode]: [
              ...existing,
              {
                minSheets: nextMin,
                simplexRateVnd: last?.simplexRateVnd ?? 500,
                duplexRateVnd: last?.duplexRateVnd ?? 600,
              },
            ],
          },
        },
      };
    });
  }

  function removeTier(size: PaperSize, mode: "bw" | "color", index: number) {
    setRules((prev) => {
      const existing = prev.paperRates[size][mode];
      if (existing.length <= 1) return prev;
      return {
        ...prev,
        paperRates: {
          ...prev.paperRates,
          [size]: {
            ...prev.paperRates[size],
            [mode]: existing.filter((_, i) => i !== index),
          },
        },
      };
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      const res = await fetch("/api/owner/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopName: shopName.trim(),
          openingHoursText: openingHoursText.trim(),
          retentionHours: Number(retentionHours),
          depositThresholdVnd,
          roundingUnitVnd,
          bankBin: bankBin.trim(),
          bankAccountNo: bankAccountNo.trim(),
          bankAccountName: bankAccountName.trim(),
          pricingRules: rules,
          newCounterPin: newCounterPin.trim() || undefined,
          newOwnerPin: newOwnerPin.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        settings?: OwnerSettingsData;
      };
      if (!res.ok || !data.settings) {
        setSaveError(data.error ?? "Không thể lưu cài đặt.");
        setSaving(false);
        return;
      }

      setRules(data.settings.pricingRules);
      setNewCounterPin("");
      setNewOwnerPin("");
      setSaveSuccess("Đã lưu bảng giá và cấu hình cửa hàng.");
    } catch {
      setSaveError("Lỗi kết nối máy chủ.");
    } finally {
      setSaving(false);
    }
  }

  async function handleManualCleanup() {
    if (cleaning) return;
    setCleaning(true);
    setCleanupResult(null);
    setCleanupError("");
    try {
      const res = await fetch("/api/cron/cleanup", { method: "POST" });
      if (!res.ok) {
        setCleanupError("Không thể dọn tệp. Kiểm tra phiên đăng nhập và thử lại.");
        return;
      }
      const result = (await res.json()) as CleanupResult;
      setCleanupResult(result);
      if (result.failedPurgeGroups) {
        setCleanupError(`Còn ${result.failedPurgeGroups} nhóm tệp chưa xóa được. Hệ thống sẽ thử lại trong lần dọn tiếp theo.`);
      }
    } catch {
      setCleanupError("Chưa nhận được kết quả dọn tệp. Vui lòng kiểm tra kết nối và thử lại.");
    } finally {
      setCleaning(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleSave} className="space-y-6">
        {/* General & Threshold */}
        <section className="paper-card p-6">
          <h1 className="text-lg font-semibold text-[#291B16]">
            Cấu hình Cửa hàng &amp; Ngưỡng cọc
          </h1>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#685046]">
                Tên tiệm photocopy
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 text-sm text-[#291B16] outline-none focus:border-[#176347] focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#685046]">
                Giờ mở cửa hiển thị cho khách
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={openingHoursText}
                onChange={(e) => setOpeningHoursText(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 text-sm text-[#291B16] outline-none focus:border-[#176347] focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#685046]">
                Ngưỡng yêu cầu đặt cọc VietQR (VND)
              </label>
              <input
                type="number"
                min={0}
                step={5000}
                value={depositThresholdVnd}
                onChange={(e) =>
                  setDepositThresholdVnd(
                    Math.max(0, Number(e.target.value) || 0),
                  )
                }
                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 font-mono text-sm text-[#291B16] tabular-nums outline-none focus:border-[#176347] focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#685046]">
                  Làm tròn tiền mặt
                </label>
                <select
                  value={roundingUnitVnd}
                  onChange={(e) =>
                    setRoundingUnitVnd(Number(e.target.value) as 1 | 500 | 1000)
                  }
                  className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 text-sm text-[#291B16] outline-none focus:border-[#176347] focus:bg-white"
                >
                  <option value={1000}>1.000đ</option>
                  <option value={500}>500đ</option>
                  <option value={1}>Không làm tròn</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#685046]">
                  Đơn tối thiểu (VND)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={rules.minimumOrderVnd}
                  onChange={(e) =>
                    setRules((prev) => ({
                      ...prev,
                      minimumOrderVnd: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 font-mono text-sm text-[#291B16] tabular-nums outline-none focus:border-[#176347] focus:bg-white"
                />
              </div>
            </div>
          </div>
        </section>

        {/* VietQR Config */}
        <section className="paper-card p-6">
          <div className="flex items-center gap-2">
            <QrCode className="h-4.5 w-4.5 text-[#176347]" />
            <h2 className="text-base font-semibold text-[#291B16]">
              Tài khoản nhận chuyển khoản VietQR
            </h2>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="space-y-4 md:col-span-2">
              <div>
                <label className="block text-xs font-medium text-[#685046]">
                  Ngân hàng
                </label>
                <select
                  value={bankBin}
                  onChange={(e) => setBankBin(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 text-sm text-[#291B16] outline-none focus:border-[#176347] focus:bg-white"
                >
                  <option value="">-- Chưa cấu hình VietQR --</option>
                  {VIETNAM_BANKS.map((bank) => (
                    <option key={bank.bin} value={bank.bin}>
                      {bank.shortName} ({bank.bin}) — {bank.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#685046]">
                    Số tài khoản
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={bankAccountNo}
                    onChange={(e) => setBankAccountNo(e.target.value)}
                    placeholder="0123456789"
                    className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 font-mono text-sm text-[#291B16] tabular-nums outline-none focus:border-[#176347] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#685046]">
                    Tên chủ tài khoản
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    placeholder="NGUYEN VAN MINH"
                    className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 text-sm uppercase text-[#291B16] outline-none focus:border-[#176347] focus:bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center rounded-xl border border-[#F2E3C5] bg-[#FFFCF2] p-4 text-center">
              {vietQrPreviewUrl ? (
                <>
                  <img
                    src={vietQrPreviewUrl}
                    alt="Xem trước VietQR"
                    width={140}
                    height={140}
                    className="h-[140px] w-[140px] rounded-lg border border-[#F2E3C5] bg-white p-1"
                  />
                  <p className="mt-2 text-xs text-[#685046]">
                    Thử quét mẫu: {formatVnd(50000)} · IN A01
                  </p>
                </>
              ) : (
                <p className="text-xs text-[#685046]">
                  Chọn ngân hàng và nhập số tài khoản để xem trước mã VietQR.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Paper Pricing Tiers */}
        <section className="paper-card p-6">
          <h2 className="text-base font-semibold text-[#291B16]">
            Bảng giá giấy in &amp; Mức giảm giá số lượng
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {PAPER_CATEGORIES.map(({ size, mode, label }) => {
              const tiers = rules.paperRates[size][mode];
              return (
                <div
                  key={`${size}-${mode}`}
                  className="rounded-xl border border-[#F2E3C5] bg-[#FFFCF2] p-4"
                >
                  <div className="flex items-center justify-between border-b border-[#F2E3C5] pb-2">
                    <h3 className="text-sm font-semibold text-[#291B16]">
                      {label}
                    </h3>
                    <button
                      type="button"
                      onClick={() => addTier(size, mode)}
                      className="text-xs font-medium text-[#176347] hover:underline"
                    >
                      + Thêm mức
                    </button>
                  </div>
                  <div className="mt-3 space-y-2">
                    {tiers.map((tier, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-12 items-center gap-2 text-xs"
                      >
                        <div className="col-span-3">
                          <label className="block text-[11px] text-[#685046]">
                            Từ (tờ)
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={tier.minSheets}
                            onChange={(e) =>
                              updateTier(
                                size,
                                mode,
                                idx,
                                "minSheets",
                                Math.max(1, Number(e.target.value) || 1),
                              )
                            }
                            className="mt-0.5 w-full rounded-md border border-[#F2E3C5] bg-white px-2 py-1 font-mono tabular-nums"
                          />
                        </div>
                        <div className="col-span-4">
                          <label className="block text-[11px] text-[#685046]">
                            1 mặt (đ)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={50}
                            value={tier.simplexRateVnd}
                            onChange={(e) =>
                              updateTier(
                                size,
                                mode,
                                idx,
                                "simplexRateVnd",
                                Number(e.target.value) || 0,
                              )
                            }
                            className="mt-0.5 w-full rounded-md border border-[#F2E3C5] bg-white px-2 py-1 font-mono tabular-nums"
                          />
                        </div>
                        <div className="col-span-4">
                          <label className="block text-[11px] text-[#685046]">
                            2 mặt (đ)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={50}
                            value={tier.duplexRateVnd}
                            onChange={(e) =>
                              updateTier(
                                size,
                                mode,
                                idx,
                                "duplexRateVnd",
                                Number(e.target.value) || 0,
                              )
                            }
                            className="mt-0.5 w-full rounded-md border border-[#F2E3C5] bg-white px-2 py-1 font-mono tabular-nums"
                          />
                        </div>
                        <div className="col-span-1 pt-4 text-right">
                          {tiers.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => removeTier(size, mode, idx)}
                              className="text-[#AE1423]"
                              title="Xóa mức"
                            >
                              ×
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Cover & Finishing Fees */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="paper-card p-6">
            <h2 className="text-base font-semibold text-[#291B16]">
              Phí Bìa (đ / cuốn)
            </h2>
            <div className="mt-4 space-y-3">
              {(Object.keys(rules.coverFeesVnd) as CoverType[]).map((key) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-4"
                >
                  <label className="text-sm text-[#291B16]">
                    {COVER_LABELS[key] ?? key}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={rules.coverFeesVnd[key]}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        coverFeesVnd: {
                          ...prev.coverFeesVnd,
                          [key]: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                    className="w-32 rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-2.5 py-1.5 text-right font-mono text-sm tabular-nums"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="paper-card p-6">
            <h2 className="text-base font-semibold text-[#291B16]">
              Phí Gia công (đ / cuốn)
            </h2>
            <div className="mt-4 space-y-3">
              {(Object.keys(rules.finishingFeesVnd) as FinishingType[]).map(
                (key) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-4"
                  >
                    <label className="text-sm text-[#291B16]">
                      {FINISHING_LABELS[key] ?? key}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={rules.finishingFeesVnd[key]}
                      onChange={(e) =>
                        setRules((prev) => ({
                          ...prev,
                          finishingFeesVnd: {
                            ...prev.finishingFeesVnd,
                            [key]: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="w-32 rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-2.5 py-1.5 text-right font-mono text-sm tabular-nums"
                    />
                  </div>
                ),
              )}
            </div>
          </div>
        </section>

        {/* PIN rotation */}
        <section className="paper-card p-6">
          <h2 className="text-base font-semibold text-[#291B16]">
            Đổi mã PIN bảo vệ (để trống nếu giữ nguyên)
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#685046]">
                Mã PIN Quầy mới (4–12 chữ số)
              </label>
              <input
                type="password"
                inputMode="numeric"
                value={newCounterPin}
                onChange={(e) => setNewCounterPin(e.target.value)}
                placeholder="Để trống để giữ nguyên"
                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#685046]">
                Mã PIN Chủ quán mới (4–12 chữ số)
              </label>
              <input
                type="password"
                inputMode="numeric"
                value={newOwnerPin}
                onChange={(e) => setNewOwnerPin(e.target.value)}
                placeholder="Để trống để giữ nguyên"
                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
        </section>

        <section className="paper-card p-6">
          <h2 className="text-base font-semibold text-[#291B16]">
            Lưu tệp sau khi giao hoặc hủy
          </h2>
          <p className="mt-1 text-sm text-[#685046]">
            Rút ngắn thời gian sẽ áp dụng cả cho đơn cũ trong lần dọn tiếp theo.
          </p>
          <div className="mt-4 max-w-sm">
            <label
              htmlFor="retention-hours-input"
              className="block text-xs font-medium text-[#685046]"
            >
              Thời gian lưu tệp sau khi đóng đơn (1–168 giờ)
            </label>
            <input
              id="retention-hours-input"
              className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2 font-mono text-sm"
              type="number"
              min={1}
              max={168}
              step={1}
              required
              value={retentionHours}
              onChange={(e) => setRetentionHours(e.target.value)}
            />
          </div>
        </section>

        {saveError ? (
          <div
            role="alert"
            className="rounded-xl border border-[#B9231B] bg-[#FFD9CB] px-4 py-3 text-sm text-[#AE1423]"
          >
            {saveError}
          </div>
        ) : null}

        {saveSuccess ? (
          <div
            role="status"
            className="rounded-xl border border-[#BFE6C5] bg-[#D6EED9] px-4 py-3 text-sm text-[#176347]"
          >
            {saveSuccess}
          </div>
        ) : null}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="select-none rounded-xl bg-[#176347] px-6 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
          >
            {saving ? "Đang lưu..." : "Lưu tất cả thay đổi"}
          </button>
        </div>
      </form>

      {/* Direct Printing & Windows Print Agent */}
      <OwnerPrintersPanel />

      {/* Printable Counter QR Stand + Manual Cleanup */}
      <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="paper-card p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#291B16]">
              Bảng mã QR đặt tại quầy
            </h2>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-3.5 py-1.5 text-xs font-semibold text-[#291B16] hover:bg-[#F2E3C5]"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>In bảng QR quầy</span>
            </button>
          </div>

          <div
            id="qr-stand-printable"
            className="mt-4 flex flex-col items-center rounded-xl border border-[#F2E3C5] bg-white p-6 text-center"
          >
            <p className="text-lg font-bold tracking-tight text-[#291B16]">
              {shopName}
            </p>
            <p className="mt-1 text-xs text-[#685046]">
              Quét mã QR bằng Zalo hoặc Camera để gửi file in
            </p>
            {standQrUrl ? (
              <img
                src={standQrUrl}
                alt="QR gửi file in tại quầy"
                width={180}
                height={180}
                className="my-4 h-[180px] w-[180px]"
              />
            ) : null}
            <p className="font-mono text-xs text-[#685046]">{standUrl}</p>
            <p className="mt-2 text-xs font-medium text-[#291B16]">
              Không cần kết bạn Zalo · Nhận mã lấy đơn ngay trên điện thoại
            </p>
          </div>
        </div>

        <div className="paper-card p-6">
          <h2 className="text-base font-semibold text-[#291B16]">
            Dọn tệp định kỳ
          </h2>
          <p className="mt-1.5 text-sm text-[#685046]">
            Đơn chờ cọc quá 48 giờ sẽ tự hủy. Lần dọn tiếp theo sẽ xóa tệp của
            mọi đơn đã giao hoặc đã hủy đủ thời gian lưu, kể cả đơn cũ.
            Dọn thủ công dùng cấu hình đã lưu.
          </p>


          <button
            type="button"
            disabled={cleaning}
            onClick={handleManualCleanup}
            className="mt-4 inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-4 py-2 text-xs font-semibold text-[#291B16] hover:bg-[#F2E3C5] disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{cleaning ? "Đang dọn dẹp..." : "Chạy dọn tệp ngay"}</span>
          </button>

          {cleanupError && (
            <p role="alert" className="mt-3 text-sm text-[#861B16]">
              {cleanupError}
            </p>
          )}
          {cleanupResult ? (
            <dl className="mt-4 space-y-1.5 border-t border-[#F2E3C5] pt-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-[#685046]">Đơn cọc quá 48h đã hủy:</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {cleanupResult.expiredDepositOrders}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#685046]">Đơn hết hạn lưu đã xóa tệp:</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {cleanupResult.purgedOrders}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#685046]">Số tệp đơn in đã xóa:</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {cleanupResult.deletedFilesCount}
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
      </section>
    </div>
  );
}
