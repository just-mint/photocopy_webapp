"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

interface PinLoginFormProps {
  title: string;
  subtitle: string;
  endpoint: string;
  redirectTo: string;
  inputLabel: string;
  submitLabel: string;
  backHref: string;
  backLabel: string;
}

export function PinLoginForm({
  title,
  subtitle,
  endpoint,
  redirectTo,
  inputLabel,
  submitLabel,
  backHref,
  backLabel,
}: PinLoginFormProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pin.trim() || submitting) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pin.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        setError(data.error ?? "Không thể xác nhận mã PIN.");
        setSubmitting(false);
        return;
      }

      window.location.assign(redirectTo);
    } catch {
      setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-12">
      <div className="pixel-card p-6">
        <div className="mb-5 flex items-start gap-3 border-b-2 border-[#291B16] pb-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-[#FFC83D] shadow-[2px_2px_0px_#291B16]">
            <Lock className="h-4.5 w-4.5" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#291B16]">
              {title}
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-[#685046]">
              {subtitle}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="pin-input"
              className="block text-sm font-semibold text-[#291B16]"
            >
              {inputLabel}
            </label>
            <input
              id="pin-input"
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="••••"
              className="pixel-inset mt-1.5 w-full px-3 py-2.5 font-mono text-lg tracking-widest text-[#291B16] tabular-nums outline-none"
            />
          </div>

          {error ? (
            <div
              role="alert"
              className="border-2 border-[#AE1423] bg-[#FFD9CB] px-3 py-2 text-sm font-medium text-[#861B16]"
            >
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting || !pin.trim()}
            className="pixel-btn w-full select-none bg-[#B9231B] px-4 py-2.5 text-sm font-bold text-[#FFFCF2] hover:bg-[#861B16] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? "Đang kiểm tra..." : submitLabel}
          </button>
        </form>

        <div className="mt-5 border-t-2 border-dashed border-[#291B16]/25 pt-4 text-sm">
          <Link
            href={backHref}
            className="font-semibold text-[#176347] underline-offset-4 hover:text-[#104632] hover:underline"
          >
            ← {backLabel}
          </Link>
        </div>
      </div>
    </main>
  );
}
