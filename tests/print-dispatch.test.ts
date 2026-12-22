import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { orders, printDispatches, printJobs } from "@/db/schema";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import {
  buildSumatraPrintSettings,
  isAgentOnline,
  normalizeSumatraPageRange,
  recommendPrinterForJob,
  type PrinterOption,
} from "@/domain/print-dispatch";
import { applyOperatorOrderAction, getCounterQueue } from "@/server/counter";
import {
  cancelPrintDispatch,
  claimNextPrintDispatch,
  completePrintDispatch,
  createPrintDispatch,
  createTestPrintDispatch,
  deleteOrHideOwnerPrinter,
  generatePrintAgentToken,
  getPrintAgentOverview,
  recordAgentHeartbeat,
  recoverStalePrintDispatches,
  renewPrintDispatchLease,
  restoreHiddenPrinters,
  saveOwnerPrinters,
  verifyPrintAgentToken,
} from "@/server/print-dispatch";

function makePrinter(overrides: Partial<PrinterOption>): PrinterOption {
  return {
    id: "p-1",
    systemName: "RICOH MP 5055",
    displayName: "Đen trắng 1 (Ricoh)",
    capability: "bw",
    supportsA3: true,
    supportsDuplex: true,
    portraitDuplexEdge: "long",
    landscapeDuplexEdge: "short",
    isDefaultBw: false,
    isDefaultColor: false,
    isEnabled: true,
    isHidden: false,
    isOnline: true,
    spoolerQueueCount: 0,
    pendingJobsCount: 0,
    pendingSheetsEstimate: 0,
    sortOrder: 0,
    lastSeenAt: null,
    ...overrides,
  };
}

describe("Direct Printing & Print Agent Dispatch (Hardened)", () => {
  it("builds explicit duplexlong/duplexshort SumatraPDF settings and rejects invalid page ranges", () => {
    expect(
      buildSumatraPrintSettings({
        copies: 3,
        colorMode: "bw",
        sides: "duplex",
        duplexEdge: "long",
        paperSize: "A4",
        paperOrientation: "portrait",
        pageRange: "1-5, 8",
      }),
    ).toBe("1-5,8,duplexlong,monochrome,portrait,paper=A4,fit,3x");

    expect(
      buildSumatraPrintSettings({
        copies: 2,
        colorMode: "bw",
        sides: "duplex",
        duplexEdge: "short",
        paperSize: "A4",
        paperOrientation: "portrait",
        pageRange: "1-4",
        preImposedTwoUp: true,
      }),
    ).toBe("duplexshort,monochrome,landscape,paper=A4,fit,2x");

    expect(normalizeSumatraPageRange("abc").valid).toBe(false);
    expect(normalizeSumatraPageRange("8-3").valid).toBe(false);
    expect(normalizeSumatraPageRange("0").valid).toBe(false);
    expect(() =>
      buildSumatraPrintSettings({
        copies: 1,
        colorMode: "bw",
        sides: "simplex",
        paperSize: "A4",
        paperOrientation: "auto",
        pageRange: "invalid-range",
      }),
    ).toThrow();
  });

  it("load-balances 2 B&W Ricoh printers and never cross-recommends B&W vs Color", () => {
    const ricoh1 = makePrinter({
      id: "ricoh-1",
      systemName: "RICOH MP 5055",
      displayName: "Đen trắng 1",
      isDefaultBw: true,
      pendingJobsCount: 2,
      pendingSheetsEstimate: 80,
      sortOrder: 0,
    });
    const ricoh2 = makePrinter({
      id: "ricoh-2",
      systemName: "RICOH MP 4055",
      displayName: "Đen trắng 2",
      isDefaultBw: false,
      pendingJobsCount: 0,
      pendingSheetsEstimate: 0,
      sortOrder: 1,
    });
    const color1 = makePrinter({
      id: "color-1",
      systemName: "Epson L8050 Color",
      displayName: "Máy in màu",
      capability: "color",
      supportsA3: false,
      supportsDuplex: false,
      isDefaultColor: true,
      isOnline: false,
      sortOrder: 2,
    });

    // Picks least busy B&W Ricoh (ricoh-2 is idle while ricoh-1 has 80 pending sheets)
    expect(
      recommendPrinterForJob([ricoh1, ricoh2, color1], {
        colorMode: "bw",
        paperSize: "A3",
        sides: "duplex",
      })?.id,
    ).toBe("ricoh-2");

    // Color job still picks the color printer (even if offline) rather than silently routing to online B&W!
    expect(
      recommendPrinterForJob([ricoh1, ricoh2, color1], {
        colorMode: "color",
        paperSize: "A4",
        sides: "simplex",
      })?.id,
    ).toBe("color-1");

    // If no color printer exists at all, returns null instead of B&W
    expect(
      recommendPrinterForJob([ricoh1, ricoh2], {
        colorMode: "color",
        paperSize: "A4",
        sides: "simplex",
      }),
    ).toBeNull();
  });

  it("enforces token rotation precedence, dry-run safety, hidden printers, per-printer concurrency, stale unknown recovery, order cancel, and test prints", async () => {
    const { db, client } = await createInMemoryTestDb();
    const prevEnvToken = process.env.PRINT_AGENT_TOKEN;
    try {
      // 1. Env fallback works before DB token is generated; DB token immediately revokes env token
      process.env.PRINT_AGENT_TOKEN = "env_fallback_token_123456";
      expect(
        await verifyPrintAgentToken(db, "Bearer env_fallback_token_123456"),
      ).toBe(true);

      const { token } = await generatePrintAgentToken(db);
      expect(await verifyPrintAgentToken(db, `Bearer ${token}`)).toBe(true);
      expect(
        await verifyPrintAgentToken(db, "Bearer env_fallback_token_123456"),
      ).toBe(false);

      // 2. Dry-run heartbeat does NOT mark agent online or register printers
      const dryHb = await recordAgentHeartbeat(db, {
        host: "TEST-PC",
        version: "1.1.0",
        dryRun: true,
        printers: [{ systemName: "RICOH MP 5055", isOnline: true }],
      });
      expect(dryHb).toMatchObject({ ok: true, dryRun: true });
      const overviewAfterDry = await getPrintAgentOverview(db);
      expect(overviewAfterDry.agent.online).toBe(false);
      expect(overviewAfterDry.printers).toHaveLength(0);

      // 3. Real heartbeat discovers 2 Ricoh B&W (even if driver default is OneSided!) + 1 Color + 1 unwanted printer
      const hb = await recordAgentHeartbeat(db, {
        host: "QUAY-PC-01",
        version: "1.1.0",
        printers: [
          { systemName: "RICOH MP 5055", isOnline: true, isColor: false, supportsDuplex: false },
          { systemName: "RICOH MP 4055", isOnline: true, isColor: false },
          { systemName: "Epson L8050", isOnline: true, isColor: true },
          { systemName: "Unused Receipt Printer", isOnline: true, isColor: false },
        ],
      });
      expect(hb).toMatchObject({ ok: true, printerCount: 4, isOpen: true });

      const overview = await getPrintAgentOverview(db);
      const ricoh1 = overview.printers.find(
        (p) => p.systemName === "RICOH MP 5055",
      )!;
      const ricoh2 = overview.printers.find(
        (p) => p.systemName === "RICOH MP 4055",
      )!;
      const epsonColor = overview.printers.find(
        (p) => p.systemName === "Epson L8050",
      )!;
      const unused = overview.printers.find(
        (p) => p.systemName === "Unused Receipt Printer",
      )!;
      // Ricoh auto-detected as A3 + Duplex even if driver reported OneSided default
      expect(ricoh1.supportsA3).toBe(true);
      expect(ricoh1.supportsDuplex).toBe(true);

      // 4. Hiding an agent-discovered printer persists across subsequent heartbeats
      const hideRes = await deleteOrHideOwnerPrinter(db, unused.id);
      expect(hideRes).toEqual({ ok: true, hidden: true });
      await recordAgentHeartbeat(db, {
        host: "QUAY-PC-01",
        version: "1.1.0",
        printers: [
          { systemName: "RICOH MP 5055", isOnline: true, isColor: false },
          { systemName: "RICOH MP 4055", isOnline: true, isColor: false },
          { systemName: "Epson L8050", isOnline: true, isColor: true },
          { systemName: "Unused Receipt Printer", isOnline: true, isColor: false },
        ],
      });
      const afterSecondHb = await getPrintAgentOverview(db);
      const stillHidden = afterSecondHb.printers.find(
        (p) => p.id === unused.id,
      )!;
      expect(stillHidden.isHidden).toBe(true);
      expect(stillHidden.isEnabled).toBe(false);

      // Restore hidden printer works
      const restored = await restoreHiddenPrinters(db);
      expect(restored.restoredCount).toBe(1);

      // Owner customizes duplex edge on Ricoh 1
      await saveOwnerPrinters(db, {
        printers: afterSecondHb.printers.map((p) => ({
          id: p.id,
          systemName: p.systemName,
          displayName: p.displayName,
          capability: p.capability,
          supportsA3: p.supportsA3,
          supportsDuplex: p.supportsDuplex,
          portraitDuplexEdge: "long",
          landscapeDuplexEdge: "short",
          isDefaultBw: p.id === ricoh1.id,
          isDefaultColor: p.capability === "color",
          isEnabled: p.id !== unused.id,
          isHidden: p.id === unused.id,
        })),
      });

      // 5. Pending-price order is blocked from dispatching
      const today = getBusinessDateVietnam();
      const [uncountedOrder] = await db
        .insert(orders)
        .values({
          pickupCode: "#A00",
          businessDate: today,
          customerName: "Chua dem trang",
          customerPhone: "0900000001",
          phoneLast4: "0001",
          accessTokenHash: "hash_uncounted",
          status: "queued",
          isPriceEstimate: true,
          estimatedPriceVnd: 10000,
          finalPriceVnd: null,
        })
        .returning();
      const [uncountedJob] = await db
        .insert(printJobs)
        .values({
          orderId: uncountedOrder.id,
          sortOrder: 0,
          jobKind: "pdf",
          originalFilenames: ["doc.pdf"],
          r2OriginalKeys: ["orders/doc.pdf"],
          r2PrintPdfKey: "orders/doc.pdf",
          totalSizeBytes: 1000,
          detectedPages: null,
          copies: 1,
          colorMode: "bw",
          sides: "duplex",
          paperSize: "A4",
          paperOrientation: "auto",
          coverType: "none",
          pageRange: "all",
          pagesPerSide: 1,
          finishing: "none",
          bindingGutter: false,
          jobPriceVnd: 10000,
        })
        .returning();

      const blockedByPrice = await createPrintDispatch(db, {
        orderId: uncountedOrder.id,
        jobId: uncountedJob.id,
        printerId: ricoh1.id,
      });
      expect(blockedByPrice.ok).toBe(false);

      // 6. Create valid order with 2 jobs to test concurrent per-printer claiming
      const [order] = await db
        .insert(orders)
        .values({
          pickupCode: "#A01",
          businessDate: today,
          customerName: "An",
          customerPhone: "0909111222",
          phoneLast4: "1222",
          accessTokenHash: "hash_order_1",
          status: "queued",
          isPriceEstimate: false,
          estimatedPriceVnd: 20000,
          finalPriceVnd: 20000,
        })
        .returning();

      const [job1, job2] = await db
        .insert(printJobs)
        .values([
          {
            orderId: order.id,
            sortOrder: 0,
            jobKind: "pdf",
            originalFilenames: ["file1.pdf"],
            r2OriginalKeys: ["orders/file1.pdf"],
            r2PrintPdfKey: "orders/file1.pdf",
            totalSizeBytes: 50000,
            detectedPages: 10,
            copies: 2,
            colorMode: "bw",
            sides: "duplex",
            paperSize: "A4",
            paperOrientation: "portrait",
            coverType: "none",
            pageRange: "1-8",
            pagesPerSide: 1,
            finishing: "none",
            bindingGutter: false,
            jobPriceVnd: 10000,
          },
          {
            orderId: order.id,
            sortOrder: 1,
            jobKind: "pdf",
            originalFilenames: ["file2.pdf"],
            r2OriginalKeys: ["orders/file2.pdf"],
            r2PrintPdfKey: "orders/file2.pdf",
            totalSizeBytes: 50000,
            detectedPages: 6,
            copies: 1,
            colorMode: "bw",
            sides: "duplex",
            paperSize: "A4",
            paperOrientation: "landscape",
            coverType: "none",
            pageRange: "all",
            pagesPerSide: 2,
            finishing: "none",
            bindingGutter: false,
            jobPriceVnd: 10000,
          },
        ])
        .returning();

      // Server-side compatibility enforcement:
      // B&W job on Color printer rejected unless explicitly confirmed
      const bwOnColorBlocked = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: epsonColor.id,
      });
      expect(bwOnColorBlocked.ok).toBe(false);

      // Color job on B&W printer rejected unconditionally
      const colorOnBwBlocked = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: ricoh1.id,
        colorMode: "color",
      });
      expect(colorOnBwBlocked.ok).toBe(false);

      // A3 job on non-A3 printer rejected unconditionally
      const a3OnA4Blocked = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: epsonColor.id,
        paperSize: "A3",
        allowColorPrinterForBw: true,
      });
      expect(a3OnA4Blocked.ok).toBe(false);

      const d1 = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: ricoh1.id,
      });
      const d2 = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job2.id,
        printerId: ricoh2.id,
      });
      expect(d1.ok).toBe(true);
      expect(d2.ok).toBe(true);
      if (!d1.ok || !d2.ok) return;

      // Duplicate dispatch for same job is rejected
      const dupJob1 = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: ricoh1.id,
      });
      expect(dupJob1.ok).toBe(false);

      // Malformed claim body fails closed with 400 (never defaults to dryRun: false)
      const malformedClaim = await claimNextPrintDispatch(
        db,
        "https://shop.example.com/api/print-agent/claim",
        { dryRun: "yes" },
      );
      expect(malformedClaim.ok).toBe(false);

      // Dry-run claim MUST return null without claiming real jobs
      const dryClaim = await claimNextPrintDispatch(
        db,
        "https://shop.example.com/api/print-agent/claim",
        { dryRun: true },
      );
      expect(dryClaim).toEqual({ ok: true, dispatch: null });

      // Claim job 1 (Ricoh 1) -> then claim job 2 (Ricoh 2) in parallel!
      const claim1Res = await claimNextPrintDispatch(
        db,
        "https://shop.example.com/api/print-agent/claim",
        { busyPrinters: [] },
      );
      expect(claim1Res.ok).toBe(true);
      if (!claim1Res.ok) return;
      expect(claim1Res.dispatch?.id).toBe(d1.dispatch.id);
      expect(claim1Res.dispatch?.sumatraSettings).toBe(
        "1-8,duplexlong,monochrome,portrait,paper=A4,fit,2x",
      );

      // Renew lease succeeds while active
      expect(await renewPrintDispatchLease(db, d1.dispatch.id)).toEqual({
        ok: true,
      });

      const claim2Res = await claimNextPrintDispatch(
        db,
        "https://shop.example.com/api/print-agent/claim",
        { busyPrinters: [ricoh1.systemName] },
      );
      expect(claim2Res.ok).toBe(true);
      if (!claim2Res.ok) return;
      expect(claim2Res.dispatch?.id).toBe(d2.dispatch.id);
      expect(claim2Res.dispatch?.sumatraSettings).toBe(
        "duplexshort,monochrome,landscape,paper=A4,fit",
      );

      // Cancelling an already-claimed dispatch returns 409 (NOT 200)
      const cancelClaimed = await cancelPrintDispatch(db, d1.dispatch.id);
      expect(cancelClaimed.ok).toBe(false);
      if (!cancelClaimed.ok) {
        expect(cancelClaimed.statusCode).toBe(409);
      }

      // Idempotent completion report succeeds twice
      expect(
        await completePrintDispatch(db, d1.dispatch.id, { status: "completed" }),
      ).toEqual({ ok: true });
      expect(
        await completePrintDispatch(db, d1.dispatch.id, { status: "completed" }),
      ).toEqual({ ok: true, idempotent: true });

      // Reprint after completed requires confirmReprint: true
      const reprintBlocked = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: ricoh1.id,
        confirmReprint: false,
      });
      expect(reprintBlocked.ok).toBe(false);

      const reprintAllowed = await createPrintDispatch(db, {
        orderId: order.id,
        jobId: job1.id,
        printerId: ricoh1.id,
        pageRange: "5-8",
        confirmReprint: true,
      });
      expect(reprintAllowed.ok).toBe(true);

      // 7. Stale printing recovery transitions job2 to `unknown` (NOT `failed`)
      await db
        .update(printDispatches)
        .set({ claimedAt: new Date(Date.now() - 5 * 60 * 1000) })
        .where(eq(printDispatches.id, d2.dispatch.id));

      const recoveredCount = await recoverStalePrintDispatches(db);
      expect(recoveredCount).toBe(1);

      // Lease check MUST fail (409) once recovered to unknown so agent won't launch Sumatra
      const leaseAfterStale = await renewPrintDispatchLease(db, d2.dispatch.id);
      expect(leaseAfterStale.ok).toBe(false);
      if (!leaseAfterStale.ok) {
        expect(leaseAfterStale.statusCode).toBe(409);
      }

      const qAfterRecover = await getCounterQueue(db);
      const qJob2 = qAfterRecover.activeOrders
        .find((o) => o.id === order.id)
        ?.jobs.find((j) => j.id === job2.id);
      expect(qJob2?.latestDispatch?.status).toBe("unknown");

      // 8. Cancelling order atomically cancels pending dispatches
      const cancelOrderRes = await applyOperatorOrderAction(db, order.id, {
        action: "cancel",
      });
      expect(cancelOrderRes.ok).toBe(true);
      if (reprintAllowed.ok) {
        const [reprintRow] = await db
          .select()
          .from(printDispatches)
          .where(eq(printDispatches.id, reprintAllowed.dispatch.id))
          .limit(1);
        expect(reprintRow?.status).toBe("cancelled");
      }

      // 9. Owner synthetic 2-page duplex calibration test print works end-to-end
      const testRes = await createTestPrintDispatch(db, {
        printerId: ricoh1.id,
        sides: "duplex",
        paperOrientation: "portrait",
      });
      expect(testRes.ok).toBe(true);
      const claimedTestRes = await claimNextPrintDispatch(
        db,
        "https://shop.example.com/api/print-agent/claim",
        { busyPrinters: [] },
      );
      expect(claimedTestRes.ok).toBe(true);
      if (!claimedTestRes.ok) return;
      expect(claimedTestRes.dispatch?.kind).toBe("test");
      expect(claimedTestRes.dispatch?.downloadUrl).toBeNull();
      expect(claimedTestRes.dispatch?.sumatraSettings).toBe(
        "duplexlong,monochrome,portrait,paper=A4,fit",
      );

      expect(isAgentOnline(new Date(Date.now() - 120_000))).toBe(false);
      expect(isAgentOnline(new Date())).toBe(true);
    } finally {
      if (prevEnvToken === undefined) {
        delete process.env.PRINT_AGENT_TOKEN;
      } else {
        process.env.PRINT_AGENT_TOKEN = prevEnvToken;
      }
      await client.close();
    }
  });
});
