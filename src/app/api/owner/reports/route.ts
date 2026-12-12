import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import { getDailyReport } from "@/server/owner";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const rawDate = request.nextUrl.searchParams.get("date")?.trim();
  const date = rawDate || getBusinessDateVietnam();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json(
      { error: "Định dạng ngày phải là YYYY-MM-DD." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const report = await getDailyReport(db, date);
  return NextResponse.json(report, {
    headers: { "Cache-Control": "no-store" },
  });
}
