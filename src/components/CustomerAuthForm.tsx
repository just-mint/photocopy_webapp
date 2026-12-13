"use client";

import { KeyRound, Mail, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { TurnstileField, hasTurnstileSiteKey } from "./TurnstileField";

interface CustomerAuthFormProps {
  nextPath: string;
}

export function CustomerAuthForm({ nextPath }: CustomerAuthFormProps) {
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryIdentifier, setRecoveryIdentifier] = useState("");
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaNonce, setCaptchaNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const turnstileRequired = hasTurnstileSiteKey();

  function switchMode(nextMode: "login" | "register" | "forgot") {
    setMode(nextMode);
    setError(null);
    setOtpSentTo(null);
    setOtpCode("");
    setNewPassword("");
    setCaptchaToken("");
    setCaptchaNonce((n) => n + 1);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setError(null);

    if (mode === "register") {
      if (turnstileRequired && !captchaToken) {
        setError("Vui lòng hoàn thành xác minh CAPTCHA trước khi đăng ký.");
        return;
      }
      setSubmitting(true);
      try {
        const res = await fetch("/api/auth/customer/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            displayName: displayName.trim(),
            phone: phone.trim(),
            email: email.trim(),
            password,
            captchaToken,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? "Không thể đăng ký tài khoản.");
          setSubmitting(false);
          setCaptchaNonce((n) => n + 1);
          return;
        }
        window.location.assign(nextPath);
      } catch {
        setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
        setSubmitting(false);
      }
      return;
    }

    if (mode === "forgot") {
      if (!otpSentTo) {
        if (turnstileRequired && !captchaToken) {
          setError("Vui lòng hoàn thành xác minh CAPTCHA để nhận mã OTP.");
          return;
        }
        setSubmitting(true);
        try {
          const res = await fetch("/api/auth/customer/forgot-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              identifier: recoveryIdentifier.trim(),
              captchaToken,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            maskedEmail?: string;
          };
          if (!res.ok || !data.maskedEmail) {
            setError(data.error ?? "Không thể gửi mã OTP qua Email.");
            setSubmitting(false);
            setCaptchaNonce((n) => n + 1);
            return;
          }
          setOtpSentTo(data.maskedEmail);
          setSubmitting(false);
        } catch {
          setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
          setSubmitting(false);
        }
        return;
      }

      setSubmitting(true);
      try {
        const res = await fetch("/api/auth/customer/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: recoveryIdentifier.trim(),
            otpCode: otpCode.trim(),
            newPassword,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? "Không thể đặt lại mật khẩu.");
          setSubmitting(false);
          return;
        }
        window.location.assign(nextPath);
      } catch {
        setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
        setSubmitting(false);
      }
      return;
    }

    // login mode
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/customer/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        setError(data.error ?? "Không thể xác thực tài khoản.");
        setSubmitting(false);
        return;
      }

      window.location.assign(nextPath);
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
            {mode === "register" ? (
              <UserPlus className="h-4.5 w-4.5" />
            ) : mode === "forgot" ? (
              <Mail className="h-4.5 w-4.5" />
            ) : (
              <KeyRound className="h-4.5 w-4.5" />
            )}
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#241917]">
              {mode === "login"
                ? "Đăng nhập đặt in tại nhà"
                : mode === "register"
                  ? "Đăng ký tài khoản khách hàng"
                  : "Khôi phục mật khẩu qua Email"}
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-[#63534B]">
              {mode === "forgot"
                ? "Xác minh CAPTCHA để nhận mã OTP 6 số gửi tới Email khôi phục tài khoản."
                : "Lưu lịch sử đơn in, tự điền Tên & SĐT và xem trạng thái đơn trên mọi thiết bị."}
            </p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 border-2 border-[#241917] bg-[#EBE1CF] p-0.5">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`py-2 text-xs font-bold transition-colors ${
              mode === "login" || mode === "forgot"
                ? "bg-[#2B5B84] text-white"
                : "text-[#241917] hover:bg-[#F6EFE2]"
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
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
          {mode === "forgot" ? (
            <>
              <div>
                <label
                  htmlFor="forgot-identifier"
                  className="block text-sm font-semibold text-[#241917]"
                >
                  Số điện thoại (10 số) hoặc Email đã đăng ký
                </label>
                <input
                  id="forgot-identifier"
                  type="text"
                  required
                  disabled={Boolean(otpSentTo)}
                  value={recoveryIdentifier}
                  onChange={(e) => setRecoveryIdentifier(e.target.value)}
                  placeholder="0901234567 hoặc email@gmail.com"
                  className="pixel-inset mt-1.5 w-full px-3 py-2 text-sm text-[#241917] outline-none disabled:opacity-70"
                />
              </div>

              {!otpSentTo ? (
                <TurnstileField
                  onToken={setCaptchaToken}
                  resetNonce={captchaNonce}
                />
              ) : (
                <>
                  <div className="border-2 border-[#15803D] bg-[#DCFCE7] px-3 py-2 text-xs font-medium text-[#14532D]">
                    Đã gửi mã OTP 6 số tới <strong>{otpSentTo}</strong> (hiệu
                    lực 10 phút). Kiểm tra cả hộp thư Spam nếu chưa thấy.
                  </div>

                  <div>
                    <label
                      htmlFor="forgot-otp"
                      className="block text-sm font-semibold text-[#241917]"
                    >
                      Mã OTP 6 chữ số
                    </label>
                    <input
                      id="forgot-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) =>
                        setOtpCode(e.target.value.replace(/\D/g, ""))
                      }
                      placeholder="123456"
                      className="pixel-inset mt-1.5 w-full px-3 py-2 font-mono text-base tracking-widest text-[#241917] tabular-nums outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="forgot-new-password"
                      className="block text-sm font-semibold text-[#241917]"
                    >
                      Mật khẩu mới (tối thiểu 6 ký tự)
                    </label>
                    <input
                      id="forgot-new-password"
                      type="password"
                      required
                      minLength={6}
                      maxLength={100}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••"
                      className="pixel-inset mt-1.5 w-full px-3 py-2 font-mono text-sm text-[#241917] outline-none"
                    />
                  </div>
                </>
              )}
            </>
          ) : (
            <>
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

              {mode === "register" ? (
                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-sm font-semibold text-[#241917]"
                  >
                    Email khôi phục mật khẩu
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    maxLength={160}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="minh@gmail.com"
                    className="pixel-inset mt-1.5 w-full px-3 py-2 text-sm text-[#241917] outline-none"
                  />
                </div>
              ) : null}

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

              {mode === "register" ? (
                <TurnstileField
                  onToken={setCaptchaToken}
                  resetNonce={captchaNonce}
                />
              ) : null}
            </>
          )}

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
              : mode === "forgot"
                ? otpSentTo
                  ? "Đặt lại mật khẩu & Đăng nhập"
                  : "Gửi mã OTP qua Email"
                : mode === "login"
                  ? "Đăng nhập & đặt in tại nhà"
                  : "Đăng ký & tiếp tục"}
          </button>
        </form>

        <div className="mt-5 space-y-2 border-t-2 border-dashed border-[#241917]/25 pt-4 text-xs text-[#63534B]">
          {mode === "login" ? (
            <p>
              <button
                type="button"
                onClick={() => switchMode("forgot")}
                className="font-semibold text-[#2B5B84] underline-offset-2 hover:underline"
              >
                Quên mật khẩu? Lấy mã OTP qua Email →
              </button>
            </p>
          ) : mode === "forgot" ? (
            <p className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => switchMode("login")}
                className="font-semibold text-[#2B5B84] underline-offset-2 hover:underline"
              >
                ← Quay lại đăng nhập
              </button>
              {otpSentTo ? (
                <button
                  type="button"
                  onClick={() => {
                    setOtpSentTo(null);
                    setError(null);
                    setCaptchaNonce((n) => n + 1);
                  }}
                  className="font-semibold text-[#63534B] underline-offset-2 hover:text-[#241917] hover:underline"
                >
                  Gửi lại mã khác
                </button>
              ) : null}
            </p>
          ) : null}
          <p>
            Không cần đăng nhập? Dùng ngay{" "}
            <Link
              href="/in-truc-tiep"
              className="font-semibold text-[#C82829] underline-offset-2 hover:underline"
            >
              Đặt in trực tiếp
            </Link>{" "}
            tại quầy.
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
