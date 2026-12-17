// Het invoerveld voor het website-adres en de concurrenten van een klant (besluit eigenaar 17 december 2026: "Bouw het
// invoerveld voor website en concurrenten"). Puur: controleren, normaliseren en het plan voor klantfeiten_zet
// (migratie 129/144). De route (concurrent-route-kern.ts) doet de rechten, de DNS-toets en het schrijven.
//
// REGELS
//   - Alleen http(s), hoogstens 500 tekens (zoals de check klantfeiten_website_vorm van migratie 144); zonder protocol
//     zetten we er https:// voor.
//   - Geen intern adres (adresVorm uit veilig-adres.ts: localhost, .local, .internal, een privé-IP, een andere poort,
//     inloggegevens in het adres); de route toetst daarna de DNS met veiligAdres.
//   - Opgeslagen wordt de HOMEPAGE van het geregistreerde domein: "https://www.shop.acme.co.uk/nl/p?x=1" wordt
//     "https://acme.co.uk/". De website-analyse opent van een concurrent alleen de homepage, en volgt zelf de
//     doorverwijzing naar www binnen hetzelfde domein (pagina-ophalen.ts).
//   - Een platformdomein (facebook.com, bol.com, een verkorter: NEGEER_DOMEINEN in lib/kanaal-koppelen/domein.ts) is
//     geen website van een klant of een concurrent.
//   - Geen concurrent op het eigen domein van de klant, geen dubbelen, hoogstens drie (MAX_CONCURRENTEN).
//
// VAKJES, GEEN LIJST
// Elke concurrent heeft een vaste sleutel "1", "2" of "3", en vakje n van het scherm is sleutel n. Een leeg vakje sluit
// het feit van die sleutel af; de andere schuiven niet op (anders werd bij het wissen van nummer 2 nummer 3 een
// "gewijzigd" feit, met een afgesloten en een nieuwe rij zonder dat er iets veranderde).
//
// VERWIJDEREN IS AFSLUITEN
// klantfeiten_zet kan niet verwijderen, alleen afsluiten. Een feit dat vóór vandaag begon, krijgt geldig_tot = vandaag
// (via de correctietak: dezelfde geldig_vanaf, alleen geldig_tot erbij). Een feit dat VANDAAG begon, kan niet op vandaag
// eindigen (check geldig_tot > geldig_vanaf, migratie 129): dat krijgt geldig_tot = morgen. Het telt dan al niet meer
// mee, want de lezer (leesWebsiteFeiten) leest alleen feiten zonder geldig_tot.

import { geregistreerdDomein } from "@/lib/kanaal-koppelen/domein";
import { adresVorm } from "./veilig-adres";
import { MAX_CONCURRENTEN } from "./usp-vergelijk";

/** Dezelfde grens als de check klantfeiten_website_vorm (migratie 144). */
export const MAX_URL_LENGTE = 500;
export const CONCURRENT_SLEUTELS = ["1", "2", "3"] as const;

export type AdresUitkomst =
  | { ok: true; leeg: true }
  | { ok: true; leeg: false; url: string; domein: string }
  | { ok: false; reden: string };

/** Eén ingevuld adres naar de homepage van zijn geregistreerde domein, of de reden waarom het niet kan. Leeg is leeg. */
export function normaliseerAdres(ruw: unknown): AdresUitkomst {
  if (ruw === null || ruw === undefined) return { ok: true, leeg: true };
  if (typeof ruw !== "string") return { ok: false, reden: "geen tekst" };
  const s = ruw.trim();
  if (!s) return { ok: true, leeg: true };
  if (s.length > MAX_URL_LENGTE) return { ok: false, reden: `langer dan ${MAX_URL_LENGTE} tekens` };
  if (/\s/.test(s)) return { ok: false, reden: "bevat een spatie" };
  const heeftProtocol = /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^:/]+:\d+(\/|$)/.test(s);
  if (heeftProtocol && !/^https?:\/\//i.test(s)) return { ok: false, reden: "alleen een http- of https-adres" };
  const metProtocol = heeftProtocol ? s : `https://${s}`;
  if (metProtocol.length > MAX_URL_LENGTE) return { ok: false, reden: `langer dan ${MAX_URL_LENGTE} tekens` };
  const vorm = adresVorm(metProtocol);
  if (!vorm.ok) return { ok: false, reden: vorm.reden };
  if (!/[a-z]/i.test(vorm.host) || !vorm.host.includes(".")) return { ok: false, reden: "geen domeinnaam" };
  const domein = geregistreerdDomein(vorm.host);
  if (!domein) return { ok: false, reden: "geen bruikbaar domein (een platform, marktplaats of verkorter telt niet)" };
  return { ok: true, leeg: false, url: `https://${domein}/`, domein };
}

export interface Invoer {
  website: string | null;
  /** Precies de drie vakjes; een kortere lijst wordt aangevuld met leeg. */
  concurrenten: Array<string | null>;
}

export type Controle =
  | { ok: true; website: { url: string; domein: string } | null; concurrenten: Array<{ url: string; domein: string } | null> }
  | { ok: false; fouten: Array<{ veld: "website" | "concurrent"; vak?: number; reden: string }> };

/**
 * De hele invoer gecontroleerd. `eigenDomein` is het hoofddomein uit de eindadressen, voor als de website leeg blijft:
 * ook dan mag een concurrent niet het domein van de klant zelf zijn.
 */
export function controleerInvoer(body: unknown, eigenDomein: string | null): Controle {
  const b = (body && typeof body === "object" ? body : {}) as { website?: unknown; concurrenten?: unknown };
  const fouten: Array<{ veld: "website" | "concurrent"; vak?: number; reden: string }> = [];
  if (b.concurrenten !== undefined && !Array.isArray(b.concurrenten)) fouten.push({ veld: "concurrent", reden: "concurrenten moet een lijst zijn" });
  const lijst = Array.isArray(b.concurrenten) ? b.concurrenten : [];
  if (lijst.length > MAX_CONCURRENTEN) fouten.push({ veld: "concurrent", reden: `hoogstens ${MAX_CONCURRENTEN} concurrenten` });

  const w = normaliseerAdres(b.website);
  if (!w.ok) fouten.push({ veld: "website", reden: w.reden });
  const website = w.ok && !w.leeg ? { url: w.url, domein: w.domein } : null;
  const eigen = website?.domein ?? eigenDomein;

  const concurrenten: Array<{ url: string; domein: string } | null> = [];
  const gezien = new Map<string, number>();
  for (let i = 0; i < MAX_CONCURRENTEN; i++) {
    const c = normaliseerAdres(lijst[i]);
    if (!c.ok) { fouten.push({ veld: "concurrent", vak: i + 1, reden: c.reden }); concurrenten.push(null); continue; }
    if (c.leeg) { concurrenten.push(null); continue; }
    if (eigen && c.domein === eigen) { fouten.push({ veld: "concurrent", vak: i + 1, reden: `${c.domein} is het domein van de klant zelf` }); concurrenten.push(null); continue; }
    const eerder = gezien.get(c.domein);
    if (eerder) { fouten.push({ veld: "concurrent", vak: i + 1, reden: `${c.domein} staat al bij concurrent ${eerder}` }); concurrenten.push(null); continue; }
    gezien.set(c.domein, i + 1);
    concurrenten.push({ url: c.url, domein: c.domein });
  }
  return fouten.length > 0 ? { ok: false, fouten } : { ok: true, website, concurrenten };
}

/** Een open feit van soort website of concurrent, zoals de route het leest. */
export interface OpenWebsiteFeit {
  soort: "website" | "concurrent";
  sleutel: string;
  url: string;
  geldigVanaf: string;
}

/** Een rij voor klantfeiten_zet (migratie 129). */
export interface ZetRij {
  client_id: string;
  soort: "website" | "concurrent";
  sleutel: string;
  waarde: { url: string };
  bron: "specialist";
  zekerheid: "hoog";
  geldig_vanaf: string;
  geldig_tot: string | null;
  ingevoerd_door: string | null;
}

function dagErna(datum: string): string {
  const d = new Date(`${datum}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Wie het invoerde, zonder e-mailadres (check klantfeiten_ingevoerd_door_check): een gebruikers-id of een rol. */
export function invoerderZonderAdres(door: string | null | undefined): string | null {
  if (!door) return null;
  const s = door.trim().slice(0, 200);
  return !s || s.includes("@") ? null : s;
}

/**
 * Wat er naar klantfeiten_zet gaat: een nieuw of gewijzigd adres (geldig vanaf vandaag), en een afsluiting voor een
 * vakje dat leeg werd. Een adres dat al zo open staat: niets. Zuiver.
 */
export function planWebsiteFeiten(opts: {
  clientId: string;
  gewenst: { website: { url: string } | null; concurrenten: Array<{ url: string } | null> };
  open: readonly OpenWebsiteFeit[];
  vandaag: string;
  door: string | null;
}): ZetRij[] {
  const door = invoerderZonderAdres(opts.door);
  const rijen: ZetRij[] = [];
  const vakken: Array<{ soort: "website" | "concurrent"; sleutel: string; url: string | null }> = [
    { soort: "website", sleutel: "1", url: opts.gewenst.website?.url ?? null },
    ...CONCURRENT_SLEUTELS.map((sleutel, i) => ({ soort: "concurrent" as const, sleutel, url: opts.gewenst.concurrenten[i]?.url ?? null })),
  ];
  for (const v of vakken) {
    const oud = opts.open.find((f) => f.soort === v.soort && f.sleutel === v.sleutel);
    const basis = { client_id: opts.clientId, soort: v.soort, sleutel: v.sleutel, bron: "specialist" as const, zekerheid: "hoog" as const, ingevoerd_door: door };
    if (v.url) {
      if (oud && oud.url === v.url) continue;
      rijen.push({ ...basis, waarde: { url: v.url }, geldig_vanaf: opts.vandaag, geldig_tot: null });
    } else if (oud) {
      // Afsluiten via de correctietak van klantfeiten_zet: dezelfde geldig_vanaf, alleen geldig_tot erbij.
      const tot = oud.geldigVanaf < opts.vandaag ? opts.vandaag : dagErna(oud.geldigVanaf);
      rijen.push({ ...basis, waarde: { url: oud.url }, geldig_vanaf: oud.geldigVanaf, geldig_tot: tot });
    }
  }
  return rijen;
}
