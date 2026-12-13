export interface VerifyTurnstileOptions {
  fetchImpl?: typeof fetch;
  secretKey?: string;
}

export type VerifyTurnstileResult =
  | { ok: true }
  | { ok: false; error: string };

export function isTurnstileConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() &&
      process.env.TURNSTILE_SECRET_KEY?.trim(),
  );
}

export async function verifyTurnstileToken(
  token: string | null | undefined,
  clientIp?: string,
  options?: VerifyTurnstileOptions,
): Promise<VerifyTurnstileResult> {
  const secret = (
    options?.secretKey ??
    process.env.TURNSTILE_SECRET_KEY ??
    ""
  ).trim();

  if (!secret) {
    return { ok: true };
  }

  if (!token || !token.trim()) {
    return { ok: false, error: "Vui lòng hoàn thành xác minh CAPTCHA." };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: token.trim(),
    });
    if (clientIp?.trim()) {
      body.set("remoteip", clientIp.trim());
    }

    const fetchFn = options?.fetchImpl ?? fetch;
    const response = await fetchFn(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!response.ok) {
      return {
        ok: false,
        error: "Không thể xác minh CAPTCHA lúc này. Vui lòng thử lại.",
      };
    }

    const data = (await response.json().catch(() => ({}))) as {
      success?: boolean;
    };
    if (data.success === true) {
      return { ok: true };
    }

    return {
      ok: false,
      error: "Xác minh CAPTCHA không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.",
    };
  } catch {
    return {
      ok: false,
      error: "Lỗi kết nối máy chủ CAPTCHA. Vui lòng thử lại.",
    };
  }
}
