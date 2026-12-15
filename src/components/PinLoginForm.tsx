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
      <div className="surface-card p-panel">
        <div className="mb-5 flex items-start gap-3 border-b border-line pb-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-line bg-selected text-ink">
            <Lock className="h-4.5 w-4.5" />
          </span>
          <div>
            <h1 className="text-heading font-bold tracking-tight text-ink">
              {title}
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {subtitle}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="pin-input"
              className="block text-sm font-medium text-ink"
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
              className="field mt-1.5 w-full px-3 py-2.5 font-mono text-lg tracking-widest text-ink tabular-nums"
            />
          </div>

          {error ? (
            <div
              role="alert"
              className="border border-danger bg-danger-soft px-3 py-2 text-sm font-medium text-danger"
            >
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting || !pin.trim()}
            className="action w-full select-none bg-accent px-4 py-2.5 text-sm font-bold text-inverse hover:bg-accent-hover disabled:cursor-not-allowed"
          >
            {submitting ? "Đang kiểm tra..." : submitLabel}
          </button>
        </form>

        <div className="mt-5 border-t border-line pt-4 text-sm">
          <Link
            href={backHref}
            className="text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            ← {backLabel}
          </Link>
        </div>
      </div>
    </main>
  );
}
