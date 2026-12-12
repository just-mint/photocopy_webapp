import { describe, expect, it } from "vitest";
import {
  PICKUP_CODE_ALPHABET,
  formatPickupCode,
  getBusinessDateVietnam,
  getDayLetter,
} from "@/domain/pickup-code";

describe("pickup-code", () => {
  it("computes Vietnam UTC+7 business date across midnight boundary", () => {
    // 2026-12-04 17:30 UTC == 2026-12-05 00:30 UTC+7
    const utcEvening = new Date("2026-12-04T17:30:00Z");
    expect(getBusinessDateVietnam(utcEvening)).toBe("2026-12-05");

    // 2026-12-04 16:59 UTC == 2026-12-04 23:59 UTC+7
    const utcBeforeMidnight = new Date("2026-12-04T16:59:00Z");
    expect(getBusinessDateVietnam(utcBeforeMidnight)).toBe("2026-12-04");
  });

  it("rotates day letter deterministically and never uses I, O, L", () => {
    expect(PICKUP_CODE_ALPHABET).not.toContain("I");
    expect(PICKUP_CODE_ALPHABET).not.toContain("O");
    expect(PICKUP_CODE_ALPHABET).not.toContain("L");

    const day1 = getDayLetter("2026-12-04");
    const day2 = getDayLetter("2026-12-05");
    const day3 = getDayLetter("2026-12-06");
    expect(day1).not.toBe(day2);
    expect(day2).not.toBe(day3);
    expect(getDayLetter("2026-12-04")).toBe(day1);
  });

  it("formats 2-digit and 3-digit pickup codes cleanly", () => {
    expect(formatPickupCode("A", 1)).toBe("#A01");
    expect(formatPickupCode("A", 9)).toBe("#A09");
    expect(formatPickupCode("A", 99)).toBe("#A99");
    expect(formatPickupCode("A", 100)).toBe("#A100");
    expect(() => formatPickupCode("A", 0)).toThrow();
  });
});
