// De bureaustandaard (fase 5): de proefrun en wie er na het opslaan wat volgt. Zuiver, zodat de route
// en de test dezelfde telling lezen.
//
// DRIE GROEPEN per klant van het bureau:
//   volgen         geen eigen keuze (ook na "Terug naar standaard": een volg-versie leest als geen
//                  keuze, lib/indeling/keuze-opslag.ts), of de keuze is het sjabloon van de standaard
//                  zonder eigen blokken (die volgt de blokken van het bureau, kiesIndeling in
//                  lib/indeling/sjablonen.ts);
//   eigenSjabloon  een ander sjabloon gekozen (de voorstelbalk, de bulklijst): blijft dat sjabloon;
//   eigenBlokken   een eigen indeling met blokken (de editor): blijft die indeling.
// De laatste twee worden standaard BEHOUDEN (ontwerp sectie 2, stap 4). Met "ook toepassen op klanten
// met een eigen indeling" krijgen ze een volg-versie (geen keuze meer, dus ook een latere standaard met
// een ander sjabloon); hun eerdere versie blijft bewaard (alleen toevoegen).

import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { OpgeslagenKeuze } from "./keuze-opslag";

export type Groep = "volgen" | "eigenSjabloon" | "eigenBlokken";

export function groepVan(keuze: Pick<OpgeslagenKeuze, "sjabloon" | "blokken"> | undefined, standaard: SjabloonId): Groep {
  if (!keuze) return "volgen";
  if (keuze.blokken && keuze.blokken.length > 0) return "eigenBlokken";
  return keuze.sjabloon === standaard ? "volgen" : "eigenSjabloon";
}

export interface Proefrun {
  totaal: number;
  volgen: number;
  eigenSjabloon: number;
  eigenBlokken: number;
  /** De klanten die bij "ook toepassen" een nieuwe versie krijgen; leeg als dat uit staat. */
  teOverschrijven: string[];
}

export function telProefrun(
  klanten: readonly string[],
  keuzes: ReadonlyMap<string, Pick<OpgeslagenKeuze, "sjabloon" | "blokken">>,
  standaard: SjabloonId,
  ookEigen: boolean,
): Proefrun {
  const uit: Proefrun = { totaal: 0, volgen: 0, eigenSjabloon: 0, eigenBlokken: 0, teOverschrijven: [] };
  for (const id of new Set(klanten)) {
    const g = groepVan(keuzes.get(id), standaard);
    uit.totaal += 1;
    uit[g] += 1;
    if (ookEigen && g !== "volgen") uit.teOverschrijven.push(id);
  }
  return uit;
}

/** De zin van de proefrun, voor de editor. */
export function proefrunZin(p: Proefrun, ookEigen: boolean): string {
  const eigen = p.eigenSjabloon + p.eigenBlokken;
  const n = (x: number, enk: string, mv: string) => `${x} ${x === 1 ? enk : mv}`;
  const basis = `${n(p.totaal, "klant", "klanten")} van dit bureau: ${n(p.volgen, "volgt", "volgen")} de bureaustandaard`;
  if (eigen === 0) return `${basis}.`;
  const welke = `${p.eigenBlokken} met eigen blokken, ${p.eigenSjabloon} met een ander sjabloon`;
  return ookEigen
    ? `${basis}, en ${n(eigen, "klant", "klanten")} met een eigen indeling (${welke}) ${eigen === 1 ? "gaat" : "gaan"} hem ook volgen.`
    : `${basis}; ${n(eigen, "klant", "klanten")} met een eigen indeling (${welke}) ${eigen === 1 ? "behoudt die" : "behouden die"}.`;
}
