import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Inter, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import Curtain from "@/components/curtain/Curtain";
import Footer from "@/components/shell/Footer";
import HydrationMark from "@/components/shell/HydrationMark";
import ShellGate from "@/components/shell/ShellGate";
import ShellOverlays from "@/components/shell/ShellOverlays";
import TopNav from "@/components/shell/TopNav";
import MotionProvider from "@/components/motion/MotionProvider";
import RouteProgress from "@/components/motion/RouteProgress";
import { HEAD_SCRIPT } from "@/components/shell/theme";

const cormorant = Cormorant_Garamond({ subsets: ["latin"], weight: ["400", "500", "600", "700"], style: ["normal", "italic"], variable: "--font-cormorant", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Basil & Brass Events", template: "%s | Basil & Brass Events" },
  description: "RSVP and headcount desk for Basil & Brass Events: invitations, reminders, reply reading, seating and one final headcount, with every decision explained.",
  icons: { icon: "/icon.svg" },
  manifest: "/manifest.webmanifest",
  applicationName: "Basil & Brass Events",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#120709" },
    { media: "(prefers-color-scheme: light)", color: "#f7f1e4" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const commit = process.env.NEXT_PUBLIC_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || null;
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${cormorant.variable} ${inter.variable} ${plexMono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: HEAD_SCRIPT }} />
      </head>
      <body>
        <HydrationMark />
        <a href="#main" className="cc-skip">Skip to content</a>
        <MotionProvider>
          <ShellGate>
            <RouteProgress />
            <Curtain />
            <TopNav />
          </ShellGate>
          <main id="main" className="cc-main" tabIndex={-1}>
            {children}
          </main>
          <ShellGate>
            <Footer commit={commit} />
            <ShellOverlays />
          </ShellGate>
        </MotionProvider>
      </body>
    </html>
  );
}
