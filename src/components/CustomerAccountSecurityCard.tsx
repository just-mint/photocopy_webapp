"use client";

import { ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";

interface CustomerAccountSecurityCardProps {
  initialEmail: string | null;
}

export function CustomerAccountSecurityCard({
  initialEmail,
}: CustomerAccountSecurityCardProps) {
  const [open, setOpen] = useState(initialEmail === null);
  const [savedEmail, setSavedEmail] = useState<string | null>(initialEmail);
  const [emailInput, setEmailInput] = useState(initialEmail ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setSuccess(null);

    const payload: Record<string, string> = {
      currentPassword,
    };
    const trimmedEmail = emailInput.trim().toLowerCase();
    if (trimmedEmail && trimmedEmail !== (savedEmail ?? "")) {
      payload.email = trimmedEmail;
    }
    if (newPassword) {
      payload.newPassword = newPassword;
    }

    if (!payload.email && !payload.newPassword) {
      setError("Vui lòng nhập Email mới hoặc Mật khẩu mới để cập nhật.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/auth/customer/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        account?: { email: string | null };
      };
      if (!res.ok) {
        setError(data.error ?? "Không thể cập nhật thông tin bảo mật.");
        setBusy(false);
        return;
      }

      if (data.account) {
        setSavedEmail(data.account.email);
        setEmailInput(data.account.email ?? "");
      }
      setCurrentPassword("");
      setNewPassword("");
      setSuccess("Đã cập nhật bảo mật tài khoản thành công.");
      setBusy(false);
    } catch {
      setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
      setBusy(false);
    }
  }

  return (
    <div className="pixel-card p-5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center border-2 border-[#291B16] bg-[#FFF3D9] text-[#176347]">
            <ShieldCheck className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-[#291B16]">
              Bảo mật &amp; Email khôi phục
            </h2>
            <p className="font-mono text-[11px] text-[#685046]">
              {savedEmail ? savedEmail : "Chưa có Email khôi phục — thêm ngay"}
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-[#685046]" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#685046]" />
        )}
      </button>

      {open ? (
        <form
          onSubmit={handleSave}
          className="mt-4 space-y-3 border-t-2 border-dashed border-[#291B16]/25 pt-3 text-xs"
        >
          <div>
            <label
              htmlFor="sec-email"
              className="block font-semibold text-[#291B16]"
            >
              Email nhận mã OTP khi quên mật khẩu
            </label>
            <input
              id="sec-email"
              type="email"
              maxLength={160}
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="email@gmail.com"
              className="pixel-inset mt-1 w-full px-2.5 py-1.5 text-xs text-[#291B16] outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="sec-new-password"
              className="block font-semibold text-[#291B16]"
            >
              Mật khẩu mới (bỏ trống nếu chỉ đổi Email)
            </label>
            <input
              id="sec-new-password"
              type="password"
              minLength={6}
              maxLength={100}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Tối thiểu 6 ký tự"
              className="pixel-inset mt-1 w-full px-2.5 py-1.5 font-mono text-xs text-[#291B16] outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="sec-current-password"
              className="block font-semibold text-[#291B16]"
            >
              Mật khẩu hiện tại (bắt buộc để lưu)
            </label>
            <input
              id="sec-current-password"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="••••••"
              className="pixel-inset mt-1 w-full px-2.5 py-1.5 font-mono text-xs text-[#291B16] outline-none"
            />
          </div>

          {error ? (
            <p className="border-2 border-[#AE1423] bg-[#FFD9CB] px-2.5 py-1.5 font-medium text-[#861B16]">
              {error}
            </p>
          ) : null}
          {success ? (
            <p className="border-2 border-[#176347] bg-[#D6EED9] px-2.5 py-1.5 font-medium text-[#104632]">
              {success}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="pixel-btn w-full bg-[#176347] px-3 py-2 text-xs font-bold text-[#FFFCF2] hover:bg-[#104632] disabled:opacity-50"
          >
            {busy ? "Đang lưu..." : "Lưu thay đổi bảo mật"}
          </button>
        </form>
      ) : null}
    </div>
  );
}
