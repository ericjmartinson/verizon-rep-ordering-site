import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "twenty7 Tech · Verizon Rep Ordering",
  description:
    "Verizon reps can select free or paid routers and submit an order request to twenty7 Tech.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
