import crypto from "node:crypto";
import { getSessionSecret } from "@/auth/token-edge";

export type LocalStorageOp = "put" | "get";

export function signLocalStorageParams(
  key: string,
  op: LocalStorageOp,
  expiresInSeconds: number = 900,
  nowMs: number = Date.now(),
): { exp: number; sig: string } {
  const exp = Math.floor(nowMs / 1000) + expiresInSeconds;
  const payload = `${op}:${key}:${exp}`;
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("hex");
  return { exp, sig };
}

export function verifyLocalStorageParams(
  key: string,
  op: LocalStorageOp,
  expParam: string | null,
  sigParam: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (!expParam || !sigParam) {
    return false;
  }
  const exp = Number(expParam);
  if (!Number.isInteger(exp) || exp <= Math.floor(nowMs / 1000)) {
    return false;
  }
  const payload = `${op}:${key}:${exp}`;
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedSig, "utf8");
  const actualBuf = Buffer.from(sigParam, "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
