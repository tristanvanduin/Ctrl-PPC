import type { Metadata } from "next";
import { JuridischePagina } from "@/components/marketing/juridisch-document";
import { leesPrivacyStatementEn } from "@/lib/juridisch/documenten";

// Het privacybeleid in het Engels (docs/juridisch/privacy-statement.en.md, dezelfde gegevens uit
// lib/juridisch/bedrijfsgegevens.ts): een vertaling van /privacy, die bij verschil voorgaat. Bestaat voor
// de reviewer van Google (Google Auth Platform, Branding, "Privacy policy link"): de sectie over
// Google-gebruikersgegevens en de Limited Use-zin staan hier letterlijk in het Engels. Gaat alleen live
// samen met /privacy; anders een 404 (JuridischePagina). Uitleg: docs/juridische-paginas.md.
//
// force-static: de bron wordt bij de build gelezen.
export const dynamic = "force-static";

const TITEL = "Privacy Policy: Ctrl PPC";
const OMSCHRIJVING = "How Ctrl PPC handles personal data and data from Google and other advertising platforms: roles, legal bases, service providers, retention and your rights.";

export const metadata: Metadata = {
  title: TITEL,
  description: OMSCHRIJVING,
  alternates: { canonical: "/privacy/en", languages: { nl: "/privacy", en: "/privacy/en" } },
  openGraph: { title: TITEL, description: OMSCHRIJVING, type: "website" },
};

export default function PrivacyEnPage() {
  return <JuridischePagina doc={leesPrivacyStatementEn()} />;
}
