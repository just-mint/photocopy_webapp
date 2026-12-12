import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { inspectOfficeBuffer } from "@/domain/office-metadata";

function buildTestZip(
  files: Array<{ name: string; content: string; deflate?: boolean }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(encoder.encode(file.name));
    const rawBytes = Buffer.from(encoder.encode(file.content));
    const method = file.deflate ? 8 : 0;
    const payload = file.deflate ? deflateRawSync(rawBytes) : rawBytes;

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(rawBytes.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);

    localParts.push(local, payload);

    const cd = Buffer.alloc(46 + nameBytes.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(rawBytes.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBytes.copy(cd, 46);

    cdParts.push(cd);
    offset += local.length + payload.length;
  }

  const cdBuffer = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, cdBuffer, eocd]));
}

describe("inspectOfficeBuffer", () => {
  it("extracts exact slide count and landscape orientation from .pptx presentation.xml", async () => {
    const sldIds = Array.from(
      { length: 12 },
      (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`,
    ).join("");
    const presXml = `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`;

    const zipBytes = buildTestZip([
      { name: "ppt/presentation.xml", content: presXml, deflate: true },
    ]);

    const res = await inspectOfficeBuffer(zipBytes, "Bai_giang.PPTX");
    expect(res).toEqual({
      ext: ".pptx",
      pageCount: 12,
      isSlideDeck: true,
      orientation: "landscape",
      unitLabel: "slide",
    });
  });

  it("falls back to counting ppt/slides/slide*.xml when presentation.xml is absent", async () => {
    const zipBytes = buildTestZip([
      { name: "ppt/slides/slide1.xml", content: "<p:sld/>", deflate: false },
      { name: "ppt/slides/slide2.xml", content: "<p:sld/>", deflate: true },
      { name: "ppt/slides/slide3.xml", content: "<p:sld/>", deflate: false },
      { name: "ppt/slides/slide4.xml", content: "<p:sld/>", deflate: true },
      { name: "ppt/slides/slide5.xml", content: "<p:sld/>", deflate: false },
    ]);

    const res = await inspectOfficeBuffer(zipBytes, "slides.pptx");
    expect(res.pageCount).toBe(5);
    expect(res.isSlideDeck).toBe(true);
    expect(res.unitLabel).toBe("slide");
  });

  it("extracts deflated <Pages> metadata from .docx docProps/app.xml", async () => {
    const appXml = `<Properties><Template>Normal.dotm</Template><Pages>24</Pages></Properties>`;
    const zipBytes = buildTestZip([
      { name: "docProps/app.xml", content: appXml, deflate: true },
    ]);

    const res = await inspectOfficeBuffer(zipBytes, "Bao_cao.docx");
    expect(res).toEqual({
      ext: ".docx",
      pageCount: 24,
      isSlideDeck: false,
      orientation: "unknown",
      unitLabel: "trang",
    });
  });

  it("returns null for Google-Docs-style .docx without docProps/app.xml and zero page breaks", async () => {
    const docXml = `<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>`;
    const zipBytes = buildTestZip([
      { name: "word/document.xml", content: docXml, deflate: true },
    ]);

    const res = await inspectOfficeBuffer(zipBytes, "gdocs_export.docx");
    expect(res.pageCount).toBeNull();
    expect(res.unitLabel).toBe("trang");
  });

  it("counts 1 + <w:lastRenderedPageBreak/> when app.xml is missing but breaks exist", async () => {
    const docXml = `<w:document><w:body><w:p><w:r><w:lastRenderedPageBreak/></w:r></w:p><w:p><w:r><w:lastRenderedPageBreak/></w:r></w:p><w:p><w:r><w:lastRenderedPageBreak/></w:r></w:p></w:body></w:document>`;
    const zipBytes = buildTestZip([
      { name: "word/document.xml", content: docXml, deflate: true },
    ]);

    const res = await inspectOfficeBuffer(zipBytes, "rendered.docx");
    expect(res.pageCount).toBe(4);
  });

  it("handles .xlsx and corrupted random bytes gracefully without throwing", async () => {
    const xlsxBytes = buildTestZip([
      { name: "xl/workbook.xml", content: "<workbook/>", deflate: true },
    ]);
    const xlsxRes = await inspectOfficeBuffer(xlsxBytes, "so_lieu.xlsx");
    expect(xlsxRes.pageCount).toBeNull();
    expect(xlsxRes.ext).toBe(".xlsx");

    const garbage = new Uint8Array([1, 2, 3, 4, 5, 99, 255]);
    const brokenRes = await inspectOfficeBuffer(garbage, "broken.docx");
    expect(brokenRes.pageCount).toBeNull();
    expect(brokenRes.ext).toBe(".docx");
  });
});
