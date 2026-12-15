import { NextResponse, type NextRequest } from "next/server";
import { classifyFile } from "@/domain/files";
import {
  convertOfficeBufferToPdf,
  isOfficeConverterConfigured,
} from "@/server/office-converter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_PREVIEW_OFFICE_BYTES = 4 * 1024 * 1024;

export async function POST(request: NextRequest) {
  if (!isOfficeConverterConfigured()) {
    return NextResponse.json(
      { error: "Chưa cấu hình dịch vụ chuyển đổi Office." },
      { status: 501 },
    );
  }

  let rawFilename = "document.docx";
  const headerName = request.headers.get("x-filename");
  if (headerName) {
    try {
      rawFilename = decodeURIComponent(headerName);
    } catch {
      rawFilename = headerName;
    }
  }

  const classified = classifyFile(rawFilename);
  if (!classified.allowed || classified.jobKind !== "office") {
    return NextResponse.json(
      { error: "Chỉ hỗ trợ chuyển đổi xem trước các tệp DOCX, PPTX, XLSX." },
      { status: 400 },
    );
  }

  const declaredLen = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLen) && declaredLen > MAX_PREVIEW_OFFICE_BYTES) {
    return NextResponse.json(
      { error: "Tệp Office vượt quá giới hạn xem trước 4 MB." },
      { status: 413 },
    );
  }

  let buf: ArrayBuffer;
  try {
    buf = await request.arrayBuffer();
  } catch {
    return NextResponse.json(
      { error: "Không đọc được dữ liệu tệp tải lên." },
      { status: 400 },
    );
  }

  if (buf.byteLength <= 0) {
    return NextResponse.json({ error: "Tệp trống." }, { status: 400 });
  }
  if (buf.byteLength > MAX_PREVIEW_OFFICE_BYTES) {
    return NextResponse.json(
      { error: "Tệp Office vượt quá giới hạn xem trước 4 MB." },
      { status: 413 },
    );
  }

  const converted = await convertOfficeBufferToPdf(
    new Uint8Array(buf),
    rawFilename,
  );
  if (!converted.ok) {
    return NextResponse.json(
      { error: converted.error ?? "Không thể tạo bản xem trước PDF." },
      { status: 502 },
    );
  }

  // A compact Office file can expand beyond the function response limit.
  // Keep the original available for the regular order and counter workflow.
  if (process.env.VERCEL === "1" && converted.pdfBytes.byteLength > MAX_PREVIEW_OFFICE_BYTES) {
    return NextResponse.json(
      { error: "Bản PDF xem trước quá lớn. Bạn vẫn có thể gửi tệp gốc để in." },
      { status: 413 },
    );
  }

  return new NextResponse(new Uint8Array(converted.pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "no-store",
      "X-Page-Count": String(converted.pageCount),
    },
  });
}
