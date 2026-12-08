import type { Metadata } from "next";
import { JuridischePagina } from "@/components/marketing/juridisch-document";
import { leesPrivacyStatement } from "@/lib/juridisch/documenten";

// Het privacybeleid in het Nederlands (docs/juridisch/privacy-statement.md, gegevens uit
// lib/juridisch/bedrijfsgegevens.ts); bij verschil gaat deze versie voor. De Engelse vertaling staat op
// /privacy/en; beide gaan samen live of geen van beide. Google eist een openbare privacybeleid-URL voor
// het OAuth-inlogscherm (Google Auth Platform, Branding, "Privacy policy link"). Staat er na het invullen
// nog een plaatshouder in, is de tekst zichtbaar onaf of ontbreekt de Limited Use-zin, dan is dit een 404
// (JuridischePagina). Uitleg: docs/juridische-paginas.md.
//
// force-static: de bron wordt bij de build gelezen. /privacybeleid stuurt hierheen (next.config.ts).
export const dynamic = "force-static";

const TITEL = "Privacybeleid: Ctrl PPC";
const OMSCHRIJVING = "Hoe Ctrl PPC omgaat met persoonsgegevens en gegevens uit Google en andere advertentieplatforms: rollen, grondslagen, dienstverleners, bewaartermijnen en uw rechten.";

export const metadata: Metadata = {
  title: TITEL,
  description: OMSCHRIJVING,
  alternates: { canonical: "/privacy", languages: { nl: "/privacy", en: "/privacy/en" } },
  openGraph: { title: TITEL, description: OMSCHRIJVING, type: "website" },
};

export default function PrivacyPage() {
  return <JuridischePagina doc={leesPrivacyStatement()} />;
}
