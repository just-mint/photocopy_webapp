import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import {
  convertOfficeBufferToPdf,
  getOfficeConverterConfig,
  isOfficeConverterConfigured,
} from "@/server/office-converter";

describe("Office-to-PDF Gotenberg converter client", () => {
  const prevUrl = process.env.OFFICE_CONVERTER_URL;
  const prevBearer = process.env.OFFICE_CONVERTER_BEARER_TOKEN;
  const prevBasic = process.env.OFFICE_CONVERTER_BASIC_AUTH;

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.OFFICE_CONVERTER_URL;
    else process.env.OFFICE_CONVERTER_URL = prevUrl;

    if (prevBearer === undefined) delete process.env.OFFICE_CONVERTER_BEARER_TOKEN;
    else process.env.OFFICE_CONVERTER_BEARER_TOKEN = prevBearer;

    if (prevBasic === undefined) delete process.env.OFFICE_CONVERTER_BASIC_AUTH;
    else process.env.OFFICE_CONVERTER_BASIC_AUTH = prevBasic;
  });

  it("returns not_configured when OFFICE_CONVERTER_URL is unset", async () => {
    delete process.env.OFFICE_CONVERTER_URL;
    expect(isOfficeConverterConfigured()).toBe(false);

    const res = await convertOfficeBufferToPdf(
      new Uint8Array([1, 2, 3, 4]),
      "tai_lieu.docx",
    );
    expect(res).toEqual({ ok: false, reason: "not_configured" });
  });

  it("rejects non-office extensions without calling Gotenberg", async () => {
    const res = await convertOfficeBufferToPdf(
      new Uint8Array([1, 2, 3]),
      "photo.png",
      { converterUrl: "http://127.0.0.1:3100" },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("unsupported");
    }
  });

  it("posts multipart FormData with auth headers to Gotenberg and parses exact pageCount", async () => {
    process.env.OFFICE_CONVERTER_BASIC_AUTH = "shop:secret";
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    doc.addPage([595, 842]);
    doc.addPage([595, 842]);
    const pdfBytes = await doc.save();

    let capturedUrl = "";
    let capturedAuth = "";
    let capturedFileName = "";
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers.Authorization ?? "";
      const form = init?.body as FormData;
      const uploaded = form.get("files") as File | null;
      capturedFileName = uploaded?.name ?? "";
      return new Response(new Uint8Array(pdfBytes), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      });
    };

    const config = getOfficeConverterConfig("https://gotenberg.example.com/");
    expect(config?.baseUrl).toBe("https://gotenberg.example.com");

    const res = await convertOfficeBufferToPdf(
      new Uint8Array([80, 75, 3, 4]),
      "Đề thi cuối kỳ.docx",
      {
        converterUrl: "https://gotenberg.example.com/",
        fetchImpl: mockFetch,
      },
    );

    expect(capturedUrl).toBe(
      "https://gotenberg.example.com/forms/libreoffice/convert",
    );
    expect(capturedAuth).toBe(
      `Basic ${Buffer.from("shop:secret", "utf8").toString("base64")}`,
    );
    expect(capturedFileName).toBe("De_thi_cuoi_ky.docx");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.pageCount).toBe(3);
      expect(res.pdfBytes.byteLength).toBe(pdfBytes.byteLength);
    }
  });

  it("returns failed cleanly on HTTP 500 or non-PDF response without throwing", async () => {
    const httpErrFetch: typeof fetch = async () =>
      new Response("LibreOffice crashed", { status: 500 });

    const errRes = await convertOfficeBufferToPdf(
      new Uint8Array([80, 75, 3, 4]),
      "bao_cao.xlsx",
      { converterUrl: "http://127.0.0.1:3100", fetchImpl: httpErrFetch },
    );
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.reason).toBe("failed");
      expect(errRes.error).toContain("500");
    }

    const garbageFetch: typeof fetch = async () =>
      new Response("not actually a pdf file even though > 64 bytes".repeat(4), {
        status: 200,
      });

    const badPdfRes = await convertOfficeBufferToPdf(
      new Uint8Array([80, 75, 3, 4]),
      "slide.pptx",
      { converterUrl: "http://127.0.0.1:3100", fetchImpl: garbageFetch },
    );
    expect(badPdfRes.ok).toBe(false);
    if (!badPdfRes.ok) {
      expect(badPdfRes.reason).toBe("failed");
    }
  });
});
