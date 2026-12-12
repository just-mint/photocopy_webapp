"use client";

import { KeyRound, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface CustomerAuthFormProps {
  nextPath: string;
}

export function CustomerAuthForm({ nextPath }: CustomerAuthFormProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setError(null);
    setSubmitting(true);

    try {
      const endpoint =
        mode === "login"
          ? "/api/auth/customer/login"
          : "/api/auth/customer/register";

      const payload =
        mode === "login"
          ? { phone: phone.trim(), password }
          : { displayName: displayName.trim(), phone: phone.trim(), password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        setError(data.error ?? "Không thể xác thực tài khoản.");
        setSubmitting(false);
        return;
      }

      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <div className="pixel-card p-6">
        <div className="mb-5 flex items-start gap-3 border-b-2 border-[#241917] pb-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#241917] bg-[#E89B81] text-[#241917] shadow-[2px_2px_0px_#241917]">
            {mode === "login" ? (
              <KeyRound className="h-4.5 w-4.5" />
            ) : (
              <UserPlus className="h-4.5 w-4.5" />
            )}
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#241917]">
              {mode === "login"
                ? "Đăng nhập đặt in tại nhà"
                : "Đăng ký tài khoản khách hàng"}
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-[#63534B]">
              Lưu lịch sử đơn in, tự điền Tên &amp; SĐT và xem trạng thái đơn trên
              mọi thiết bị.
            </p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 border-2 border-[#241917] bg-[#EBE1CF] p-0.5">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`py-2 text-xs font-bold transition-colors ${
              mode === "login"
                ? "bg-[#2B5B84] text-white"
                : "text-[#241917] hover:bg-[#F6EFE2]"
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`py-2 text-xs font-bold transition-colors ${
              mode === "register"
                ? "bg-[#2B5B84] text-white"
                : "text-[#241917] hover:bg-[#F6EFE2]"
            }`}
          >
            Tạo tài khoản mới
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" ? (
            <div>
              <label
                htmlFor="auth-display-name"
                className="block text-sm font-semibold text-[#241917]"
              >
                Tên / Biệt danh nhận đơn
              </label>
              <input
                id="auth-display-name"
                type="text"
                required
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ví dụ: Minh, Chị Lan"
                className="pixel-inset mt-1.5 w-full px-3 py-2 text-sm text-[#241917] outline-none"
              />
            </div>
          ) : null}

          <div>
            <label
              htmlFor="auth-phone"
              className="block text-sm font-semibold text-[#241917]"
            >
              Số điện thoại (10 số)
            </label>
            <input
              id="auth-phone"
              type="tel"
              inputMode="tel"
              required
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0901234567"
              className="pixel-inset mt-1.5 w-full px-3 py-2 font-mono text-sm text-[#241917] tabular-nums outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-sm font-semibold text-[#241917]"
            >
              Mật khẩu {mode === "register" ? "(tối thiểu 6 ký tự)" : ""}
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === "register" ? 6 : 1}
              maxLength={100}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              className="pixel-inset mt-1.5 w-full px-3 py-2 font-mono text-sm text-[#241917] outline-none"
            />
          </div>

          {error ? (
            <div
              role="alert"
              className="border-2 border-[#C82829] bg-[#FEE2E2] px-3 py-2 text-sm font-medium text-[#991B1B]"
            >
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="pixel-btn w-full select-none bg-[#2B5B84] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#1E4363] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting
              ? "Đang xử lý..."
              : mode === "login"
                ? "Đăng nhập & đặt in tại nhà"
                : "Đăng ký & tiếp tục"}
          </button>
        </form>

        <div className="mt-5 space-y-2 border-t-2 border-dashed border-[#241917]/25 pt-4 text-xs text-[#63534B]">
          <p>
            Quên mật khẩu? Liên hệ quầy Photocopy 115 để hỗ trợ hoặc dùng ngay{" "}
            <Link
              href="/in-truc-tiep"
              className="font-semibold text-[#C82829] underline-offset-2 hover:underline"
            >
              Đặt in trực tiếp
            </Link>{" "}
            không cần tài khoản.
          </p>
          <p>
            <Link
              href="/"
              className="font-semibold text-[#2B5B84] underline-offset-2 hover:underline"
            >
              ← Quay lại trang chọn chế độ
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
