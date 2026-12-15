import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { POST as presign } from "@/app/api/uploads/presign/route";
import { POST as submit } from "@/app/api/orders/route";
import * as database from "@/db";
import * as files from "@/storage";

it("presigns 30 images plus a PDF and masks a transient server failure", async () => {
  const { db, client } = await database.createInMemoryTestDb();
  const ready = vi.spyOn(database, "getReadyDb").mockResolvedValue({ db, adapter: "pglite" });
  const storage = new files.LocalFileStorage();
  vi.spyOn(files, "getFileStorage").mockReturnValue({ storage, adapter: "local" });
  vi.stubEnv("VERCEL", "0");
  try {
    const images = Array.from({ length: 30 }, (_, i) => ({
      filename: `photo-${i}.png`, sizeBytes: 100,
    }));
    const res = await presign(new NextRequest("http://localhost/api/uploads/presign", {
      method: "POST",
      body: JSON.stringify({ files: [...images, { filename: "notes.pdf", sizeBytes: 100 }] }),
    }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.targets).toHaveLength(31);
    expect(data.uploadProof).toBeTruthy();

    ready.mockRejectedValueOnce(new Error("internal database message"));
    const failure = await submit(new NextRequest("http://localhost/api/orders", {
      method: "POST", body: "{}",
    }));
    expect(failure.status).toBe(503);
    expect(await failure.text()).not.toContain("internal database message");
  } finally {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await client.close();
  }
});
