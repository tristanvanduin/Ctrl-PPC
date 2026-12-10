import type { Metadata } from "next";
import { JuridischePagina } from "@/components/marketing/juridisch-document";
import { leesAlgemeneVoorwaardenEn } from "@/lib/juridisch/documenten";

// De algemene voorwaarden in het Engels (docs/juridisch/algemene-voorwaarden.en.md, dezelfde gegevens uit
// lib/juridisch/bedrijfsgegevens.ts): een vertaling van /voorwaarden, die bij verschil voorgaat. Bestaat ook
// omdat Google Auth Platform (Branding, "Terms of service link") naar /terms wijst. Gaat alleen live samen
// met /voorwaarden en het privacybeleid; anders een 404 (JuridischePagina). Uitleg: docs/juridische-paginas.md.
//
// force-static: de bron wordt bij de build gelezen.
export const dynamic = "force-static";

const TITEL = "Terms and Conditions: Ctrl PPC";
const OMSCHRIJVING = "The terms and conditions of Ctrl PPC.";

export const metadata: Metadata = {
  title: TITEL,
  description: OMSCHRIJVING,
  alternates: { canonical: "/terms", languages: { nl: "/voorwaarden", en: "/terms" } },
  openGraph: { title: TITEL, description: OMSCHRIJVING, type: "website" },
};

export default function TermsPage() {
  return <JuridischePagina doc={leesAlgemeneVoorwaardenEn()} />;
}
