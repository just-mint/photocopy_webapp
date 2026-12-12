import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { MAX_FILE_SIZE_BYTES, classifyFile } from "@/domain/files";
import { getFileStorage } from "@/storage";
import { verifyLocalStorageParams } from "@/storage/local-signing";

export const dynamic = "force-dynamic";

function resolveKeyFromSegments(segments: string[]): string | null {
  const joined = segments.join("/").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!joined || joined.includes("..")) {
    return null;
  }
  return joined;
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ key: string[] }> },
) {
  const { storage, adapter } = getFileStorage();
  if (adapter !== "local") {
    return NextResponse.json(
      { error: "Local storage endpoint is disabled." },
      { status: 404 },
    );
  }

  const { key: segments } = await context.params;
  const key = resolveKeyFromSegments(segments);
  if (!key) {
    return NextResponse.json({ error: "Khóa tệp không hợp lệ." }, { status: 400 });
  }

  const op = request.nextUrl.searchParams.get("op");
  const exp = request.nextUrl.searchParams.get("exp");
  const sig = request.nextUrl.searchParams.get("sig");

  if (op !== "put" || !verifyLocalStorageParams(key, "put", exp, sig)) {
    return NextResponse.json(
      { error: "Liên kết tải lên đã hết hạn hoặc không hợp lệ." },
      { status: 403 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_FILE_SIZE_BYTES) {
    return NextResponse.json(
      { error: "Tệp vượt quá giới hạn 100 MB." },
      { status: 413 },
    );
  }

  const arrayBuffer = await request.arrayBuffer();
  if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_FILE_SIZE_BYTES) {
    return NextResponse.json(
      { error: "Kích thước tệp không hợp lệ (1B – 100MB)." },
      { status: 400 },
    );
  }

  const contentType =
    request.headers.get("content-type") ?? "application/octet-stream";
  await storage.putObject(key, new Uint8Array(arrayBuffer), contentType);

  return NextResponse.json({ ok: true, key });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ key: string[] }> },
) {
  const { storage, adapter } = getFileStorage();
  if (adapter !== "local") {
    return NextResponse.json(
      { error: "Local storage endpoint is disabled." },
      { status: 404 },
    );
  }

  const { key: segments } = await context.params;
  const key = resolveKeyFromSegments(segments);
  if (!key) {
    return NextResponse.json({ error: "Khóa tệp không hợp lệ." }, { status: 400 });
  }

  const op = request.nextUrl.searchParams.get("op");
  const exp = request.nextUrl.searchParams.get("exp");
  const sig = request.nextUrl.searchParams.get("sig");

  const hasValidSig =
    op === "get" && verifyLocalStorageParams(key, "get", exp, sig);

  let hasCounterSession = false;
  if (!hasValidSig) {
    const counterToken = request.cookies.get(COUNTER_COOKIE_NAME)?.value;
    const counterAuth = await verifySessionToken(
      counterToken,
      "counter",
      getSessionSecret(),
    );
    hasCounterSession = counterAuth.valid;
  }

  if (!hasValidSig && !hasCounterSession) {
    return NextResponse.json(
      { error: "Không có quyền truy cập tệp này." },
      { status: 403 },
    );
  }

  try {
    const bytes = await storage.getObject(key);
    const classified = classifyFile(key);
    const contentType = classified.allowed
      ? classified.contentType
      : "application/octet-stream";
    const filename = path.posix.basename(key);

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Không tìm thấy tệp trong kho lưu trữ." },
      { status: 404 },
    );
  }
}
