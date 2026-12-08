import type { Metadata } from "next";
import { JuridischePagina } from "@/components/marketing/juridisch-document";
import { leesAlgemeneVoorwaarden } from "@/lib/juridisch/documenten";

// De algemene voorwaarden (docs/juridisch/algemene-voorwaarden.md, gegevens uit
// lib/juridisch/bedrijfsgegevens.ts). Een 404 (JuridischePagina) zolang er een plaatshouder in staat, en
// ook zolang het privacystatement niet publiceerbaar is (artikel 10 linkt ernaar). Uitleg:
// docs/juridische-paginas.md.
export const dynamic = "force-static";

const TITEL = "Algemene Voorwaarden: Ctrl PPC";
const OMSCHRIJVING = "De algemene voorwaarden van Ctrl PPC.";

export const metadata: Metadata = {
  title: TITEL,
  description: OMSCHRIJVING,
  alternates: { canonical: "/voorwaarden" },
  openGraph: { title: TITEL, description: OMSCHRIJVING, type: "website" },
};

export default function VoorwaardenPage() {
  return <JuridischePagina doc={leesAlgemeneVoorwaarden()} />;
}
