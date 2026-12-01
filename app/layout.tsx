import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glowleaf Creator Outreach",
  description: "Upload a creator roster, negotiate fees within approved limits, and get one summary.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="logo">Glowleaf</Link>
          <span className="sub">Creator outreach agent</span>
        </header>
        <main className="wrap">{children}</main>
      </body>
    </html>
  );
}
