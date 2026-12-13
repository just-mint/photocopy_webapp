import { classifyFile, sanitizeFilename } from "@/domain/files";
import { countPdfPages } from "@/server/pdf-bundler";

export interface OfficeConverterConfig {
  baseUrl: string;
  authHeader?: string;
}

export interface ConvertOfficeOptions {
  fetchImpl?: typeof fetch;
  converterUrl?: string;
  timeoutMs?: number;
}

export type ConvertOfficeResult =
  | { ok: true; pdfBytes: Uint8Array; pageCount: number }
  | {
      ok: false;
      reason: "not_configured" | "unsupported" | "failed";
      error?: string;
    };

export function getOfficeConverterConfig(
  overrideUrl?: string,
): OfficeConverterConfig | null {
  const rawUrl =
    overrideUrl !== undefined
      ? overrideUrl
      : process.env.OFFICE_CONVERTER_URL ?? "";
  const baseUrl = rawUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return null;
  }

  const bearerToken = process.env.OFFICE_CONVERTER_BEARER_TOKEN?.trim();
  const basicAuth = process.env.OFFICE_CONVERTER_BASIC_AUTH?.trim();

  let authHeader: string | undefined;
  if (bearerToken) {
    authHeader = `Bearer ${bearerToken}`;
  } else if (basicAuth) {
    authHeader = `Basic ${Buffer.from(basicAuth, "utf8").toString("base64")}`;
  }

  return { baseUrl, authHeader };
}

export function isOfficeConverterConfigured(overrideUrl?: string): boolean {
  return Boolean(getOfficeConverterConfig(overrideUrl));
}

export async function convertOfficeBufferToPdf(
  bytes: Uint8Array,
  filename: string,
  options?: ConvertOfficeOptions,
): Promise<ConvertOfficeResult> {
  const classified = classifyFile(filename);
  if (!classified.allowed || classified.jobKind !== "office") {
    return {
      ok: false,
      reason: "unsupported",
      error: "Định dạng tệp không phải tài liệu Office.",
    };
  }

  const config = getOfficeConverterConfig(options?.converterUrl);
  if (!config) {
    return { ok: false, reason: "not_configured" };
  }

  try {
    const form = new FormData();
    const safeName = sanitizeFilename(filename);
    const blob = new Blob([new Uint8Array(bytes)], {
      type: classified.contentType,
    });
    form.append("files", blob, safeName);

    const headers: Record<string, string> = {};
    if (config.authHeader) {
      headers.Authorization = config.authHeader;
    }

    const fetchFn = options?.fetchImpl ?? fetch;
    const response = await fetchFn(
      `${config.baseUrl}/forms/libreoffice/convert`,
      {
        method: "POST",
        headers,
        body: form,
        signal: AbortSignal.timeout(options?.timeoutMs ?? 45_000),
      },
    );

    if (!response.ok) {
      return {
        ok: false,
        reason: "failed",
        error: `Gotenberg HTTP ${response.status}`,
      };
    }

    const pdfBytes = new Uint8Array(await response.arrayBuffer());
    if (pdfBytes.byteLength < 64) {
      return {
        ok: false,
        reason: "failed",
        error: "Dữ liệu trả về quá ngắn, không phải tệp PDF hợp lệ.",
      };
    }

    const pageCount = await countPdfPages(pdfBytes);
    if (!pageCount || pageCount < 1) {
      return {
        ok: false,
        reason: "failed",
        error: "Dữ liệu trả về không phải tệp PDF hợp lệ.",
      };
    }

    return { ok: true, pdfBytes, pageCount };
  } catch (err) {
    return {
      ok: false,
      reason: "failed",
      error:
        err instanceof Error
          ? err.message
          : "Không thể kết nối dịch vụ chuyển đổi Office sang PDF.",
    };
  }
}
