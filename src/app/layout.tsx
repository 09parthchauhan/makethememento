import type { Metadata } from "next";
import type { ReactNode } from "react";

import "@/lib/styles.css";
import "@/lib/storefront.css";

// Per-request CSP nonces must never be cached in statically generated HTML.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Personalized gifts project",
  description: "Project scaffold awaiting approval to begin implementation.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-slate-950 antialiased">
        {children}
      </body>
    </html>
  );
}
