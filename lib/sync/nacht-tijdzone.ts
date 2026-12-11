// De nachtsync per ACCOUNTtijdzone (taak 33; besluit eigenaar 11 december 2026, met Basic-toegang): elk Google-account
// synct rond 03:00-05:00 in zijn EIGEN tijdzone (customer.time_zone), zodat "gisteren" daar afgesloten is. Automatisch,
// geen keuze voor de gebruiker. Puur en zonder imports; de cron (app/api/sync/cron/route.ts) leest de stand
// (lib/sync/nacht-stand-lezen.ts) en voert uit.
//
// WAAROM. Tot 11 december 2026 draaide de nachtsync voor iedereen om 08:15 UTC (na de quotumreset van Google, middernacht
// Pacific). Voor een Nederlands account is dat 09:15: gisteren is dan afgesloten, maar voor een account in Los Angeles
// is 08:15 UTC 00:15 lokaal (gisteren loopt nog bijna een etmaal) en voor een account in Sydney 19:15 (de helft van
// vandaag staat er al in). Met Basic (15.000 operaties per dag) hoeft de nachtsync niet meer na de reset te wachten:
// er is ruimte genoeg op elk uur van de quotumdag (zie NACHTSYNC_OPERATIES_PER_QUOTUMDAG in lib/sync/quotum.ts).
//
// HOE. De cron draait ELK UUR (NACHTSYNC_SCHEMA "7 * * * *" in lib/sync/quotum.ts en vercel.json). Per uurrun doet een
// klant mee (nachtsyncKeuze) als:
//   - VENSTER: het lokale uur van zijn account ligt in [NACHT_VAN_UUR, NACHT_TOT_UUR) = [03:00, 05:00), en er is
//     voor de lokale datum van vandaag nog geen geslaagde (of deels geslaagde) run. Twee kansen per nacht: wat om 03:07
//     faalde of niet meer startte (tijdbudget, quotum), probeert het om 04:07 opnieuw. Een account met een offset van
//     een half of driekwart uur (India +5:30, Nepal +5:45) valt op :37 of :52, nog steeds binnen het venster.
//   - VANGNET: de laatste geslaagde run is meer dan VANGNET_UUR (27) uur oud (of er is er nooit een), en de laatste
//     poging is minstens HERPOGING_UUR (6) uur oud. Zo wordt een klant die in beide nachtkansen faalde of niet paste
//     nooit gemist, maar ook niet elk uur opnieuw geprobeerd (een kapotte koppeling kost dan 4 pogingen per dag, niet 24).
//     27 uur: de langste gewone afstand is 26 uur (de tweede kans, 04:07, na een eerste kans van gisteren 03:07, op de
//     dag dat de klok een uur terug gaat); daarboven is er echt iets gemist.
//
// DE SLEUTEL IS DE LOKALE DATUM. "Voor vandaag al gedraaid" is: de start van de laatste geslaagde run valt, in de
// tijdzone van het account, op dezelfde datum als nu. Op de wisseldagen van de zomertijd bestaat 03:00-05:00 gewoon (de
// wissel is om 02:00 of 03:00 en het venster schuift hoogstens een uur), en bij het terugzetten draait er niets twee
// keer, want de datum is dezelfde. Elke trigger telt (de cron, de knop van de platformbeheerder, een eerste sync): elke
// geslaagde run na middernacht lokaal heeft gisteren afgesloten.
//
// DE OVERGANG (vanaf het vaste 08:15 UTC). Geen dubbele en geen gemiste dag:
//   - Europe/Amsterdam: laatste oude run 08:15 UTC = 09:15 lokaal op dag D; de volgende 03:07 lokaal op D+1 (~18 uur
//     later). Geen dubbele: op D zelf staat er al een geslaagde run.
//   - America/Los_Angeles: laatste oude run 08:15 UTC = 00:15 lokaal op D; het venster van D (03:07 lokaal) ziet die
//     run op dezelfde datum en slaat over; op D+1 om 02:15 lokaal is hij 26 uur oud, om 03:07 draait hij. Hoogstens 27
//     uur, en het vangnet vangt een uitschieter.
//   - Asia/Tokyo: laatste oude run 17:15 lokaal op D; het venster van D+1 om 03:07 lokaal (10 uur later) draait: om
//     17:15 was D nog niet afgesloten, dus die tweede run is nodig.
// De vensters van de sync zelf zijn zelfherstellend (de dagopslag loopt 30 dagen na, de maandlaag vraagt de lopende en
// de vorige maand, alles idempotent): een dubbele run kost alleen operaties, een gemiste dag haalt de naloop in.
//
// ZONDER BEKENDE TIJDZONE: STANDAARD_TIJDZONE (Europe/Amsterdam), dezelfde terugval als lib/api/google-ads.ts bij de
// accountlijsten. De tijdzone komt uit de maandvraag FROM customer (customer.time_zone, 0 operaties) en staat op de rij
// van de maandlaag in sync_runs.dataset_results (`laag.tijdzone`); een nieuw account heeft hem na zijn eerste sync.

/** De terugval als de tijdzone van een account (nog) niet bekend of niet geldig is. */
export const STANDAARD_TIJDZONE = "Europe/Amsterdam";
/** Het nachtvenster in lokale uren: [van, tot). */
export const NACHT_VAN_UUR = 3;
export const NACHT_TOT_UUR = 5;
/** Na zoveel uur zonder geslaagde run doet een klant mee, op welk uur ook. */
export const VANGNET_UUR = 27;
/** Het vangnet probeert een klant hoogstens eens per zoveel uur opnieuw. */
export const HERPOGING_UUR = 6;

const UUR_MS = 3_600_000;

/** Een geldige IANA-tijdzone, anders STANDAARD_TIJDZONE. */
export function geldigeTijdzone(tz: string | null | undefined): string {
  const t = typeof tz === "string" ? tz.trim() : "";
  if (!t) return STANDAARD_TIJDZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: t });
    return t;
  } catch {
    return STANDAARD_TIJDZONE;
  }
}

/** De lokale datum (YYYY-MM-DD) en het lokale uur (0-23) van `ms` in `tz`. */
export function lokaal(ms: number, tz: string): { datum: string; uur: number; minuut: number } {
  const delen = new Intl.DateTimeFormat("en-CA", {
    timeZone: geldigeTijdzone(tz), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(ms));
  const deel = (t: string) => delen.find((d) => d.type === t)?.value ?? "00";
  return { datum: `${deel("year")}-${deel("month")}-${deel("day")}`, uur: Number(deel("hour")) % 24, minuut: Number(deel("minute")) };
}

/** De stand van één klant voor de planning: tijdzone, laatste geslaagde (of deels geslaagde) run en laatste poging. */
export interface NachtKlantStand {
  tijdzone: string | null;
  /** started_at van de nieuwste run met status success of partial. */
  laatsteGedraaid: string | null;
  /** started_at van de nieuwste run, welke status ook. */
  laatstePoging: string | null;
}

export type NachtReden = "venster" | "vangnet";
export type NachtWacht = "al_gedraaid" | "buiten_venster" | "herpoging";

const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/**
 * Doet deze klant nu mee? Puur. `venster` is het lokale nachtvenster (standaard 03:00-05:00); de ontdekking gebruikt
 * hetzelfde besluit met een eigen venster (02:00-03:00, vóór de nachtsync).
 */
export function nachtBesluit(
  nuMs: number,
  stand: NachtKlantStand | null | undefined,
  venster: { vanUur: number; totUur: number } = { vanUur: NACHT_VAN_UUR, totUur: NACHT_TOT_UUR },
): { mee: true; reden: NachtReden; tijdzone: string } | { mee: false; reden: NachtWacht; tijdzone: string } {
  const tijdzone = geldigeTijdzone(stand?.tijdzone);
  const nu = lokaal(nuMs, tijdzone);
  const gedraaid = ms(stand?.laatsteGedraaid ?? null);
  const poging = ms(stand?.laatstePoging ?? null);
  if (gedraaid !== null && gedraaid <= nuMs && lokaal(gedraaid, tijdzone).datum === nu.datum) return { mee: false, reden: "al_gedraaid", tijdzone };
  if (nu.uur >= venster.vanUur && nu.uur < venster.totUur) return { mee: true, reden: "venster", tijdzone };
  const teOud = gedraaid === null || nuMs - gedraaid > VANGNET_UUR * UUR_MS;
  if (!teOud) return { mee: false, reden: "buiten_venster", tijdzone };
  if (poging !== null && nuMs - poging < HERPOGING_UUR * UUR_MS) return { mee: false, reden: "herpoging", tijdzone };
  return { mee: true, reden: "vangnet", tijdzone };
}

/**
 * Welke klanten deze uurrun meedoen (zie de kop). De volgorde van `klanten` blijft (de cron sorteert stalest-first);
 * wie niet meedoet, staat in `wachten` met de reden.
 */
export function nachtsyncKeuze<K extends { clientId: string }>(
  nuMs: number,
  klanten: readonly K[],
  standen: ReadonlyMap<string, NachtKlantStand>,
): { draaien: Array<{ klant: K; reden: NachtReden; tijdzone: string }>; wachten: Array<{ klant: K; reden: NachtWacht }> } {
  const draaien: Array<{ klant: K; reden: NachtReden; tijdzone: string }> = [];
  const wachten: Array<{ klant: K; reden: NachtWacht }> = [];
  for (const klant of klanten) {
    const b = nachtBesluit(nuMs, standen.get(klant.clientId));
    if (b.mee) draaien.push({ klant, reden: b.reden, tijdzone: b.tijdzone });
    else wachten.push({ klant, reden: b.reden });
  }
  return { draaien, wachten };
}

/** De rij van de maandlaag in dataset_results (lib/sync/wekelijkse-laag.ts, MAANDLAAG); hier als tekst, zonder import. */
const MAANDLAAG_RIJ = "ads_account_monthly";

/** De tijdzone uit één run (dataset_results, de rij van de maandlaag, `laag.tijdzone`), of null. */
export function tijdzoneUitRun(datasetResults: unknown): string | null {
  if (!Array.isArray(datasetResults)) return null;
  for (const r of datasetResults as Array<Record<string, unknown>>) {
    if (r?.name !== MAANDLAAG_RIJ) continue;
    const laag = r.laag as Record<string, unknown> | undefined;
    const tz = laag && typeof laag.tijdzone === "string" ? laag.tijdzone.trim() : "";
    if (tz) return tz;
  }
  return null;
}

/**
 * De stand per klant uit sync_runs-rijen (elke volgorde). De tijdzone uit de NIEUWSTE run die hem draagt; laatste
 * geslaagd: de nieuwste met status success of partial; laatste poging: de nieuwste, welke status ook. Puur.
 */
export function nachtStandUitRuns(
  runs: ReadonlyArray<{ client_id?: unknown; started_at?: unknown; status?: unknown; dataset_results?: unknown }>,
): Map<string, NachtKlantStand> {
  const uit = new Map<string, NachtKlantStand & { tzOp: string | null }>();
  for (const r of runs) {
    const id = typeof r.client_id === "string" ? r.client_id : null;
    const start = typeof r.started_at === "string" && Number.isFinite(Date.parse(r.started_at)) ? r.started_at : null;
    if (!id || !start) continue;
    const s = uit.get(id) ?? { tijdzone: null, laatsteGedraaid: null, laatstePoging: null, tzOp: null };
    const later = (a: string | null) => a === null || Date.parse(start) > Date.parse(a);
    if (later(s.laatstePoging)) s.laatstePoging = start;
    if ((r.status === "success" || r.status === "partial") && later(s.laatsteGedraaid)) s.laatsteGedraaid = start;
    const tz = tijdzoneUitRun(r.dataset_results);
    if (tz && later(s.tzOp)) { s.tijdzone = tz; s.tzOp = start; }
    uit.set(id, s);
  }
  return new Map([...uit].map(([id, s]) => [id, { tijdzone: s.tijdzone, laatsteGedraaid: s.laatsteGedraaid, laatstePoging: s.laatstePoging }]));
}

/**
 * De tijdzone van een bureau voor de ontdekking: de meest voorkomende accounttijdzone van zijn klanten (gelijke stand:
 * alfabetisch), zonder klanten met een bekende tijdzone STANDAARD_TIJDZONE. Puur.
 */
export function bureauTijdzone(tijdzones: ReadonlyArray<string | null | undefined>): string {
  const tel = new Map<string, number>();
  for (const t of tijdzones) {
    if (!t || geldigeTijdzone(t) !== t) continue;
    tel.set(t, (tel.get(t) ?? 0) + 1);
  }
  const gesorteerd = [...tel].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return gesorteerd[0]?.[0] ?? STANDAARD_TIJDZONE;
}

/** Het venster van de ontdekking: het uur vóór de nachtsync, lokaal [02:00, 03:00) in de tijdzone van het bureau. */
export const ONTDEKKING_VENSTER = { vanUur: NACHT_VAN_UUR - 1, totUur: NACHT_VAN_UUR } as const;

/**
 * Welke bureaus deze uurrun ontdekken (app/api/cron/google-ontdekking): per bureau één keer per lokale dag, in het uur
 * vóór de nachtsync in de tijdzone van het bureau (bureauTijdzone van zijn klanten), plus hetzelfde vangnet als de
 * nachtsync. `laatsteRun`/`laatstePoging` komen uit google_ontdekking_stand (migratie 124). Puur.
 */
export function ontdekkingKeuze(
  nuMs: number,
  bureaus: ReadonlyArray<{ agencyId: string; tijdzone: string | null; laatsteRun: string | null; laatstePoging: string | null }>,
): { draaien: string[]; wachten: string[] } {
  const draaien: string[] = [];
  const wachten: string[] = [];
  for (const b of bureaus) {
    const besluit = nachtBesluit(nuMs, { tijdzone: b.tijdzone, laatsteGedraaid: b.laatsteRun, laatstePoging: b.laatstePoging }, ONTDEKKING_VENSTER);
    (besluit.mee ? draaien : wachten).push(b.agencyId);
  }
  return { draaien, wachten };
}

/**
 * Begrenst de klanten van deze uurrun op het budget van de quotumdag (zie NACHTSYNC_OPERATIES_PER_QUOTUMDAG in
 * lib/sync/quotum.ts): `gebruikt` is de schatting van wat de cron deze quotumdag al startte, elke klant kost
 * `perNacht` (een bestaande klant) of `perEerste` (nooit geprobeerd). Wat niet meer past, wacht op de volgende
 * quotumdag (en het vangnet pakt hem dan). Puur; de volgorde blijft.
 */
export function begrensOpQuotumdag<K>(
  klanten: readonly K[],
  opts: { gebruikt: number; plafond: number; perNacht: number; perEerste: number; isEerste: (k: K) => boolean },
): { draaien: K[]; uitgesteld: K[] } {
  let som = opts.gebruikt;
  const draaien: K[] = [];
  const uitgesteld: K[] = [];
  for (const k of klanten) {
    const kost = opts.isEerste(k) ? opts.perEerste : opts.perNacht;
    if (som + kost > opts.plafond) { uitgesteld.push(k); continue; }
    som += kost;
    draaien.push(k);
  }
  return { draaien, uitgesteld };
}

/** Of de kanaalronde (Meta, LinkedIn, Microsoft) in deze uurrun draait: eens per dag, op KANAAL_UUR_UTC. */
export const KANAAL_UUR_UTC = 2;
export function kanaalUur(nuMs: number): boolean {
  return new Date(nuMs).getUTCHours() === KANAAL_UUR_UTC;
}

/**
 * Code Rood "logisch na de nachtsync" (app/api/cron/evaluate-code-rood, ?na_nachtsync=true; die cron staat niet in
 * vercel.json, besluit eigenaar): alleen de klanten waarvan de laatste geslaagde run in de laatste `minuten` startte. Zo
 * rekent een uurlijkse Code Rood (bijvoorbeeld op minuut 50, na de nachtsync van minuut 7) elke klant één keer per
 * nacht door, direct op een afgesloten gisteren in zijn eigen tijdzone. Puur.
 */
export function naNachtsync(standen: ReadonlyMap<string, NachtKlantStand>, nuMs: number, minuten = 60): Set<string> {
  const uit = new Set<string>();
  for (const [id, s] of standen) {
    const t = ms(s.laatsteGedraaid);
    if (t !== null && t <= nuMs && nuMs - t < minuten * 60_000) uit.add(id);
  }
  return uit;
}
