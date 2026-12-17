import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // De Nederlandse naam die mensen typen; Google krijgt /privacy (Branding, "Privacy policy link").
  // Redirects draaien vóór de middleware; /privacybeleid staat toch ook in isPublicPath.
  async redirects() {
    return [{ source: "/privacybeleid", destination: "/privacy", permanent: true }];
  },
  // De juridische pagina's en de footer lezen docs/juridisch/*.md (lib/juridisch/documenten.ts). De
  // marketinglayout draait op Vercel ook per verzoek (/vs wordt dagelijks opnieuw gerenderd); zonder
  // deze regel zit de .md niet in de functie en verdwijnt de footerlink daar (fail closed). "/*" is de
  // globale sleutel uit de docs (output.md). Of het bestand echt in de functie zit, bewijst alleen een
  // controle op Vercel: zie docs/juridische-paginas.md.
  //
  // De website-analyse start Chromium in de functie zelf (@sparticuz/chromium, lib/website/renderer-playwright.ts). Het
  // pakket staat in Next's lijst van automatisch externe pakketten (serverExternalPackages), maar zijn .br-bestanden
  // worden niet ge-required en komen dus alleen mee met deze regel, en alleen in de functie van die ene route.
  outputFileTracingIncludes: {
    "/*": ["./docs/juridisch/*.md"],
    "/api/analysis/website-audit": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
