import crypto from "node:crypto";

const SCRYPT_PREFIX = "scrypt";
const KEY_LENGTH = 64;

export function hashPin(pin: string): string {
  const normalized = pin.trim();
  if (!normalized) {
    throw new Error("PIN cannot be empty.");
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(normalized, salt, KEY_LENGTH).toString("hex");
  return `${SCRYPT_PREFIX}$${salt}$${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const normalized = pin.trim();
  if (!normalized || !storedHash) {
    return false;
  }

  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== SCRYPT_PREFIX) {
    return false;
  }

  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const derivedBuf = crypto.scryptSync(normalized, salt, expectedBuf.length);
  if (derivedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}
