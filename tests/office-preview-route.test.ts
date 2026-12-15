import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/office/preview-pdf/route";
import * as converter from "@/server/office-converter";

it("falls back to the original on Vercel when a small document expands past the preview budget", async () => {
  vi.stubEnv("VERCEL", "1");
  vi.spyOn(converter, "isOfficeConverterConfigured").mockReturnValue(true);
  vi.spyOn(converter, "convertOfficeBufferToPdf").mockResolvedValue({
    ok: true, pageCount: 2, pdfBytes: new Uint8Array(5 * 1024 * 1024),
  });
  try {
    const request = new NextRequest("http://localhost/api/office/preview-pdf", {
      method: "POST", body: "sample", headers: { "X-Filename": "small.docx" },
    });
    const response = await POST(request);
    expect(response.status).toBe(413);
    expect((await response.json()).error).toContain("tệp gốc");
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
