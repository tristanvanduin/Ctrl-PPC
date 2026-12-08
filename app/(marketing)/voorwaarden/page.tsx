import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JuridischDocument } from "@/components/marketing/juridisch-document";
import { leesAlgemeneVoorwaarden } from "@/lib/juridisch/documenten";

// De algemene voorwaarden (docs/juridisch/algemene-voorwaarden.md, gegevens uit
// lib/juridisch/bedrijfsgegevens.ts). Een 404 zolang er een plaatshouder in staat, en ook zolang het
// privacystatement niet publiceerbaar is (artikel 10 linkt ernaar). Uitleg: docs/juridische-paginas.md.
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Algemene Voorwaarden: Ctrl PPC",
  description: "De algemene voorwaarden van Ctrl PPC.",
  alternates: { canonical: "/voorwaarden" },
};

export default function VoorwaardenPage() {
  const doc = leesAlgemeneVoorwaarden();
  if (!doc.publiceerbaar) notFound();
  return (
    <article lang="nl" className="mx-auto max-w-2xl px-6 pt-14 pb-20 [overflow-wrap:anywhere] sm:pt-20">
      <JuridischDocument markdown={doc.markdown} />
    </article>
  );
}
