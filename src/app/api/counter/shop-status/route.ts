import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReadyDb } from "@/db";
import { setShopOpenStatus } from "@/server/counter";

const schema = z.object({
  isOpen: z.boolean(),
});

export async function PATCH(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu không hợp lệ." },
      { status: 400 },
    );
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Thiếu trạng thái mở cửa." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const isOpen = await setShopOpenStatus(db, parsed.data.isOpen);
  return NextResponse.json({ ok: true, isOpen });
}
