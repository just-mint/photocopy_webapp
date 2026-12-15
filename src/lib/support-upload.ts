const MAX_DIMENSION_PX = 1280;
const FALLBACK_DIMENSION_PX = 960;
const TARGET_MAX_BYTES = 500_000;

const SUPPORT_ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Không thể đọc ảnh "${file.name}".`));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function encodeScaledCanvas(
  img: HTMLImageElement,
  maxDim: number,
): Promise<{ blob: Blob; ext: ".webp" | ".jpg"; contentType: string }> {
  const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * ratio));
  const height = Math.max(1, Math.round(img.height * ratio));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Trình duyệt không hỗ trợ xử lý ảnh trên canvas.");
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const qualities = [0.82, 0.72, 0.6, 0.48];
  for (const q of qualities) {
    const webp = await canvasToBlob(canvas, "image/webp", q);
    if (webp && webp.type === "image/webp") {
      if (webp.size <= TARGET_MAX_BYTES || q === qualities[qualities.length - 1]) {
        return { blob: webp, ext: ".webp", contentType: "image/webp" };
      }
    } else {
      break;
    }
  }

  for (const q of qualities) {
    const jpeg = await canvasToBlob(canvas, "image/jpeg", q);
    if (jpeg) {
      if (jpeg.size <= TARGET_MAX_BYTES || q === qualities[qualities.length - 1]) {
        return { blob: jpeg, ext: ".jpg", contentType: "image/jpeg" };
      }
    }
  }

  throw new Error("Không thể nén ảnh trên trình duyệt.");
}

export async function compressSupportImage(
  file: File,
): Promise<{ blob: Blob; filename: string; contentType: string }> {
  const isImageExt = /\.(jpe?g|png|webp)$/i.test(file.name);
  if (!SUPPORT_ALLOWED_MIME.has(file.type.toLowerCase()) && !isImageExt) {
    throw new Error(`Tệp "${file.name}" phải là ảnh JPG, PNG hoặc WEBP.`);
  }

  const img = await loadImageFromFile(file);
  let encoded = await encodeScaledCanvas(img, MAX_DIMENSION_PX);
  if (encoded.blob.size > TARGET_MAX_BYTES) {
    encoded = await encodeScaledCanvas(img, FALLBACK_DIMENSION_PX);
  }

  const baseName = file.name.replace(/\.[^.]+$/, "") || "screenshot";
  return {
    blob: encoded.blob,
    filename: `${baseName}${encoded.ext}`,
    contentType: encoded.contentType,
  };
}

interface PresignTarget {
  key: string;
  uploadUrl: string;
  method: "PUT";
  contentType: string;
}

export async function uploadSupportImages(
  files: File[],
  scope: "customer" | "counter",
): Promise<string[]> {
  if (files.length === 0) return [];

  const compressed = await Promise.all(files.map(compressSupportImage));
  const presignRes = await fetch("/api/support/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope,
      files: compressed.map((item) => ({
        filename: item.filename,
        sizeBytes: item.blob.size,
      })),
    }),
  });

  const presignJson = (await presignRes.json()) as {
    uploads?: PresignTarget[];
    error?: string;
  };
  if (!presignRes.ok || !presignJson.uploads) {
    throw new Error(
      presignJson.error ?? "Không thể tạo liên kết tải ảnh hỗ trợ.",
    );
  }

  if (presignJson.uploads.length !== compressed.length) {
    throw new Error("Số lượng liên kết tải ảnh không khớp.");
  }

  await Promise.all(
    presignJson.uploads.map(async (target, idx) => {
      const uploadRes = await fetch(target.uploadUrl, {
        method: target.method,
        headers: { "Content-Type": target.contentType },
        body: compressed[idx].blob,
      });
      if (!uploadRes.ok) {
        throw new Error(`Tải ảnh "${compressed[idx].filename}" thất bại.`);
      }
    }),
  );

  return presignJson.uploads.map((target) => target.key);
}
