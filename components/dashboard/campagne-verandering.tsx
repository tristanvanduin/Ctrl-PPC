// De verandering per campagne in een tabelcel, voor de campagnetabellen in de nieuwe weergave
// ("Wat er draait" bij Alle kanalen en per kanaal). Een plek, zodat "nieuw", "gestopt" en een
// streep zonder percentage overal hetzelfde lezen, en de reden overal voor een schermlezer staat.

import { formatCampagneVerandering, type CampagneRegel } from "@/lib/campagnes/campagne-periode";
import { GetalCel } from "./data-table";

/** Eén verandering: het percentage, of een streep met de reden (voor een schermlezer en in `title`). */
function Verandering({ v, wat }: { v: CampagneRegel["kosten"]; wat: string }) {
  if (!v) return null;
  if (v.pct === null) {
    return (
      <span className="block" title={`${wat}: geen percentage, ${v.reden}`}>
        <span aria-hidden>{wat} —</span>
        <span className="sr-only">{wat}: geen percentage, {v.reden}</span>
      </span>
    );
  }
  return <span className="block">{wat} {formatCampagneVerandering(v.pct)}</span>;
}

/** De cel "Verandering": nieuw of gestopt als label, anders conversies en kosten. */
export function CampagneStatusCel({ r }: { r: CampagneRegel }) {
  if (r.status === "nieuw" || r.status === "gestopt") {
    const uitleg = r.status === "nieuw"
      ? "liep in de vergelijkingsperiode niet, dus geen percentage"
      : "liep in deze periode niet meer, dus geen percentage";
    return (
      <GetalCel>
        <span
          data-campagne-status={r.status}
          title={uitleg}
          className={`inline-block rounded-full border px-2 py-px text-micro ${r.status === "nieuw" ? "border-brand-blue/30 bg-brand-blue/5 text-brand-blue-ink" : "border-border text-muted-foreground"}`}
        >
          {r.status}
        </span>
        <span className="sr-only">: {uitleg}</span>
      </GetalCel>
    );
  }
  return (
    <GetalCel zacht className="text-micro">
      <Verandering v={r.conversies} wat="conv." />
      <Verandering v={r.kosten} wat="kosten" />
    </GetalCel>
  );
}

/**
 * Staat er in deze kolom ergens iets? Een kolom Verandering met "conv. — kosten —" in elke rij is
 * geen informatie maar ruis (visuele ronde 11 december 2026, B3, #44): dan valt de kolom weg en
 * zegt één regel boven de tabel waarom (`redenGeenVerandering`).
 */
export function heeftVerandering(regels: readonly CampagneRegel[]): boolean {
  return regels.some((r) => r.status === "nieuw" || r.status === "gestopt" || r.kosten?.pct != null || r.conversies?.pct != null);
}

/** De reden als geen enkele rij een verandering heeft: de reden van de periodes, anders die van de eerste rij. */
export function redenGeenVerandering(regels: readonly CampagneRegel[], periodeReden: string | null): string {
  if (periodeReden) return periodeReden;
  const r = regels.find((x) => x.kosten?.reden || x.conversies?.reden);
  const reden = r?.kosten?.reden ?? r?.conversies?.reden;
  return reden ? `Geen verandering per campagne: ${reden}.` : "Geen verandering per campagne te berekenen.";
}
