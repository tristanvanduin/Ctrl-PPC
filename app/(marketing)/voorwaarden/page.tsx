import type { Metadata } from "next";
import { JuridischePagina } from "@/components/marketing/juridisch-document";
import { leesAlgemeneVoorwaarden } from "@/lib/juridisch/documenten";

// De algemene voorwaarden in het Nederlands (docs/juridisch/algemene-voorwaarden.md, gegevens uit
// lib/juridisch/bedrijfsgegevens.ts); bij verschil gaat deze versie voor. De Engelse vertaling staat op /terms;
// beide gaan samen live of geen van beide. Een 404 (JuridischePagina) zolang er een plaatshouder in staat, de
// tekst zichtbaar onaf is, of het privacybeleid niet publiceerbaar is (artikel 10 linkt ernaar). Live sinds
// 10 december 2026 (besluit eigenaar). Uitleg: docs/juridische-paginas.md.
export const dynamic = "force-static";

const TITEL = "Algemene Voorwaarden: Ctrl PPC";
const OMSCHRIJVING = "De algemene voorwaarden van Ctrl PPC.";

export const metadata: Metadata = {
  title: TITEL,
  description: OMSCHRIJVING,
  alternates: { canonical: "/voorwaarden", languages: { nl: "/voorwaarden", en: "/terms" } },
  openGraph: { title: TITEL, description: OMSCHRIJVING, type: "website" },
};

export default function VoorwaardenPage() {
  return <JuridischePagina doc={leesAlgemeneVoorwaarden()} />;
}
