import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "twenty7 Tech · Verizon Rep Ordering",
  description:
    "Verizon reps can order Primary FWA or Backup/Nonstandard routers and submit a request to twenty7 Tech.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
