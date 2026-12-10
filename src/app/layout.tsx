import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import { FeedbackProvider } from "@/components/feedback";
import { LiveProvider } from "@/components/live";
import { SystemThemeWatcher } from "@/components/theme-sync";
import "./globals.css";

// Downloaded when the app is built and served with it, so no visitor's browser asks Google for anything.
// Only the Latin file is fetched ahead; the browser asks for others when a page needs their letters.
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "ProjectPulse", template: "%s · ProjectPulse" },
  description: "Multi-workspace Agile project, sprint, bug and meeting management.",
  applicationName: "ProjectPulse",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icons/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: { title: "ProjectPulse" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1a4d3a" };

// Runs before paint so a dark-mode user never sees a light flash.
const theme = `try{var t=localStorage.getItem("pp-theme")||"light";if(t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: theme }} /></head>
      <body><SystemThemeWatcher /><FeedbackProvider><LiveProvider>{children}</LiveProvider></FeedbackProvider></body>
    </html>
  );
}
