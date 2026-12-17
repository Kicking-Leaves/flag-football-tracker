import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import TopBar from "./TopBar";
import ActivityTracker from "./ActivityTracker";
import PressFeedback from "./PressFeedback";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "RouteRunnr",
  description: "Flag football game tracking for coaches.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ActivityTracker />
        <PressFeedback />
        {/* The bar reads the query string (a roster's ?season=), so it renders in the browser. */}
        <Suspense fallback={null}>
          <TopBar />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
