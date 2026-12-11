// De nachtsync per ACCOUNTtijdzone (taak 33; besluit eigenaar 11 december 2026, met Basic-toegang): elk Google-account
// synct 's nachts tussen 01:00 en 03:00 in zijn EIGEN tijdzone (customer.time_zone), zodat "gisteren" daar afgesloten is.
// Automatisch, geen keuze voor de gebruiker. Puur en zonder imports; de cron (app/api/sync/cron/route.ts) leest de stand
// (lib/sync/nacht-stand-lezen.ts) en voert uit.
//
// 01:00-03:00 EN NIET 03:00-05:00 (besluit eigenaar 11 december 2026, dezelfde dag): "Kunnen we 01:00 tot 03:00 doen? Dan
// is er ook nog tijd om later in de nacht de cron op alle accounts te hebben voor de analyses zodat die al klaar staan
// voor de dag begint." Na de nachtsync volgt per account het analysevenster, lokaal [ANALYSE_VAN_UUR, ANALYSE_TOT_UUR) =
// [03:00, 07:00) (lib/scheduler/sop-venster.ts, de cron /api/cron/trigger-sops, die nog NIET gepland staat).
//
// WAAROM. Tot 11 december 2026 draaide de nachtsync voor iedereen om 08:15 UTC (na de quotumreset van Google, middernacht
// Pacific). Voor een Nederlands account is dat 09:15: gisteren is dan afgesloten, maar voor een account in Los Angeles
// is 08:15 UTC 00:15 lokaal (gisteren loopt nog bijna een etmaal) en voor een account in Sydney 19:15 (de helft van
// vandaag staat er al in). Met Basic (15.000 operaties per dag) hoeft de nachtsync niet meer na de reset te wachten:
// er is ruimte genoeg op elk uur van de quotumdag (zie NACHTSYNC_OPERATIES_PER_QUOTUMDAG in lib/sync/quotum.ts).
//
// HOE. De cron draait ELK UUR (NACHTSYNC_SCHEMA "7 * * * *" in lib/sync/quotum.ts en vercel.json). Per uurrun doet een
// klant mee (nachtsyncKeuze) als:
//   - VENSTER: sinds de lokale middernacht van zijn account is tussen NACHT_VAN_UUR en NACHT_TOT_UUR uur verstreken
//     ([1 uur, 3 uur), op een gewone dag 01:00-03:00 op de klok), en er is voor de lokale datum van vandaag nog geen
//     geslaagde run. Twee kansen per nacht: wat om 01:07 faalde, niet meer startte (tijdbudget, quotum) of DEELS slaagde,
//     probeert het om 02:07 opnieuw. Een deels geslaagde run (partial: een dataset kreeg een 429, 503 of time-out) krijgt
//     die tweede kans eenmalig: na twee pogingen op dezelfde lokale dag telt hij als gedraaid (review 11 december 2026:
//     anders bleef een gat in de dagtabel tot de volgende nacht staan). Een account met een offset van een half of
//     driekwart uur (India +5:30, Nepal +5:45) valt op :37 of :52, nog steeds binnen het venster.
//   - INHAAL: na het venster (NACHT_TOT_UUR of meer uren na middernacht, tot de volgende) en vandaag lokaal nog niet
//     gedraaid, met dezelfde herpoging-rem als het vangnet. Zo wordt een gemiste nacht (twee keer doorgeschoven, of een
//     deploy nadat het venster van die dag al voorbij was) dezelfde dag ingehaald in plaats van na 27 uur (review
//     11 december 2026: een deploy om 20:00 UTC liet Tokio tot het vangnet wachten, 27,87 uur).
//   - VANGNET: de laatste geslaagde run is meer dan VANGNET_UUR (27) uur oud (of er is er nooit een), en de laatste
//     poging is minstens HERPOGING_UUR (6) uur oud. Zo wordt een klant die in beide nachtkansen faalde of niet paste
//     nooit gemist, maar ook niet elk uur opnieuw geprobeerd (een kapotte koppeling kost dan 4 pogingen per dag, niet 24).
//     27 uur: de langste gewone afstand is 26 uur (de tweede kans, 02:07, na een eerste kans van gisteren 01:07, op de
//     dag na de nacht dat de klok een uur terug gaat); daarboven is er echt iets gemist.
//
// HET VENSTER TELT UREN SINDS MIDDERNACHT, NIET HET UUR OP DE KLOK (zomertijd). De wissel valt in Europa en Amerika om
// 02:00 of 03:00 lokaal, midden in 01:00-03:00. Op de klok had de nacht van het vooruitzetten maar één kans (01:07, daarna
// is het meteen 03:07) en die van het terugzetten drie (01:07, 02:07 zomertijd, 02:07 wintertijd). Met de verstreken tijd
// sinds de lokale middernacht (sindsLokaleMiddernachtMs) heeft elke nacht precies twee kansen, en draait er hoogstens één
// geslaagde run per lokale datum (de sleutel hieronder):
//   - Europe/Amsterdam, vooruit op 28 maart 2027 (02:00 CET -> 03:00 CEST): 00:07 UTC = 01:07 CET, 01:07 UTC = 03:07 CEST
//     (2 uur en 7 minuten na middernacht: de tweede kans).
//   - Europe/Amsterdam, terug op 25 oktober 2026 (03:00 CEST -> 02:00 CET): 23:07 UTC = 01:07 CEST, 00:07 UTC = 02:07
//     CEST; 01:07 UTC (02:07 CET, 3 uur en 7 minuten na middernacht) valt erbuiten.
//   - America/Los_Angeles, vooruit op 14 maart 2027: 09:07 UTC = 01:07 PST, 10:07 UTC = 03:07 PDT.
//   - America/Los_Angeles, terug op 1 november 2026: 08:07 UTC = 01:07 PDT, 09:07 UTC = 01:07 PST; 10:07 UTC (02:07 PST)
//     valt erbuiten.
// lib/sync/__nacht_tijdzone_test.ts (N7) speelt die vier nachten uur voor uur af.
//
// DE SLEUTEL IS DE LOKALE DATUM. "Voor vandaag al gedraaid" is: de start van de laatste geslaagde run valt, in de
// tijdzone van het account, op dezelfde datum als nu. Elke trigger telt (de cron, de knop van de platformbeheerder, een
// eerste sync): elke geslaagde run na middernacht lokaal heeft gisteren afgesloten.
//
// DE OVERGANG (vanaf het vaste 08:15 UTC). Geen dubbele dag; een gemist venster haalt de inhaalregel dezelfde dag in:
//   - Europe/Amsterdam: laatste oude run 08:15 UTC = 09:15 lokaal op dag D; de volgende 01:07 lokaal op D+1 (~16 uur
//     later). Geen dubbele: op D zelf staat er al een geslaagde run.
//   - America/Los_Angeles: laatste oude run 08:15 UTC = 00:15 lokaal op D; het venster van D (01:07 lokaal) ziet die
//     run op dezelfde datum en slaat over; op D+1 om 01:07 lokaal (09:07 UTC) draait hij, 24,9 uur later.
//   - Asia/Tokyo: laatste oude run 17:15 lokaal op D; het venster van D+1 om 01:07 lokaal (8 uur later) draait: om
//     17:15 was D nog niet afgesloten, dus die tweede run is nodig. Valt de deploy NA dat venster (bijvoorbeeld 20:00
//     UTC = 05:00 lokaal op D+1), dan draait hij om 05:07 lokaal via de inhaalregel.
//   - DE EERSTE NACHT kent nog geen enkele run een tijdzone (`laag.tijdzone` staat pas op de runs van na de deploy): dan
//     telt iedereen als Europe/Amsterdam (STANDAARD_TIJDZONE) en draaien alle accounts in het Amsterdamse venster. Een
//     account in Los Angeles draait die nacht dus om 16:07 lokaal (een extra run, gisteren afgesloten maar vandaag half),
//     leert daarbij zijn tijdzone, en draait vanaf de nacht erna om 01:07 lokaal. De tabel hierboven geldt dus vanaf de
//     tweede nacht.
// De vensters van de sync zelf zijn zelfherstellend (de dagopslag loopt 30 dagen na, de maandlaag vraagt de lopende en
// de vorige maand, alles idempotent): een dubbele run kost alleen operaties, een gemiste dag haalt de naloop in.
//
// ZONDER BEKENDE TIJDZONE: STANDAARD_TIJDZONE (Europe/Amsterdam), dezelfde terugval als lib/api/google-ads.ts bij de
// accountlijsten. De tijdzone komt uit de maandvraag FROM customer (customer.time_zone, 0 operaties) en staat op de rij
// van de maandlaag in sync_runs.dataset_results (`laag.tijdzone`); een nieuw account heeft hem na zijn eerste sync.

/** De terugval als de tijdzone van een account (nog) niet bekend of niet geldig is. */
export const STANDAARD_TIJDZONE = "Europe/Amsterdam";
/** Het nachtvenster in uren sinds de lokale middernacht: [van, tot). Op een gewone dag 01:00-03:00 op de klok. */
export const NACHT_VAN_UUR = 1;
export const NACHT_TOT_UUR = 3;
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

const OPMAAK = new Map<string, Intl.DateTimeFormat>();
function opmaak(tz: string): Intl.DateTimeFormat {
  const zone = geldigeTijdzone(tz);
  let f = OPMAAK.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    OPMAAK.set(zone, f);
  }
  return f;
}

/** De lokale datum (YYYY-MM-DD) en het lokale uur (0-23) van `ms` in `tz`. */
export function lokaal(ms: number, tz: string): { datum: string; uur: number; minuut: number } {
  const delen = opmaak(tz).formatToParts(new Date(ms));
  const deel = (t: string) => delen.find((d) => d.type === t)?.value ?? "00";
  return { datum: `${deel("year")}-${deel("month")}-${deel("day")}`, uur: Number(deel("hour")) % 24, minuut: Number(deel("minute")) };
}

/**
 * Hoeveel ms er sinds het begin van de lokale datum van `nuMs` in `tz` verstreken is: echte tijd, niet het uur op de klok.
 * Op de nacht van het vooruitzetten is 03:07 zomertijd 2 uur en 7 minuten na middernacht, op die van het terugzetten is
 * 02:07 wintertijd 3 uur en 7 minuten. Het begin van de dag is het eerste moment met die lokale datum (ook in een zone
 * die om middernacht wisselt); gezocht per minuut, binnen 27 uur terug. Puur.
 */
export function sindsLokaleMiddernachtMs(nuMs: number, tz: string): number {
  const MIN = 60_000;
  const datum = lokaal(nuMs, tz).datum;
  let hoog = Math.floor(nuMs / MIN); // een lokale datum begint altijd op een hele minuut
  let laag = hoog - 27 * 60; // 27 uur terug is het zeker een eerdere datum
  while (hoog - laag > 1) {
    const midden = Math.floor((laag + hoog) / 2);
    if (lokaal(midden * MIN, tz).datum === datum) hoog = midden;
    else laag = midden;
  }
  return nuMs - hoog * MIN;
}

/** De stand van één klant voor de planning: tijdzone, laatste geslaagde (of deels geslaagde) run en laatste poging. */
export interface NachtKlantStand {
  tijdzone: string | null;
  /** started_at van de nieuwste run met status success of partial (het vangnet). */
  laatsteGedraaid: string | null;
  /** started_at van de nieuwste run, welke status ook. */
  laatstePoging: string | null;
  /** started_at van de nieuwste run met status success (het venster). Ontbreekt: gelijk aan laatsteGedraaid. */
  laatsteVolledig?: string | null;
  /** started_at van de recente runs (elke status): het aantal pogingen per lokale dag. Ontbreekt: onbekend. */
  pogingen?: readonly string[];
}

export type NachtReden = "venster" | "vangnet" | "inhaal";
export type NachtWacht = "al_gedraaid" | "buiten_venster" | "herpoging";

const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/**
 * Doet deze klant nu mee? Puur. `venster` is het nachtvenster in uren sinds de lokale middernacht (standaard [1, 3):
 * 01:00-03:00); de ontdekking gebruikt hetzelfde besluit met een eigen venster ([0, 1): 00:00-01:00, vóór de nachtsync).
 */
export function nachtBesluit(
  nuMs: number,
  stand: NachtKlantStand | null | undefined,
  venster: { vanUur: number; totUur: number } = { vanUur: NACHT_VAN_UUR, totUur: NACHT_TOT_UUR },
  opts: { inhaal?: boolean } = {},
): { mee: true; reden: NachtReden; tijdzone: string } | { mee: false; reden: NachtWacht; tijdzone: string } {
  const tijdzone = geldigeTijdzone(stand?.tijdzone);
  const nu = lokaal(nuMs, tijdzone);
  const gedraaid = ms(stand?.laatsteGedraaid ?? null);
  const volledig = stand && stand.laatsteVolledig !== undefined ? ms(stand.laatsteVolledig) : gedraaid;
  const poging = ms(stand?.laatstePoging ?? null);
  const vandaag = (t: number | null) => t !== null && t <= nuMs && lokaal(t, tijdzone).datum === nu.datum;
  // Gedraaid voor vandaag: een geslaagde run, of een deels geslaagde na twee pogingen vandaag (de tweede kans is
  // eenmalig). Zonder de lijst pogingen (oude aanroepers) telt een deels geslaagde run zoals vroeger meteen.
  const pogingenVandaag = stand?.pogingen ? stand.pogingen.filter((p) => vandaag(ms(p))).length : Infinity;
  if (vandaag(volledig) || (vandaag(gedraaid) && pogingenVandaag >= 2)) return { mee: false, reden: "al_gedraaid", tijdzone };
  const uren = sindsLokaleMiddernachtMs(nuMs, tijdzone) / UUR_MS;
  if (uren >= venster.vanUur && uren < venster.totUur) return { mee: true, reden: "venster", tijdzone };
  const herpogingOk = poging === null || nuMs - poging >= HERPOGING_UUR * UUR_MS;
  const teOud = gedraaid === null || nuMs - gedraaid > VANGNET_UUR * UUR_MS;
  if (teOud && herpogingOk) return { mee: true, reden: "vangnet", tijdzone };
  if ((opts.inhaal ?? true) && uren >= venster.totUur && herpogingOk) return { mee: true, reden: "inhaal", tijdzone };
  if (!teOud) return { mee: false, reden: "buiten_venster", tijdzone };
  return { mee: false, reden: "herpoging", tijdzone };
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
 * gedraaid: de nieuwste met status success of partial; laatste volledig: de nieuwste met status success; laatste poging:
 * de nieuwste, welke status ook; pogingen: elke start. Puur.
 */
export function nachtStandUitRuns(
  runs: ReadonlyArray<{ client_id?: unknown; started_at?: unknown; status?: unknown; dataset_results?: unknown }>,
): Map<string, NachtKlantStand> {
  const uit = new Map<string, { tijdzone: string | null; laatsteGedraaid: string | null; laatstePoging: string | null; laatsteVolledig: string | null; pogingen: string[]; tzOp: string | null }>();
  for (const r of runs) {
    const id = typeof r.client_id === "string" ? r.client_id : null;
    const start = typeof r.started_at === "string" && Number.isFinite(Date.parse(r.started_at)) ? r.started_at : null;
    if (!id || !start) continue;
    const s = uit.get(id) ?? { tijdzone: null, laatsteGedraaid: null, laatstePoging: null, laatsteVolledig: null, pogingen: [], tzOp: null };
    const later = (a: string | null) => a === null || Date.parse(start) > Date.parse(a);
    if (later(s.laatstePoging)) s.laatstePoging = start;
    if ((r.status === "success" || r.status === "partial") && later(s.laatsteGedraaid)) s.laatsteGedraaid = start;
    if (r.status === "success" && later(s.laatsteVolledig)) s.laatsteVolledig = start;
    s.pogingen.push(start);
    const tz = tijdzoneUitRun(r.dataset_results);
    if (tz && later(s.tzOp)) { s.tijdzone = tz; s.tzOp = start; }
    uit.set(id, s);
  }
  return new Map([...uit].map(([id, s]) => [id, {
    tijdzone: s.tijdzone, laatsteGedraaid: s.laatsteGedraaid, laatstePoging: s.laatstePoging, laatsteVolledig: s.laatsteVolledig, pogingen: s.pogingen,
  }]));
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

/** Het venster van de ontdekking: het uur vóór de nachtsync, lokaal [00:00, 01:00) in de tijdzone van het bureau. */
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
    // Zonder inhaalregel: de ontdekking hoort vóór de nachtsync, niet erna (het vangnet blijft).
    const besluit = nachtBesluit(nuMs, { tijdzone: b.tijdzone, laatsteGedraaid: b.laatsteRun, laatstePoging: b.laatstePoging }, ONTDEKKING_VENSTER, { inhaal: false });
    (besluit.mee ? draaien : wachten).push(b.agencyId);
  }
  return { draaien, wachten };
}

/**
 * Begrenst de klanten van deze uurrun op het budget van de quotumdag (zie NACHTSYNC_OPERATIES_PER_QUOTUMDAG in
 * lib/sync/quotum.ts). `gebruikt` is de schatting van wat de cron deze quotumdag al startte, met elke eerste sync als
 * `perEerste` en elke andere run als `perNacht` (leesCronRunsDezeQuotumdag telt ze apart). Twee regels (review
 * 11 december 2026; vóór die dag telde elke eerdere run als `perNacht` en gold de grens van eerste syncs per UURRUN, zodat
 * een groot nieuw MCC tot 98 eerste syncs per quotumdag kon starten en het quotum na ~58 op was):
 *   1. BESTAANDE KLANTEN GAAN VOOR. Eerst de bestaande klanten (in volgorde), dan de eerste syncs. Een eerste sync die
 *      niet start, kost ook geen budget: er wordt niets gereserveerd voor wie daarna toch niet draait.
 *   2. EERSTE SYNCS PER QUOTUMDAG: hoogstens `maxEerste` min wat de cron deze quotumdag al aan eerste syncs startte
 *      (`eersteAlGestart`). Wat erboven valt, staat in `eersteUitgesteld` (blijft nooit gesynct en komt de volgende
 *      quotumdag vooraan).
 * Wat niet meer in het budget past, staat in `uitgesteld` (de volgende quotumdag; het vangnet pakt hem dan). Puur.
 */
export function begrensOpQuotumdag<K>(
  klanten: readonly K[],
  opts: { gebruikt: number; plafond: number; perNacht: number; perEerste: number; isEerste: (k: K) => boolean; maxEerste: number; eersteAlGestart: number },
): { draaien: K[]; uitgesteld: K[]; eersteUitgesteld: K[] } {
  let som = opts.gebruikt;
  let eersteRuimte = Math.max(0, opts.maxEerste - opts.eersteAlGestart);
  const draaien: K[] = [];
  const uitgesteld: K[] = [];
  const eersteUitgesteld: K[] = [];
  for (const k of klanten.filter((x) => !opts.isEerste(x))) {
    if (som + opts.perNacht > opts.plafond) { uitgesteld.push(k); continue; }
    som += opts.perNacht;
    draaien.push(k);
  }
  for (const k of klanten.filter((x) => opts.isEerste(x))) {
    if (eersteRuimte <= 0) { eersteUitgesteld.push(k); continue; }
    if (som + opts.perEerste > opts.plafond) { uitgesteld.push(k); continue; }
    som += opts.perEerste;
    eersteRuimte--;
    draaien.push(k);
  }
  return { draaien, uitgesteld, eersteUitgesteld };
}

/**
 * Of de kanaalronde (Meta, LinkedIn, Microsoft) in deze uurrun draait: eens per dag, op KANAAL_UUR_UTC. 10:07 UTC (review
 * 11 december 2026; was 02:07): niet in het Amsterdamse nachtvenster (00:00-02:00 UTC in de winter, 23:00-01:00 in de
 * zomer), waar Google zonder kanaalronde het hele tijdbudget krijgt (cron-planning.ts, verdeelTijdbudget), en na
 * middernacht lokaal tot en met Hawaii (00:07 HST, 02:07 PST, 03:07 PDT): de kanaalruns vragen tot todayUTC() en de
 * datastand telt alles vóór de UTC-datum van de sync als afgesloten; om 02:07 UTC was dat voor een account in Los Angeles
 * een dag met 6 uur. Beperking: een kanaalaccount ten oosten van UTC+10 (Sydney 21:07, Auckland 23:07) heeft om 10:07
 * UTC al een deel van de volgende lokale dag; die rij ligt op of na de UTC-datum van de sync en telt dus niet als vol.
 * Per kanaalaccount in zijn eigen tijdzone (zoals Google) is de volgende stap; de kanaalaccounts hebben vandaag geen
 * opgeslagen tijdzone (0 kanaalkoppelingen op 11 december 2026).
 */
export const KANAAL_UUR_UTC = 10;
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
