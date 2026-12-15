import fs from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { signLocalStorageParams } from "./local-signing";

export type StorageAdapterKind = "r2" | "local";

export interface UploadTarget {
  key: string;
  uploadUrl: string;
  method: "PUT";
}

export interface FileStorage {
  createUploadTarget(
    key: string,
    contentType: string,
    expiresInSeconds?: number,
  ): Promise<UploadTarget>;
  getReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  putObject(key: string, body: Uint8Array, contentType: string): Promise<void>;
  getObject(key: string): Promise<Uint8Array>;
  exists(key: string): Promise<boolean>;
  deleteObjects(keys: string[]): Promise<void>;
}

function encodeStorageKeyPath(key: string): string {
  return key
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}

export class LocalFileStorage implements FileStorage {
  private readonly resolvedBaseDir: string;

  constructor(baseDir: string = path.join(process.cwd(), ".data", "uploads")) {
    this.resolvedBaseDir = path.resolve(baseDir);
  }

  private resolveSafePath(key: string): string {
    const cleaned = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..")) {
      throw new Error(`Unsafe storage key: "${key}"`);
    }
    const target = path.resolve(this.resolvedBaseDir, cleaned);
    const baseWithSep = this.resolvedBaseDir.endsWith(path.sep)
      ? this.resolvedBaseDir
      : `${this.resolvedBaseDir}${path.sep}`;
    if (target !== this.resolvedBaseDir && !target.startsWith(baseWithSep)) {
      throw new Error(`Storage key escapes base directory: "${key}"`);
    }
    return target;
  }

  async createUploadTarget(
    key: string,
    _contentType?: string,
    expiresInSeconds: number = 900,
  ): Promise<UploadTarget> {
    this.resolveSafePath(key);
    const normalizedKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
    const { exp, sig } = signLocalStorageParams(
      normalizedKey,
      "put",
      expiresInSeconds,
    );
    return {
      key: normalizedKey,
      uploadUrl: `/api/storage/local/${encodeStorageKeyPath(normalizedKey)}?op=put&exp=${exp}&sig=${sig}`,
      method: "PUT",
    };
  }

  async getReadUrl(
    key: string,
    expiresInSeconds: number = 900,
  ): Promise<string> {
    this.resolveSafePath(key);
    const normalizedKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
    const { exp, sig } = signLocalStorageParams(
      normalizedKey,
      "get",
      expiresInSeconds,
    );
    return `/api/storage/local/${encodeStorageKeyPath(normalizedKey)}?op=get&exp=${exp}&sig=${sig}`;
  }

  async putObject(
    key: string,
    body: Uint8Array,
    _contentType?: string,
  ): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, body);
  }

  async getObject(key: string): Promise<Uint8Array> {
    const filePath = this.resolveSafePath(key);
    const data = await fs.readFile(filePath);
    return new Uint8Array(data);
  }

  async exists(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    try {
      const stat = await fs.stat(filePath);
      return stat.isFile();
    } catch {
      return false;
    }
  }

  async deleteObjects(keys: string[]): Promise<void> {
    await Promise.all(
      keys.map(async (key) => {
        const filePath = this.resolveSafePath(key);
        await fs.rm(filePath, { force: true });
      }),
    );
  }
}

export class R2FileStorage implements FileStorage {
  private readonly client: S3Client;

  constructor(
    accountId: string,
    accessKeyId: string,
    secretAccessKey: string,
    private readonly bucket: string,
  ) {
    this.client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  async createUploadTarget(
    key: string,
    contentType: string,
    expiresInSeconds: number = 900,
  ): Promise<UploadTarget> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: expiresInSeconds,
    });
    return { key, uploadUrl, method: "PUT" };
  }

  async getReadUrl(
    key: string,
    expiresInSeconds: number = 900,
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  async putObject(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async getObject(key: string): Promise<Uint8Array> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!response.Body) {
      throw new Error(`Empty R2 object body for key "${key}"`);
    }
    return response.Body.transformToByteArray();
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async deleteObjects(keys: string[]): Promise<void> {
    for (let offset = 0; offset < keys.length; offset += 1000) {
      const batch = keys.slice(offset, offset + 1000);
      const result = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      // Leave the purge pending. Retrying already deleted keys is safe.
      if (result.Errors?.length) {
        throw new Error(`R2 failed to delete ${result.Errors.length} objects`);
      }
    }
  }
}

export function getFileStorage(): {
  storage: FileStorage;
  adapter: StorageAdapterKind;
} {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();

  if (accountId && accessKeyId && secretAccessKey && bucket) {
    return {
      storage: new R2FileStorage(accountId, accessKeyId, secretAccessKey, bucket),
      adapter: "r2",
    };
  }

  return {
    storage: new LocalFileStorage(),
    adapter: "local",
  };
}
