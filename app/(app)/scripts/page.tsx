import { notFound } from "next/navigation";
import { ScriptLibrary } from "@/components/scripts/script-library";
import { SCRIPTBIBLIOTHEEK_AAN } from "@/lib/scripts/beschikbaar";

// Uit sinds 11 december 2026 (besluit eigenaar; lib/scripts/beschikbaar.ts): zonder de vlag een 404.
export default function ScriptsPage() {
  if (!SCRIPTBIBLIOTHEEK_AAN) notFound();
  return <ScriptLibrary />;
}
