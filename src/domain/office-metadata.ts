export type OfficeOrientation = "portrait" | "landscape" | "unknown";

export interface OfficeInspectionResult {
  ext: ".docx" | ".pptx" | ".xlsx" | "other";
  pageCount: number | null;
  isSlideDeck: boolean;
  orientation: OfficeOrientation;
  unitLabel: "trang" | "slide";
}

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_XML_ENTRY_BYTES = 4 * 1024 * 1024;
const MAX_VALID_PAGES = 10000;

function detectOfficeExtension(
  filename: string,
): ".docx" | ".pptx" | ".xlsx" | "other" {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".pptx")) return ".pptx";
  if (lower.endsWith(".docx")) return ".docx";
  if (lower.endsWith(".xlsx")) return ".xlsx";
  return "other";
}

function defaultResult(
  ext: ".docx" | ".pptx" | ".xlsx" | "other",
): OfficeInspectionResult {
  return {
    ext,
    pageCount: null,
    isSlideDeck: ext === ".pptx",
    orientation: ext === ".pptx" ? "landscape" : "unknown",
    unitLabel: ext === ".pptx" ? "slide" : "trang",
  };
}

function clampPageCount(rawCount: number): number | null {
  if (!Number.isInteger(rawCount) || rawCount < 1) {
    return null;
  }
  return Math.min(rawCount, MAX_VALID_PAGES);
}

function parseZipCentralDirectory(bytes: Uint8Array): ZipEntry[] | null {
  if (bytes.byteLength < 22) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minScan = Math.max(0, bytes.byteLength - 65557);

  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minScan; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIGNATURE) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen <= bytes.byteLength) {
        eocdOffset = pos;
        break;
      }
    }
  }

  if (eocdOffset < 0) {
    return null;
  }

  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    cdOffset + cdSize > eocdOffset
  ) {
    return null;
  }

  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  while (cursor + 46 <= cdEnd) {
    if (view.getUint32(cursor, true) !== CD_SIGNATURE) {
      break;
    }

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > cdEnd) {
      break;
    }

    const name = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen),
    );
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor = nextCursor;
  }

  return entries;
}

async function readZipEntryText(
  bytes: Uint8Array,
  entry: ZipEntry,
): Promise<string | null> {
  if (
    entry.compressedSize > MAX_XML_ENTRY_BYTES ||
    entry.uncompressedSize > MAX_XML_ENTRY_BYTES
  ) {
    return null;
  }

  if (entry.localHeaderOffset + 30 > bytes.byteLength) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.localHeaderOffset, true) !== LOCAL_SIGNATURE) {
    return null;
  }

  const localNameLen = view.getUint16(entry.localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataStart < 0 || dataEnd > bytes.byteLength) {
    return null;
  }

  const rawSlice = bytes.subarray(dataStart, dataEnd);

  if (entry.compressionMethod === 0) {
    return new TextDecoder("utf-8").decode(rawSlice);
  }

  if (entry.compressionMethod === 8 && typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      const readPromise = new Response(ds.readable).arrayBuffer();
      const writePromise = (async () => {
        await writer.write(new Uint8Array(rawSlice));
        await writer.close();
      })();
      const [, outBuffer] = await Promise.all([writePromise, readPromise]);
      if (outBuffer.byteLength > MAX_XML_ENTRY_BYTES) {
        return null;
      }
      return new TextDecoder("utf-8").decode(outBuffer);
    } catch {
      return null;
    }
  }

  return null;
}

function parsePptxOrientation(presentationXml: string): OfficeOrientation {
  const sldSzMatch = /<p:sldSz\b[^>]*>/i.exec(presentationXml);
  if (!sldSzMatch) {
    return "landscape";
  }
  const tag = sldSzMatch[0];
  const cxMatch = /\bcx="(\d+)"/i.exec(tag);
  const cyMatch = /\bcy="(\d+)"/i.exec(tag);
  if (!cxMatch || !cyMatch) {
    return "landscape";
  }
  const cx = Number(cxMatch[1]);
  const cy = Number(cyMatch[1]);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) {
    return "landscape";
  }
  return cx >= cy ? "landscape" : "portrait";
}

function parsePptxSlideCountFromXml(presentationXml: string): number | null {
  const listMatch = /<p:sldIdLst\b[^>]*>([\s\S]*?)<\/p:sldIdLst>/i.exec(
    presentationXml,
  );
  if (!listMatch) {
    return null;
  }
  const matches = listMatch[1].match(/<p:sldId\b/gi);
  return matches ? clampPageCount(matches.length) : null;
}

function parseIntTag(xml: string, tagName: string): number | null {
  const regex = new RegExp(`<${tagName}\\b[^>]*>(\\d+)</${tagName}>`, "i");
  const match = regex.exec(xml);
  if (!match) {
    return null;
  }
  return clampPageCount(Number(match[1]));
}

/**
 * Inspects OOXML ZIP packages (.pptx / .docx / .xlsx) without external dependencies.
 * Never throws on malformed or encrypted files; falls back cleanly to pageCount = null.
 */
export async function inspectOfficeBuffer(
  bytes: Uint8Array,
  filename: string,
): Promise<OfficeInspectionResult> {
  const ext = detectOfficeExtension(filename);
  const base = defaultResult(ext);

  if (ext === "other" || ext === ".xlsx") {
    return base;
  }

  try {
    const entries = parseZipCentralDirectory(bytes);
    if (!entries || entries.length === 0) {
      return base;
    }

    const byLowerName = new Map<string, ZipEntry>();
    for (const entry of entries) {
      byLowerName.set(entry.name.toLowerCase(), entry);
    }

    if (ext === ".pptx") {
      let orientation: OfficeOrientation = "landscape";
      let pageCount: number | null = null;

      const presEntry = byLowerName.get("ppt/presentation.xml");
      if (presEntry) {
        const presXml = await readZipEntryText(bytes, presEntry);
        if (presXml) {
          orientation = parsePptxOrientation(presXml);
          pageCount = parsePptxSlideCountFromXml(presXml);
        }
      }

      if (pageCount === null) {
        const slideFilesCount = entries.filter((entry) =>
          /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name),
        ).length;
        pageCount = clampPageCount(slideFilesCount);
      }

      if (pageCount === null) {
        const appEntry = byLowerName.get("docprops/app.xml");
        if (appEntry) {
          const appXml = await readZipEntryText(bytes, appEntry);
          if (appXml) {
            pageCount = parseIntTag(appXml, "Slides");
          }
        }
      }

      return {
        ext: ".pptx",
        pageCount,
        isSlideDeck: true,
        orientation,
        unitLabel: "slide",
      };
    }

    if (ext === ".docx") {
      let pageCount: number | null = null;

      const appEntry = byLowerName.get("docprops/app.xml");
      if (appEntry) {
        const appXml = await readZipEntryText(bytes, appEntry);
        if (appXml) {
          pageCount = parseIntTag(appXml, "Pages");
        }
      }

      if (pageCount === null) {
        const docEntry = byLowerName.get("word/document.xml");
        if (docEntry) {
          const docXml = await readZipEntryText(bytes, docEntry);
          if (docXml) {
            const breaks = docXml.match(/<w:lastRenderedPageBreak\b/gi);
            if (breaks && breaks.length > 0) {
              pageCount = clampPageCount(1 + breaks.length);
            }
          }
        }
      }

      return {
        ext: ".docx",
        pageCount,
        isSlideDeck: false,
        orientation: "unknown",
        unitLabel: "trang",
      };
    }

    return base;
  } catch {
    return base;
  }
}
