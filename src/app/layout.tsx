import type { Metadata } from "next";
import { Be_Vietnam_Pro, JetBrains_Mono, Silkscreen } from "next/font/google";
import "./globals.css";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const silkscreen = Silkscreen({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-pixel",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Photocopy 115 — Gửi file in & Theo dõi đơn",
  description:
    "Hệ thống nhận file in từ xa, quét mã QR tại quầy và quản lý hàng đợi cho tiệm Photocopy 115.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${jetbrainsMono.variable} ${silkscreen.variable}`}
    >
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
