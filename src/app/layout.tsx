import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { FeedbackProvider } from "@/components/feedback";
import { SystemThemeWatcher } from "@/components/theme-sync";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ProjectPulse", template: "%s · ProjectPulse" },
  description: "Multi-workspace Agile project, sprint, bug and meeting management.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Runs before paint so a dark-mode user never sees a light flash.
const theme = `try{var t=localStorage.getItem("pp-theme")||"light";if(t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: theme }} /></head>
      <body><SystemThemeWatcher /><FeedbackProvider>{children}</FeedbackProvider></body>
    </html>
  );
}
