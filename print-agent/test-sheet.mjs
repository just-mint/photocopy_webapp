import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

function toAsciiSafe(input) {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .replace(/[^\x20-\x7E]/g, " ");
}

/**
 * Generates a 1-page (simplex) or 2-page (duplex calibration) test PDF locally.
 * Top arrows make it immediately obvious whether duplex long/short edge flipped correctly.
 */
export async function generateCalibrationTestPdf(dispatch) {
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  const isLandscape = dispatch.paperOrientation === "landscape";
  const pageWidth = isLandscape ? 841.89 : 595.28;
  const pageHeight = isLandscape ? 595.28 : 841.89;
  const pageCount = dispatch.sides === "duplex" ? 2 : 1;
  const timestamp = new Date().toISOString().replace("T", " ").slice(0, 19);

  for (let i = 1; i <= pageCount; i++) {
    const page = doc.addPage([pageWidth, pageHeight]);

    // Outer border
    page.drawRectangle({
      x: 36,
      y: 36,
      width: pageWidth - 72,
      height: pageHeight - 72,
      borderColor: rgb(0.15, 0.15, 0.15),
      borderWidth: 2,
    });

    // Top orientation bar
    page.drawRectangle({
      x: 36,
      y: pageHeight - 96,
      width: pageWidth - 72,
      height: 60,
      color: rgb(0.12, 0.12, 0.12),
    });

    page.drawText("^ ^ ^   DAU TRANG (TOP EDGE)   ^ ^ ^", {
      x: 72,
      y: pageHeight - 74,
      size: 20,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    // Huge page indicator
    const title =
      i === 1 ? "TRANG 1 - MAT TRUOC (FRONT)" : "TRANG 2 - MAT SAU (BACK)";
    page.drawText(title, {
      x: 64,
      y: pageHeight - 170,
      size: 24,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });

    // Details
    const lines = [
      "PHOTOCOPY 115 - TEST IN TRUC TIEP & CAN DAO MAT",
      `May in: ${toAsciiSafe(dispatch.printerDisplayName)} (${toAsciiSafe(dispatch.printerName)})`,
      `Che do: ${dispatch.sides === "duplex" ? "IN 2 MAT" : "IN 1 MAT"} | Canh lat: ${dispatch.duplexEdge === "short" ? "CANH NGAN (duplexshort)" : "CANH DAI (duplexlong)"}`,
      `Tham so SumatraPDF: ${toAsciiSafe(dispatch.sumatraSettings)}`,
      `Thoi gian: ${timestamp}`,
      "",
      i === 1
        ? "Huong dan kiem tra: Lat to giay sang mat sau nhu lat trang sach."
        : "Neu dong DAU TRANG (TOP EDGE) o mat sau bi lon nguoc xuong duoi,",
      i === 1
        ? "Ca 2 mat phai cung chieu DAU TRANG (TOP EDGE) o phia tren."
        : "hay doi Canh lat trong /counter/settings#printers (Canh dai <-> Canh ngan).",
    ];

    let y = pageHeight - 230;
    for (const line of lines) {
      page.drawText(line, {
        x: 64,
        y,
        size: 13,
        font: fontRegular,
        color: rgb(0.2, 0.2, 0.2),
      });
      y -= 24;
    }

    // Bottom edge marker
    page.drawText("v v v   CHAN TRANG (BOTTOM EDGE)   v v v", {
      x: 72,
      y: 56,
      size: 14,
      font: fontBold,
      color: rgb(0.35, 0.35, 0.35),
    });
  }

  return doc.save();
}
