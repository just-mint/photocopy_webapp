import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/cron/cleanup/route";
import * as dbModule from "@/db";
import * as cleanupModule from "@/server/cleanup";

describe("GET /api/cron/cleanup authorization", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("rejects requests without valid CRON_SECRET bearer token or owner cookie", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";

    const noAuthReq = new NextRequest("http://localhost:3000/api/cron/cleanup");
    const noAuthRes = await GET(noAuthReq);
    expect(noAuthRes.status).toBe(401);

    const badAuthReq = new NextRequest("http://localhost:3000/api/cron/cleanup", {
      headers: { authorization: "Bearer wrong-token" },
    });
    const badAuthRes = await GET(badAuthReq);
    expect(badAuthRes.status).toBe(401);
  });

  it("executes cleanup and returns 200 when Bearer CRON_SECRET matches", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";

    vi.spyOn(dbModule, "getReadyDb").mockResolvedValue({
      db: {} as Awaited<ReturnType<typeof dbModule.getReadyDb>>["db"],
      adapter: "pglite",
    });
    const expected: cleanupModule.CleanupResult = {
      expiredDepositOrders: 1,
      purgedOrders: 2,
      deletedFilesCount: 3,
      ranAt: "2026-12-12T03:00:00.000Z",
    };
    const cleanupSpy = vi
      .spyOn(cleanupModule, "runCleanup")
      .mockResolvedValue(expected);

    const validReq = new NextRequest("http://localhost:3000/api/cron/cleanup", {
      headers: { authorization: "Bearer super-secret-cron-token" },
    });
    const res = await GET(validReq);
    expect(res.status).toBe(200);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual(expected);
  });
});
