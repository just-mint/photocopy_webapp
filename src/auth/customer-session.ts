export const CUSTOMER_SESSION_COOKIE_NAME = "customer_session";
export const CUSTOMER_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

interface CustomerSessionPayload {
  role: "customer";
  sub: string;
  iat: number;
  exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + "=".repeat(padLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signCustomerSessionToken(
  accountId: string,
  secret: string,
  nowMs: number = Date.now(),
  maxAgeSeconds: number = CUSTOMER_SESSION_MAX_AGE_SECONDS,
): Promise<string> {
  const iat = Math.floor(nowMs / 1000);
  const payload: CustomerSessionPayload = {
    role: "customer",
    sub: accountId,
    iat,
    exp: iat + maxAgeSeconds,
  };
  const encoder = new TextEncoder();
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payloadB64),
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyCustomerSessionToken(
  token: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): Promise<{ valid: boolean; accountId?: string; exp?: number }> {
  if (!token) {
    return { valid: false };
  }
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0 || dotIndex === token.length - 1) {
    return { valid: false };
  }

  const payloadB64 = token.slice(0, dotIndex);
  const sigB64 = token.slice(dotIndex + 1);

  try {
    const key = await importHmacKey(secret);
    const encoder = new TextEncoder();
    const sigBytes = fromBase64Url(sigB64);
    const sigCopy = new Uint8Array(sigBytes.length);
    sigCopy.set(sigBytes);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      sigCopy,
      encoder.encode(payloadB64),
    );
    if (!ok) {
      return { valid: false };
    }

    const decodedBytes = fromBase64Url(payloadB64);
    const decodedJson = new TextDecoder().decode(decodedBytes);
    const parsed = JSON.parse(decodedJson) as Partial<CustomerSessionPayload>;
    const nowSeconds = Math.floor(nowMs / 1000);

    if (
      parsed.role !== "customer" ||
      typeof parsed.sub !== "string" ||
      !parsed.sub ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowSeconds
    ) {
      return { valid: false };
    }

    return { valid: true, accountId: parsed.sub, exp: parsed.exp };
  } catch {
    return { valid: false };
  }
}
