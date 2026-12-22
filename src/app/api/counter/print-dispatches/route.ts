import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  createPrintDispatch,
  getPrintAgentOverview,
} from "@/server/print-dispatch";
import { notifyCustomerOrderUpdate } from "@/server/web-push";

export const dynamic = "force-dynamic";

export async function GET() {
  const { db } = await getReadyDb();
  const overview = await getPrintAgentOverview(db);
  return NextResponse.json(overview, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu lệnh in không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const result = await createPrintDispatch(db, body);

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.statusCode },
    );
  }

  if (result.orderTransitionedToPrinting && result.orderSnapshot) {
    await notifyCustomerOrderUpdate(
      db,
      result.orderSnapshot.previousOrder,
      result.orderSnapshot.updatedOrder,
      { action: "start_printing" },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      dispatch: result.dispatch,
      orderTransitionedToPrinting: result.orderTransitionedToPrinting,
    },
    { status: 201 },
  );
}
