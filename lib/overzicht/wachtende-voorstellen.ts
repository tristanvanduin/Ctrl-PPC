// Wachtende voorstellen per klant: de samenvatting van "Wat nu" voor de Vandaag-pagina en de chat.
//
// WAAROM EEN EIGEN BESTAND. "Wat nu" onderaan het Overzicht (components/dashboard/overzicht-wat-nu.tsx)
// leest de voorstellen uit het logboek (lib/overzicht/logboek-lezer.ts): de rijen van
// sprint_hypotheses met status pending. Het aantal dat wacht is daar een telling in de database
// (alle wachtende rijen met een hypothese, ook oudere), de regels zijn de VOORSTELLEN_MAX nieuwste
// uit de laatste LOGBOEK_DAGEN dagen, en de volgorde is die van watNuItems (hoogste ICE eerst).
// De Vandaag-pagina (besluit eigenaar 7 december 2026) en de chat tonen per klant hetzelfde aantal
// en hetzelfde zwaarste voorstel. Dat kan alleen als ze dezelfde regels draaien op dezelfde rijen:
// hier staan ze, en lib/overzicht/__wachtende_voorstellen_test.ts legt de uitkomst naast die van het
// logboek op dezelfde rijen.
//
// Zuiver: geen database, geen React. De aanroeper leest de rijen (status pending) en geeft ze hier in.

import { LOGBOEK_DAGEN, voorstelItems, type HypotheseRij } from "./logboek";
import { watNuItems } from "./trechter";
import type { Kanaal } from "../kanalen/beschikbaar";
import { isDemoClientId } from "../demo/demo-mode";

export interface ZwaarsteVoorstel {
  id: string;
  titel: string;
  /** De ICE-score; null als het voorstel er geen heeft. */
  ice: number | null;
  /** Het kanaal van het voorstel; null als het de hele klant raakt (cross-channel). */
  kanaal: Kanaal | null;
  /** Wanneer het voorstel binnenkwam, ISO. */
  tijd: string;
}

export interface WachtendeVoorstellen {
  /** Hoeveel voorstellen er op een oordeel wachten: dezelfde telling als wachtOpOordeel in het logboek. */
  aantal: number;
  /**
   * Het voorstel dat "Wat nu" bovenaan zet: de hoogste ICE onder de VOORSTELLEN_MAX nieuwste uit de
   * laatste LOGBOEK_DAGEN dagen. null als er in dat venster geen is, ook als er oudere wachten: het
   * Overzicht toont die dan ook niet als regel.
   */
  zwaarste: ZwaarsteVoorstel | null;
}

/**
 * Telt mee als wachtend: een hypothese die niet null en niet leeg is. Dezelfde vergelijking als de
 * telling in de database (logboek-lezer.ts: `.not("hypothesis", "is", null).neq("hypothesis", "")`).
 */
export function telWachtend(rijen: readonly Pick<HypotheseRij, "hypothesis">[]): number {
  return rijen.filter((r) => r.hypothesis != null && r.hypothesis !== "").length;
}

/**
 * De samenvatting van één klant uit zijn wachtende rijen (status pending, elke ouderdom). `nu` legt
 * het venster vast zoals leesLogboek dat doet. `top`: hoeveel voorstellen er in de volgorde van
 * Wat nu mee terugkomen (Vandaag gebruikt er één, de chat vijf).
 */
export function wachtendeVoorstellen(rijen: readonly HypotheseRij[], nu: Date = new Date(), top = 1): WachtendeVoorstellen & { top: ZwaarsteVoorstel[] } {
  const vanaf = new Date(nu.getTime() - LOGBOEK_DAGEN * 86_400_000).toISOString();
  const bovenaan = watNuItems(voorstelItems(rijen, vanaf), "blended", Math.max(1, top)).filter((i) => i.soort === "voorstel");
  const perId = new Map(rijen.map((r) => [`voorstel:${r.id}`, r]));
  const lijst = bovenaan.map((i): ZwaarsteVoorstel => {
    // De ICE uit de bronrij, niet uit de chip: de chip is afgerond voor het scherm. PostgREST geeft
    // numeric soms als tekst; dan toch het getal.
    const bron = perId.get(i.id);
    return {
      id: bron?.id ?? i.id,
      titel: i.titel,
      ice: bron?.ice_total != null && Number.isFinite(Number(bron.ice_total)) ? Number(bron.ice_total) : null,
      kanaal: i.kanaal,
      tijd: i.tijd,
    };
  });
  return { aantal: telWachtend(rijen), zwaarste: lijst[0] ?? null, top: lijst.slice(0, top) };
}

export interface WachtendPerKlant extends WachtendeVoorstellen {
  clientId: string;
}

/**
 * Per klant, uit rijen van meerdere klanten (de Vandaag-pagina leest ze in één verzoek). Alleen
 * klanten waar iets wacht; de zwaarste ICE eerst, dan het meeste wachtende, dan het id.
 */
export function wachtendePerKlant(rijen: readonly (HypotheseRij & { client_id: string })[], nu: Date = new Date()): WachtendPerKlant[] {
  const per = new Map<string, HypotheseRij[]>();
  for (const r of rijen) {
    const lijst = per.get(r.client_id) ?? [];
    lijst.push(r);
    per.set(r.client_id, lijst);
  }
  return [...per.entries()]
    .map(([clientId, lijst]) => {
      const { aantal, zwaarste } = wachtendeVoorstellen(lijst, nu);
      return { clientId, aantal, zwaarste };
    })
    .filter((k) => k.aantal > 0)
    .sort((a, b) => (b.zwaarste?.ice ?? -1) - (a.zwaarste?.ice ?? -1) || b.aantal - a.aantal || a.clientId.localeCompare(b.clientId));
}

/**
 * Wat de Vandaag-pagina per klant toont. In demo-modus alleen de demoklanten (GreenTech en de
 * geo-klonen): de demo toont nooit echte klanten, maar de wachtende voorstellen van de demoklant
 * staan WEL in de database, en "Wat nu" op zijn Overzicht leest precies die rijen. Eerder tekende het
 * blok in demo-modus helemaal niet, en zag de rookproef (die Vandaag als ?demo=1 opent) het dus nooit
 * (review 7 december 2026).
 */
export function wachtendVoorVandaag(rijen: readonly (HypotheseRij & { client_id: string })[], opties: { demo: boolean; nu?: Date }): WachtendPerKlant[] {
  return wachtendePerKlant(opties.demo ? rijen.filter((r) => isDemoClientId(r.client_id)) : rijen, opties.nu);
}
