import type { Metadata } from "next";

// Zelfde reden als app/(marketing)/auth/bevestigd/layout.tsx: de pagina is een client component, dus de noindex
// staat in een losse server-only laag.
export const metadata: Metadata = {
  title: "Uitnodiging: Ctrl PPC",
  robots: { index: false, follow: false },
  // Het token staat in de query van deze pagina: geen Referer naar een andere site (tweede controle, 10 december 2026).
  referrer: "no-referrer",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
