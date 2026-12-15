export const PICKUP_CODE_ALPHABET = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "K",
  "M",
  "N",
  "P",
] as const;

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the YYYY-MM-DD business date in Asia/Ho_Chi_Minh (UTC+7).
 */
export function getBusinessDateVietnam(now: Date = new Date()): string {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
}

export function vietnamDayBounds(date = getBusinessDateVietnam()) {
  const start = new Date(Date.parse(date + "T00:00:00Z") - VIETNAM_OFFSET_MS);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/**
 * Deterministically maps a YYYY-MM-DD business date to a letter in the
 * 12-letter unambiguous alphabet so consecutive days never share a prefix.
 */
export function getDayLetter(businessDateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(businessDateIso);
  if (!match) {
    throw new Error(`Invalid ISO business date: "${businessDateIso}"`);
  }
  const utcMidnightMs = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  const daysSinceEpoch = Math.floor(utcMidnightMs / DAY_MS);
  const len = PICKUP_CODE_ALPHABET.length;
  const index = ((daysSinceEpoch % len) + len) % len;
  return PICKUP_CODE_ALPHABET[index];
}

export function formatPickupCode(dayLetter: string, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error("Pickup code sequence must be a positive integer.");
  }
  const padded = sequence < 100 ? String(sequence).padStart(2, "0") : String(sequence);
  return `#${dayLetter}${padded}`;
}
