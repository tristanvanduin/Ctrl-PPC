import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JuridischDocument } from "@/components/marketing/juridisch-document";
import { leesPrivacyStatement } from "@/lib/juridisch/documenten";

// Het privacystatement (docs/juridisch/privacy-statement.md, gegevens uit
// lib/juridisch/bedrijfsgegevens.ts). Google eist deze URL voor het OAuth-inlogscherm (Google Auth
// Platform, Branding, "Privacy policy link"). Staat er na het invullen nog een plaatshouder in, dan is
// dit een 404: er komt nooit een "[KVK-NUMMER]" live. Uitleg: docs/juridische-paginas.md.
//
// force-static: de bron wordt bij de build gelezen. /privacybeleid stuurt hierheen (next.config.ts).
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Privacy Statement: Ctrl PPC",
  description: "Hoe Ctrl PPC omgaat met persoonsgegevens: rollen, grondslagen, subverwerkers, bewaartermijnen en uw rechten.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  const doc = leesPrivacyStatement();
  if (!doc.publiceerbaar) notFound();
  return (
    <article lang="nl" className="mx-auto max-w-2xl px-6 pt-14 pb-20 [overflow-wrap:anywhere] sm:pt-20">
      <JuridischDocument markdown={doc.markdown} />
    </article>
  );
}
