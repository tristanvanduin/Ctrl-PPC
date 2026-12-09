/**
 * Het venster van de Second Opinion: over welke periode gaat het oordeel.
 *
 * Hier stond "de hoogste maand in ads_account_monthly", en die is de LOPENDE maand zodra de sync
 * er een rij voor heeft. Op Meubelvoorbeeld.com (8 december 2026) was dat 1 t/m 8 december:
 * $6.619 kosten en 9,4 conversies, bij een product met een CPA rond $350. Daarop gaf #18 "95% van
 * de spend is waste", en nergens in de audit stond over welke periode het ging.
 *
 * Nu: de laatste VOLLE maand. Alleen als er nog geen volle maand gesynchroniseerd is (een account
 * dat deze maand pas gekoppeld is), de lopende maand, en dat staat er dan met zoveel woorden bij.
 */

const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const MAANDEN_KORT = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

export interface AuditVenster {
  soort: "volle_maand" | "lopende_maand" | "live_90_dagen" | "geen_data";
  /** De maand waarop de maandtabellen gefilterd worden ("2026-11-01"); null zonder maanddata. */
  maand: string | null;
  van: string | null;
  tot: string | null;
  /** Voor in de PDF en de samenvatting: "november 2026 (1 t/m 30 november, laatste volle maand)". */
  label: string;
  /** Voor achter elke opmerking: "november 2026". */
  kort: string;
}

function laatsteDag(maand: string): string {
  const [j, m] = maand.slice(0, 10).split("-").map(Number);
  const dag = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return `${maand.slice(0, 7)}-${String(dag).padStart(2, "0")}`;
}

export function maandNaam(maand: string, kort = false): string {
  const [j, m] = maand.slice(0, 10).split("-").map(Number);
  return `${(kort ? MAANDEN_KORT : MAANDEN)[m - 1]} ${j}`;
}

/** Een maandreeks als "dec 2025 t/m nov 2026". */
export function maandBereik(van: string, tot: string): string {
  return van.slice(0, 7) === tot.slice(0, 7) ? maandNaam(van, true) : `${maandNaam(van, true)} t/m ${maandNaam(tot, true)}`;
}

/**
 * Kies het venster uit de gesynchroniseerde maanden (eerste dag van de maand, "YYYY-MM-DD") en de
 * datum van vandaag. De lopende maand doet alleen mee als er niets anders is.
 */
export function kiesAuditVenster(maanden: readonly string[], vandaag: string): AuditVenster {
  const lopend = `${vandaag.slice(0, 7)}-01`;
  const gesorteerd = [...new Set(maanden.map((m) => m.slice(0, 10)))].sort();
  const vol = gesorteerd.filter((m) => m < lopend);
  if (vol.length > 0) {
    const maand = vol[vol.length - 1];
    const tot = laatsteDag(maand);
    const maandWoord = MAANDEN[Number(maand.slice(5, 7)) - 1];
    return {
      soort: "volle_maand",
      maand,
      van: maand,
      tot,
      label: `${maandNaam(maand)} (1 t/m ${Number(tot.slice(8, 10))} ${maandWoord}, de laatste volle maand)`,
      kort: maandNaam(maand),
    };
  }
  if (gesorteerd.includes(lopend)) {
    const maandWoord = MAANDEN[Number(lopend.slice(5, 7)) - 1];
    return {
      soort: "lopende_maand",
      maand: lopend,
      van: lopend,
      tot: vandaag,
      label: `${maandNaam(lopend)} tot nu toe (1 t/m ${Number(vandaag.slice(8, 10))} ${maandWoord}; er is nog geen volle maand gesynchroniseerd)`,
      kort: `${maandNaam(lopend)} tot nu toe`,
    };
  }
  return { soort: "geen_data", maand: null, van: null, tot: null, label: "geen gesynchroniseerde maanddata", kort: "geen data" };
}

/**
 * Het venster van het live-pad (een account zonder gesynchroniseerde maanden): 90 dagen die eindigen
 * op de laatste dag van de vorige maand. Hier stond "vandaag min 90 dagen tot vandaag", en dan zat de
 * lopende maand er weer in, met zijn onvolledige dagen en de conversies die nog moeten binnenkomen.
 */
export function liveVenster(vandaag: string): AuditVenster {
  const dag = 86_400_000;
  const eersteVanMaand = Date.parse(`${vandaag.slice(0, 7)}-01T00:00:00Z`);
  const tot = new Date(eersteVanMaand - dag).toISOString().slice(0, 10);
  const van = new Date(eersteVanMaand - 90 * dag).toISOString().slice(0, 10);
  return { soort: "live_90_dagen", maand: null, van, tot, label: `de 90 dagen tot en met de vorige maand (${van} t/m ${tot}, live uit Google Ads)`, kort: `90 dagen t/m ${maandNaam(tot)}` };
}

/** Hele dagen tussen het einde van het venster en vandaag. */
export function dagenSindsEinde(venster: AuditVenster, vandaag: string): number | null {
  if (!venster.tot) return null;
  const ms = Date.parse(`${vandaag.slice(0, 10)}T00:00:00Z`) - Date.parse(`${venster.tot}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}
