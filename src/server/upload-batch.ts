import crypto from "node:crypto";
import { getSessionSecret } from "@/auth/token-edge";

// The signed batch is the guest's proof of possession. Signed-in submissions
// also require the same account that requested the upload URLs.
export function signUploadBatch(keys: string[], accountId: string | null): string {
  return crypto.createHmac("sha256", getSessionSecret())
    .update(JSON.stringify(["print-uploads", accountId, keys]))
    .digest("hex");
}

export function verifyUploadBatch(
  keys: string[],
  accountId: string | null,
  proof: unknown,
) {
  const expected = signUploadBatch(keys, accountId);
  if (
    typeof proof !== "string" ||
    !/^[a-f0-9]{64}$/.test(proof) ||
    !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(proof))
  ) {
    throw new Error("Phiên tải tệp không hợp lệ. Vui lòng tải lại tệp.");
  }

  // Derive a repeatable cookie token without storing its plaintext in orders.
  const rawToken = crypto.createHmac("sha256", getSessionSecret())
    .update("print-order:" + proof)
    .digest("hex")
    .slice(0, 48);
  const uploadBatchHash = crypto.createHash("sha256")
    .update(JSON.stringify(keys))
    .digest("hex");
  return { rawToken, uploadBatchHash };
}
