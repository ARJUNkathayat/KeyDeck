import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Newsreader } from "next/font/google";
import { AnalyticsTracker } from "@/components/analytics/AnalyticsTracker";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
  weight: ["400", "500", "600"],
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://keydeck.cv"),
  title: "Keydeck — Local-First AI Study & Chat Studio (keydeck.cv)",
  description:
    "Bring your own free API keys (Groq, Gemini, Cerebras, OpenRouter, Mistral) with encrypted browser storage, smart failover routing, and verified slide/PDF grounding.",
  openGraph: {
    title: "Keydeck — Local-First AI Study & Chat Studio",
    description:
      "Encrypted browser key vault, automatic 429 failover, and 100-slide PPT/PDF RAG at keydeck.cv.",
    url: "https://keydeck.cv",
    siteName: "Keydeck",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${inter.variable} ${newsreader.variable} ${jetbrainsMono.variable}`}
    >
      <body className="antialiased selection:bg-[#C97856]/25 selection:text-[#F5EFEA]">
        <AnalyticsTracker />
        {children}
      </body>
    </html>
  );
}
