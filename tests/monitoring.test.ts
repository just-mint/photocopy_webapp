import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as healthGet } from "@/app/api/health/route";
import * as dbModule from "@/db";
import { onRequestError } from "@/instrumentation";
import { recordFailure } from "@/server/monitoring";

describe("Privacy-preserving failure monitoring", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("emits sanitized JSON categories without leaking customer phone or error message", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    recordFailure("orders", new TypeError("0901234567 secret payload"));
    recordFailure("cleanup");

    expect(errSpy).toHaveBeenCalledTimes(2);
    const firstRaw = String(errSpy.mock.calls[0]?.[0] ?? "");
    const secondRaw = String(errSpy.mock.calls[1]?.[0] ?? "");

    expect(firstRaw).not.toContain("0901234567");
    expect(firstRaw).not.toContain("secret");

    expect(JSON.parse(firstRaw)).toMatchObject({
      event: "shop.failure",
      area: "orders",
      category: "type",
    });
    expect(JSON.parse(secondRaw)).toMatchObject({
      event: "shop.failure",
      area: "cleanup",
      category: "unexpected",
    });
  });

  it("maps instrumentation request paths to api and page areas", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    onRequestError(new RangeError("bad range"), { path: "/api/orders" });
    onRequestError(new SyntaxError("bad json"), { path: "/tai-nha" });

    expect(JSON.parse(String(errSpy.mock.calls[0]?.[0] ?? ""))).toMatchObject({
      event: "shop.failure",
      area: "api",
      category: "range",
    });
    expect(JSON.parse(String(errSpy.mock.calls[1]?.[0] ?? ""))).toMatchObject({
      event: "shop.failure",
      area: "page",
      category: "syntax",
    });
  });

  it("masks database healthcheck errors and records a health failure", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(dbModule, "getReadyDb").mockRejectedValueOnce(
      new Error("postgres://user:supersecret@db.internal:5432"),
    );

    const res = await healthGet();
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Database healthcheck failed.");
    expect(JSON.stringify(body)).not.toContain("supersecret");

    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = String(errSpy.mock.calls[0]?.[0] ?? "");
    expect(logged).not.toContain("supersecret");
    expect(JSON.parse(logged)).toMatchObject({
      event: "shop.failure",
      area: "health",
      category: "unexpected",
    });
  });
});
