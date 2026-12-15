import crypto from "node:crypto";
import type { AppDatabase } from "@/db/bootstrap";
import { uploadBatches } from "@/db/schema";

export class OrderInputError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function hashBatchKeys(keys: string[]) {
  return crypto.createHash("sha256").update(JSON.stringify(keys)).digest("hex");
}

export function batchCredentials(proof: string, accountId: string | null) {
  const proofHash = crypto.createHash("sha256")
    .update(JSON.stringify([proof, accountId]))
    .digest("hex");
  const rawToken = crypto.createHash("sha256")
    .update("print-order:" + proof)
    .digest("hex")
    .slice(0, 48);
  return { proofHash, rawToken };
}

// Keep the proof valid for an hour, including retries after a lost response.
export async function issueUploadBatch(
  db: AppDatabase,
  storageKeys: string[],
  accountId: string | null,
) {
  const proof = crypto.randomBytes(32).toString("hex");
  await db.insert(uploadBatches).values({
    batchHash: hashBatchKeys(storageKeys),
    proofHash: batchCredentials(proof, accountId).proofHash,
    storageKeys,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  return proof;
}
