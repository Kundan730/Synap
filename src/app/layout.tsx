import type { Metadata } from "next";
import { Inter, Kalam } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
});

const kalam = Kalam({
  variable: "--font-hand",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://synap-five.vercel.app"),
  title: "Synap - Real-Time Visual Intelligence for Learning",
  description:
    "Learn anything through live AI-powered sessions with real-time visual explanations, diagrams, and personalized teaching. Your intelligent learning companion.",
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "https://synap-five.vercel.app",
    siteName: "Synap",
    title: "Synap - Real-Time Visual Intelligence for Learning",
    description:
      "Learn anything through live AI-powered sessions with real-time visual explanations, diagrams, and personalized teaching.",
    images: [
      {
        url: "/opengraph-image.png",
        width: 1200,
        height: 630,
        alt: "Synap homepage with its live whiteboard and AI tutor workspace",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Synap - Real-Time Visual Intelligence for Learning",
    description:
      "Learn anything through live AI-powered sessions with real-time visual explanations, diagrams, and personalized teaching.",
    images: ["/opengraph-image.png"],
  },
  keywords: [
    "AI tutor",
    "real-time learning",
    "visual intelligence",
    "live session",
    "AI education",
    "personalized learning",
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${kalam.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-[family-name:var(--font-geist-sans)]" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
