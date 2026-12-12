import { describe, expect, it } from "vitest";
import {
  classifyFile,
  normalizeVietnamPhone,
  sanitizeFilename,
} from "@/domain/files";
import {
  buildVietQrPayload,
  crc16CcittFalse,
  formatTransferMemo,
} from "@/domain/vietqr";

describe("File classification & phone normalization", () => {
  it("accepts allowed formats case-insensitively and rejects unsafe formats", () => {
    expect(classifyFile("Luan_Van.PDF")).toMatchObject({
      allowed: true,
      jobKind: "pdf",
      contentType: "application/pdf",
    });
    expect(classifyFile("hop_dong.Docx")).toMatchObject({
      allowed: true,
      jobKind: "office",
    });
    expect(classifyFile("Bai_Giang_Chuong_1.PPTX")).toMatchObject({
      allowed: true,
      jobKind: "office",
      contentType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    expect(classifyFile("bang_tinh.xlsx")).toMatchObject({
      allowed: true,
      jobKind: "office",
    });
    expect(classifyFile("cccd.HEIC")).toMatchObject({
      allowed: true,
      jobKind: "image_bundle",
    });
    expect(classifyFile("scan.jpg")).toMatchObject({
      allowed: true,
      jobKind: "image_bundle",
    });

    expect(classifyFile("malware.exe").allowed).toBe(false);
    expect(classifyFile("archive.zip").allowed).toBe(false);
    expect(classifyFile("notes.txt").allowed).toBe(false);
    expect(classifyFile("noextension").allowed).toBe(false);
  });

  it("sanitizes Vietnamese filenames cleanly", () => {
    expect(sanitizeFilename("C:\\fakepath\\Đề thi Toán 12.pdf")).toBe(
      "De_thi_Toan_12.pdf",
    );
  });

  it("normalizes 10-digit Vietnamese phone numbers", () => {
    expect(normalizeVietnamPhone("0901 234 567")).toBe("0901234567");
    expect(normalizeVietnamPhone("098.765.4321")).toBe("0987654321");
    expect(normalizeVietnamPhone("1234567890")).toBeNull();
    expect(normalizeVietnamPhone("090123456")).toBeNull();
  });
});

describe("VietQR EMVCo payload", () => {
  it("builds valid NAPAS 247 TLV payload with CRC-16 checksum", () => {
    const memo = formatTransferMemo("#A12");
    expect(memo).toBe("IN A12");

    const payload = buildVietQrPayload({
      bankBin: "970436",
      bankAccountNo: "0123456789",
      amountVnd: 55000,
      description: memo,
    });

    expect(payload).toContain("A000000727");
    expect(payload).toContain("QRIBFTTA");
    expect(payload).toContain("5303704");
    expect(payload).toContain("540555000");
    expect(payload).toContain("5802VN");
    expect(payload).toContain("IN A12");

    const bodyWithoutCrc = payload.slice(0, -4);
    const crc = payload.slice(-4);
    expect(crc).toMatch(/^[0-9A-F]{4}$/);
    expect(crc16CcittFalse(bodyWithoutCrc)).toBe(crc);

    expect(
      buildVietQrPayload({
        bankBin: "",
        bankAccountNo: "123",
        amountVnd: 10000,
        description: "IN A01",
      }),
    ).toBe("");
  });
});
