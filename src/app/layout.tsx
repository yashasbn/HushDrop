import type { Metadata } from "next";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "HushDrop | A quieter way to share",
  description: "A one-time secret sharing application in development.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <header className="site-header">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">h</span>
              HushDrop<span className="brand-dot">.</span>
            </div>
            <span className="status"><span aria-hidden="true" /> In development</span>
          </header>
          {children}
          <footer>
            <span>HushDrop <span aria-hidden="true">✳</span> A work in progress.</span>
            <span>Not approved for enterprise credentials.</span>
          </footer>
        </div>
      </body>
    </html>
  );
}
