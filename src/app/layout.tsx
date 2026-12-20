import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HushDrop | A quieter way to share",
  description: "A one-time secret sharing application in development.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
