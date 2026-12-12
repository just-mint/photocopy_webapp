import type { PrintJobKind } from "./types";

export const MAX_PRINT_JOBS_PER_ORDER = 10;
export const MAX_FILES_PER_IMAGE_JOB = 30;
export const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

export const ACCEPTED_FILE_INPUT =
  ".pdf,.docx,.pptx,.xlsx,.jpg,.jpeg,.png,.webp,.heic";

export const ALLOWED_EXTENSIONS: Record<
  string,
  { jobKind: PrintJobKind; contentType: string }
> = {
  ".pdf": { jobKind: "pdf", contentType: "application/pdf" },
  ".docx": {
    jobKind: "office",
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  ".pptx": {
    jobKind: "office",
    contentType:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
  ".xlsx": {
    jobKind: "office",
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  ".jpg": { jobKind: "image_bundle", contentType: "image/jpeg" },
  ".jpeg": { jobKind: "image_bundle", contentType: "image/jpeg" },
  ".png": { jobKind: "image_bundle", contentType: "image/png" },
  ".webp": { jobKind: "image_bundle", contentType: "image/webp" },
  ".heic": { jobKind: "image_bundle", contentType: "image/heic" },
};

export type ClassifyFileResult =
  | {
      allowed: true;
      ext: string;
      jobKind: PrintJobKind;
      contentType: string;
    }
  | {
      allowed: false;
      error: string;
    };

export function classifyFile(filename: string): ClassifyFileResult {
  const trimmed = filename.trim();
  const dotIndex = trimmed.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === trimmed.length - 1) {
    return {
      allowed: false,
      error: `Tệp "${filename}" không có phần mở rộng hợp lệ.`,
    };
  }

  const ext = trimmed.slice(dotIndex).toLowerCase();
  const entry = ALLOWED_EXTENSIONS[ext];
  if (!entry) {
    return {
      allowed: false,
      error: `Định dạng "${ext}" chưa được hỗ trợ. Chỉ nhận PDF, DOCX, PPTX, XLSX, JPG, PNG, WEBP, HEIC.`,
    };
  }

  return {
    allowed: true,
    ext,
    jobKind: entry.jobKind,
    contentType: entry.contentType,
  };
}

export function sanitizeFilename(filename: string): string {
  const base = filename
    .split(/[/\\]/)
    .pop()
    ?.trim() ?? "file";

  const dotIndex = base.lastIndexOf(".");
  const rawStem = dotIndex > 0 ? base.slice(0, dotIndex) : base;
  const rawExt = dotIndex > 0 ? base.slice(dotIndex).toLowerCase() : "";

  const cleanStem = rawStem
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 64);

  const cleanExt = rawExt.replace(/[^a-z0-9.]/g, "").slice(0, 12);
  const safeStem = cleanStem || "document";
  return `${safeStem}${cleanExt}`;
}

export function normalizeVietnamPhone(raw: string): string | null {
  const digits = raw.replace(/[\s.\-()]/g, "");
  if (!/^0\d{9}$/.test(digits)) {
    return null;
  }
  return digits;
}
