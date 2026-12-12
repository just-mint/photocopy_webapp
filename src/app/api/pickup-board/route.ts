import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { getPickupBoardData } from "@/server/pickup-board";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { db } = await getReadyDb();
  const board = await getPickupBoardData(db, request.cookies);
  return NextResponse.json(board, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
