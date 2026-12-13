import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CellPlan — digital twin viewer",
  description: "Interactive 3D viewer for the CellPlan robotic weld-cell re-planning bundles.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full bg-[#0b0d11] text-slate-200">{children}</body>
    </html>
  );
}
