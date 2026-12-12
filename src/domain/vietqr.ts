export interface BankInfo {
  bin: string;
  shortName: string;
  name: string;
}

export const VIETNAM_BANKS: BankInfo[] = [
  { bin: "970436", shortName: "Vietcombank", name: "Ngân hàng TMCP Ngoại thương Việt Nam" },
  { bin: "970407", shortName: "Techcombank", name: "Ngân hàng TMCP Kỹ thương Việt Nam" },
  { bin: "970422", shortName: "MB Bank", name: "Ngân hàng TMCP Quân đội" },
  { bin: "970418", shortName: "BIDV", name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam" },
  { bin: "970415", shortName: "VietinBank", name: "Ngân hàng TMCP Công thương Việt Nam" },
  { bin: "970416", shortName: "ACB", name: "Ngân hàng TMCP Á Châu" },
  { bin: "970432", shortName: "VPBank", name: "Ngân hàng TMCP Việt Nam Thịnh Vượng" },
  { bin: "970423", shortName: "TPBank", name: "Ngân hàng TMCP Tiên Phong" },
  { bin: "970403", shortName: "Sacombank", name: "Ngân hàng TMCP Sài Gòn Thương Tín" },
  { bin: "970405", shortName: "Agribank", name: "Ngân hàng Nông nghiệp và PTNT Việt Nam" },
  { bin: "970448", shortName: "OCB", name: "Ngân hàng TMCP Phương Đông" },
  { bin: "970426", shortName: "MSB", name: "Ngân hàng TMCP Hàng Hải" },
  { bin: "970437", shortName: "HDBank", name: "Ngân hàng TMCP Phát triển TP.HCM" },
  { bin: "970441", shortName: "VIB", name: "Ngân hàng TMCP Quốc tế Việt Nam" },
];

export function findBankName(bin: string): string {
  const found = VIETNAM_BANKS.find((b) => b.bin === bin.trim());
  return found ? found.shortName : bin;
}

export function formatTransferMemo(pickupCode: string): string {
  const cleaned = pickupCode
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 20);
  return `IN ${cleaned}`.trim().slice(0, 25);
}

function tlv(tag: string, value: string): string {
  const length = String(value.length).padStart(2, "0");
  return `${tag}${length}${value}`;
}

export function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export interface VietQrParams {
  bankBin: string;
  bankAccountNo: string;
  amountVnd: number;
  description: string;
}

/**
 * Builds an EMVCo / NAPAS 247 VietQR payload string.
 * Returns an empty string when bank BIN or account number is missing.
 */
export function buildVietQrPayload(params: VietQrParams): string {
  const bankBin = params.bankBin.trim();
  const bankAccountNo = params.bankAccountNo.trim();
  if (!bankBin || !bankAccountNo) {
    return "";
  }

  const amount = Math.max(0, Math.round(params.amountVnd));
  const initiationMethod = amount > 0 ? "12" : "11";

  const beneficiary = tlv("00", bankBin) + tlv("01", bankAccountNo);
  const merchantAccountInfo =
    tlv("00", "A000000727") + tlv("01", beneficiary) + tlv("02", "QRIBFTTA");

  const sanitizedDesc = params.description
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, 25);

  const parts = [
    tlv("00", "01"),
    tlv("01", initiationMethod),
    tlv("38", merchantAccountInfo),
    tlv("53", "704"),
  ];

  if (amount > 0) {
    parts.push(tlv("54", String(amount)));
  }

  parts.push(tlv("58", "VN"));

  if (sanitizedDesc) {
    parts.push(tlv("62", tlv("08", sanitizedDesc)));
  }

  const bodyWithoutCrc = `${parts.join("")}6304`;
  const crc = crc16CcittFalse(bodyWithoutCrc);
  return `${bodyWithoutCrc}${crc}`;
}
