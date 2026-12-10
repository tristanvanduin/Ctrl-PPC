import type { Metadata } from "next";

// Zelfde reden als app/(marketing)/login/layout.tsx: de pagina zelf is een client component, dus de
// noindex moet in een losse server-only laag.
export const metadata: Metadata = {
  title: "E-mailadres bevestigd: Ctrl PPC",
  robots: { index: false, follow: true },
};

export default function AuthBevestigdLayout({ children }: { children: React.ReactNode }) {
  return children;
}
