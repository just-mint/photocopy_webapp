declare module "heic-convert" {
  interface HeicConvertOptions {
    buffer: Buffer | Uint8Array;
    format: "JPEG" | "PNG";
    quality?: number;
  }

  function heicConvert(options: HeicConvertOptions): Promise<Buffer>;
  export = heicConvert;
}
