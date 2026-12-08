import type { Metadata } from "next";
import { JuridischePagina } from "@/components/marketing/juridisch-document";
import { leesPrivacyStatement } from "@/lib/juridisch/documenten";

// Het privacystatement (docs/juridisch/privacy-statement.md, gegevens uit
// lib/juridisch/bedrijfsgegevens.ts). Google eist deze URL voor het OAuth-inlogscherm (Google Auth
// Platform, Branding, "Privacy policy link"). Staat er na het invullen nog een plaatshouder in, dan is
// dit een 404 (JuridischePagina): er komt nooit een "[KVK-NUMMER]" live. Uitleg: docs/juridische-paginas.md.
//
// force-static: de bron wordt bij de build gelezen. /privacybeleid stuurt hierheen (next.config.ts).
export const dynamic = "force-static";

const TITEL = "Privacy Statement: Ctrl PPC";
const OMSCHRIJVING = "Hoe Ctrl PPC omgaat met persoonsgegevens: rollen, grondslagen, subverwerkers, bewaartermijnen en uw rechten.";

export const metadata: Metadata = {
  title: TITEL,
  description: OMSCHRIJVING,
  alternates: { canonical: "/privacy" },
  openGraph: { title: TITEL, description: OMSCHRIJVING, type: "website" },
};

export default function PrivacyPage() {
  return <JuridischePagina doc={leesPrivacyStatement()} />;
}
