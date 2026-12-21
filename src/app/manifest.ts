import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Photocopy 115 — Đặt in & Theo dõi đơn",
    short_name: "Photocopy 115",
    description:
      "Gửi file in trực tiếp hoặc từ xa, xem trước 3D và nhận thông báo ngay khi in xong.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#FFF3D9",
    theme_color: "#B9231B",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
