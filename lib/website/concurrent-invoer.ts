// Het invoerveld voor het website-adres en de concurrenten van een klant (besluit eigenaar 17 december 2026: "Bouw het
// invoerveld voor website en concurrenten"). Puur: controleren, normaliseren en het plan voor klantfeiten_zet
// (migratie 129/144). De route (concurrent-route-kern.ts) doet de rechten, de DNS-toets en het schrijven.
//
// REGELS
//   - Alleen http(s), hoogstens 500 tekens (zoals de check klantfeiten_website_vorm van migratie 144); zonder protocol
//     zetten we er https:// voor.
//   - Geen intern adres (adresVorm uit veilig-adres.ts: localhost, .local, .internal, een privé-IP, een andere poort,
//     inloggegevens in het adres); de route toetst daarna de DNS met veiligAdres.
//   - Opgeslagen wordt het adres ZOALS INGEVULD, zonder query en fragment: host (met www of een subdomein) en pad
//     blijven staan. "https://www.shop.acme.co.uk/nl/p?x=1#a" wordt "https://www.shop.acme.co.uk/nl/p". Review 17
//     december 2026: eerder werd alles "https://<geregistreerd domein>/", en dan was een site die alleen op www
//     antwoordt (geen A-record op het hoofddomein) niet op te slaan, en verdween het pad van een meertalige site ("/nl/")
//     of van een site op een gedeeld platform. De vergelijkingen (dubbel, eigen domein) gaan wel op het geregistreerde
//     domein. Zonder protocol zetten we er https:// voor; http blijft http.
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
  const u = new URL(metProtocol);
  const url = `${u.protocol}//${vorm.host}${u.pathname || "/"}`;
  if (url.length > MAX_URL_LENGTE) return { ok: false, reden: `langer dan ${MAX_URL_LENGTE} tekens` };
  return { ok: true, leeg: false, url, domein };
}

/** Het adres met "www." voor de host, als de host het geregistreerde domein zelf is; anders null. */
export function metWww(url: string, domein: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname.toLowerCase() !== domein) return null;
  return `${u.protocol}//www.${domein}${u.pathname || "/"}`;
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
  // Het eigen domein: het opgegeven adres EN het hoofddomein van de advertenties (een klant kan er twee hebben).
  const eigen = new Set([website?.domein, eigenDomein].filter((d): d is string => !!d));

  const concurrenten: Array<{ url: string; domein: string } | null> = [];
  const gezien = new Map<string, number>();
  for (let i = 0; i < MAX_CONCURRENTEN; i++) {
    const c = normaliseerAdres(lijst[i]);
    if (!c.ok) { fouten.push({ veld: "concurrent", vak: i + 1, reden: c.reden }); concurrenten.push(null); continue; }
    if (c.leeg) { concurrenten.push(null); continue; }
    if (eigen.has(c.domein)) { fouten.push({ veld: "concurrent", vak: i + 1, reden: `${c.domein} is het domein van de klant zelf` }); concurrenten.push(null); continue; }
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
  /** Van wie het feit komt en wie het invoerde: een afsluiting houdt die (anders verdween het uit de historie). */
  bron?: FeitBron;
  zekerheid?: FeitZekerheid;
  ingevoerdDoor?: string | null;
}

export type FeitBron = "specialist" | "klant" | "intake";
export type FeitZekerheid = "hoog" | "middel" | "laag";

/** Een rij voor klantfeiten_zet (migratie 129). */
export interface ZetRij {
  client_id: string;
  soort: "website" | "concurrent";
  sleutel: string;
  waarde: { url: string };
  bron: FeitBron;
  zekerheid: FeitZekerheid;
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
    const basis = { client_id: opts.clientId, soort: v.soort, sleutel: v.sleutel, bron: "specialist" as FeitBron, zekerheid: "hoog" as FeitZekerheid, ingevoerd_door: door };
    if (v.url) {
      if (oud && oud.url === v.url) continue;
      rijen.push({ ...basis, waarde: { url: v.url }, geldig_vanaf: opts.vandaag, geldig_tot: null });
    } else if (oud) {
      // Afsluiten via de correctietak van klantfeiten_zet: dezelfde geldig_vanaf, alleen geldig_tot erbij. Die tak
      // overschrijft ook bron, zekerheid en ingevoerd_door (migratie 129); daarom gaan die van het OUDE feit mee, anders
      // stond wie het afsloot als invoerder en verdween een bron "klant" of "intake" uit de historie (review 17 december
      // 2026). Wie afsloot, heeft geen kolom: dat staat niet in de tabel.
      const tot = oud.geldigVanaf < opts.vandaag ? opts.vandaag : dagErna(oud.geldigVanaf);
      rijen.push({
        ...basis, bron: oud.bron ?? basis.bron, zekerheid: oud.zekerheid ?? basis.zekerheid,
        ingevoerd_door: oud.ingevoerdDoor !== undefined ? invoerderZonderAdres(oud.ingevoerdDoor) : basis.ingevoerd_door,
        waarde: { url: oud.url }, geldig_vanaf: oud.geldigVanaf, geldig_tot: tot,
      });
    }
  }
  return rijen;
}
