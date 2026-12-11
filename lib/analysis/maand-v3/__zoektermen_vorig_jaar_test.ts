// De zoektermen van dezelfde maand vorig jaar in de maandanalyse: live bij Google, niet bewaard
// (lib/analysis/maand-v3/zoektermen-vorig-jaar.ts, besluit eigenaar 11 december 2026), en het oordeel daarover in de
// volledigheidspoort (lib/sync/volledigheid.ts: "live opgehaald" of "live niet gelukt", nooit een gat).
// GEEN NETWERK: Google is de nep-API van lib/sync/__nep_api.ts; de teller van het dagplafond een kleine nep-database.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__zoektermen_vorig_jaar_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installeerNepFetch, maakCheck, type NepRegel, type NepVerzoek } from "../../sync/__nep_api";
import {
  vorigJaarVenster, totalenUitGoogle, totalenUitMaandtabel, vergelijkZoektermen, zoektermenJaarOpJaarSectie, leesZoektermenVorigJaar,
  ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT, ZOEKTERMEN_VORIG_JAAR_OPERATIES, type TermTotaal,
} from "./zoektermen-vorig-jaar";
import {
  zoektermenVorigJaarOordeel, isGat, analyseStartbesluit, databasisBlok, onterechteOntbreekt, beoordeelVolledigheid, VERWACHT, BENODIGD,
  ZOEKTERMEN_VORIG_JAAR, ECHT_NIET_BESCHIKBAAR, type VolledigheidInvoer, type Bereik,
} from "../../sync/volledigheid";
import { metExtraOordeel } from "../../sync/volledigheid-lezen";
import { LIVE_LEZING_EVENT, LIVE_PLAFOND_PER_QUOTUMDAG } from "../../sync/quotum";
import { operatiesUitSleutel, tellerSleutel } from "../../sync/live-plafond";
import type { GoogleToegang } from "../../tenancy/credentials";

const { check, uitslag } = maakCheck();
const WORTEL = join(__dirname, "..", "..", "..");
const lees = (rel: string) => readFileSync(join(WORTEL, rel), "utf8");

const MIDDAG = Date.UTC(2026, 11, 10, 14, 0);
/** Een oordeelregel van het Databasis-blok met dit label (de instructieregel noemt alle labels en telt niet). */
const heeftRegel = (blok: string, label: string) => blok.split("\n").some((l) => l.startsWith("- ") && l.includes(`[${label}]`));

// ── Nep-database: alleen de teller (alerts_log); elke schrijfactie wordt per tabel bijgehouden ─────────────────────
type Rij = Record<string, unknown>;
class NepDb {
  rijen: Record<string, Rij[]> = { alerts_log: [] };
  geschreven = new Set<string>();
  private volgnr = 0;
  from(tabel: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;
    const filters: ((r: Rij) => boolean)[] = [];
    let actie: "select" | "insert" | "delete" | "update" = "select";
    let nieuw: Rij | null = null;
    let patch: Rij | null = null;
    let enkel = false;
    const q = {
      select() { return q; },
      eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return q; },
      gte(k: string, v: string) { filters.push((r) => String(r[k]) >= v); return q; },
      like(k: string, p: string) { const b = p.replace(/%$/, ""); filters.push((r) => String(r[k]).startsWith(b)); return q; },
      order() { return q; },
      limit() { return q; },
      single() { enkel = true; return q; },
      maybeSingle() { enkel = true; return q; },
      insert(r: Rij) { actie = "insert"; nieuw = { id: `id${++db.volgnr}`, ...r }; db.geschreven.add(tabel); return q; },
      upsert() { db.geschreven.add(tabel); return q; },
      delete() { actie = "delete"; return q; },
      update(p: Rij) { actie = "update"; patch = p; db.geschreven.add(tabel); return q; },
      then(ok: (v: unknown) => unknown) {
        const lijst = db.rijen[tabel] ?? (db.rijen[tabel] = []);
        if (actie === "insert") { lijst.push(nieuw!); return Promise.resolve(ok({ data: enkel ? nieuw : [nieuw], error: null })); }
        if (actie === "delete") { db.rijen[tabel] = lijst.filter((r) => !filters.every((f) => f(r))); return Promise.resolve(ok({ data: null, error: null })); }
        if (actie === "update") { for (const r of lijst) if (filters.every((f) => f(r))) Object.assign(r, patch); return Promise.resolve(ok({ data: null, error: null })); }
        const uit = lijst.filter((r) => filters.every((f) => f(r)));
        return Promise.resolve(ok({ data: enkel ? uit[0] ?? null : uit, error: null }));
      },
    };
    return q;
  }
  gebruikt(): number {
    return this.rijen.alerts_log.filter((r) => r.event_type === LIVE_LEZING_EVENT).reduce((s, r) => s + operatiesUitSleutel(String(r.dedupe_key)), 0);
  }
}

const CREDS = { clientId: "c", clientSecret: "s", refreshToken: "zoekterm-vj", managerCustomerId: "999-000-1111" };
const toegangOk = async (): Promise<GoogleToegang> => ({ ok: true, credentials: CREDS, agencyId: "bureau-1" });
const toegangNee = async (): Promise<GoogleToegang> => ({ ok: false, toestand: "niet_gekoppeld", agencyId: "bureau-1", melding: "x", reden: "y", opnieuwKoppelen: true } as unknown as GoogleToegang);
const account = async () => "123-456-7890";

const GEHEIME_FOUTTEKST = "INTERNAL quota detail 7b2f developer token";
const STROOM = [
  {
    results: [
      { campaign: { name: "Search NL", advertisingChannelType: "SEARCH" }, searchTermView: { searchTerm: "leren bank" }, metrics: { impressions: "100", clicks: "20", costMicros: "30000000", conversions: 3 } },
      // Dezelfde term in een andere advertentiegroep, andere hoofdletters: één term.
      { campaign: { name: "Search NL", advertisingChannelType: "SEARCH" }, searchTermView: { searchTerm: "Leren Bank" }, metrics: { impressions: "50", clicks: "5", costMicros: "10000000", conversions: 1 } },
      { campaign: { name: "Shopping", advertisingChannelType: "SHOPPING" }, searchTermView: { searchTerm: "hoekbank cognac" }, metrics: { impressions: "400", clicks: "40", costMicros: "50000000", conversions: 0 } },
    ],
  },
];
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
const tokenRegel: NepRegel = { naam: "token", past: (v) => v.url === "https://oauth2.googleapis.com/token", antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } };
const nep = installeerNepFetch([tokenRegel, { naam: "stroom", past: isStroom, antwoord: { json: STROOM } }]);

async function main(): Promise<void> {
  console.log("1. Het venster: dezelfde maand een jaar eerder");
  const nov = vorigJaarVenster("2026-11");
  check("nov 2026 -> 1 t/m 30 nov 2025", nov.maand === "2025-11" && nov.van === "2025-11-01" && nov.tot === "2025-11-30", JSON.stringify(nov));
  const feb = vorigJaarVenster("2025-02");
  check("feb 2025 -> feb 2024 tot en met de 29e (schrikkeljaar)", feb.tot === "2024-02-29", JSON.stringify(feb));
  check("jan 2026 -> jan 2025", vorigJaarVenster("2026-01").van === "2025-01-01");

  console.log("2. De live lezing via de nep-API, onder het echte dagplafond");
  {
    const db = new NepDb();
    const uit = await leesZoektermenVorigJaar(db as never, "gads-1", "2026-11", { toegang: toegangOk, accountId: account, terugtest: () => false, nuMs: MIDDAG });
    await nep.wachtTotStil();
    const stromen = nep.verzoeken.filter(isStroom);
    check("precies één Google-vraag (1 operatie)", stromen.length === 1 && ZOEKTERMEN_VORIG_JAAR_OPERATIES === 1, String(stromen.length));
    const query = String((JSON.parse(stromen[0]?.body ?? "{}") as { query?: string }).query ?? "");
    check("de vraag is search_term_view over de maand van vorig jaar", /FROM\s+search_term_view/.test(query) && query.includes("'2025-11-01' AND '2025-11-30'"), query);
    check("geen maand- of matchsegment (één som per term per advertentiegroep)", !/segments\.(month|search_term_match_type)/.test(query), query);
    check("op het account van de klant, via het MCC van het bureau", stromen[0]?.url.includes("customers/1234567890/") && stromen[0]?.headers["login-customer-id"] === "9990001111", JSON.stringify(stromen[0]?.headers));
    check("gelukt, per term opgeteld (hoofdletters gelijk)", uit.ok && uit.maand === "2025-11" && uit.termen.length === 2
      && uit.ok && uit.termen.find((t) => t.term.toLowerCase() === "leren bank")?.conversions === 4, JSON.stringify(uit));
    check("de teller kreeg 1 operatie (metLivePlafond)", db.gebruikt() === 1, String(db.gebruikt()));
    check("NIET OPGESLAGEN: alleen de teller (alerts_log) is beschreven", [...db.geschreven].every((t) => t === "alerts_log"), JSON.stringify([...db.geschreven]));
    check("geen verzoek zonder regel", nep.onbekend.length === 0);
  }

  console.log("3. Lukt het niet: één vaste zin, geen ruwe fout, geen Google-vraag waar die niet hoort");
  {
    // Een fout van Google (500 met een tekst die nooit naar de gebruiker mag).
    nep.zet([tokenRegel, { naam: "stroom-fout", past: isStroom, antwoord: { status: 500, tekst: GEHEIME_FOUTTEKST } }]);
    const db = new NepDb();
    const uit = await leesZoektermenVorigJaar(db as never, "gads-1", "2026-11", { toegang: toegangOk, accountId: account, terugtest: () => false, nuMs: MIDDAG });
    await nep.wachtTotStil();
    check("fout van Google: niet gelukt met de vaste zin", !uit.ok && uit.zin === ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT, JSON.stringify(uit));
    check("fout van Google: de ruwe tekst staat nergens in de uitkomst", !JSON.stringify(uit).includes(GEHEIME_FOUTTEKST));
    check("fout van Google: de sectie voor het model noemt de vaste zin, niet de fout", (() => {
      const s = zoektermenJaarOpJaarSectie(uit, [], "2026-11");
      return s.includes(ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT) && !s.includes(GEHEIME_FOUTTEKST) && /geen ontbrekende data/.test(s);
    })());
    check("fout van Google: een geweigerd verzoek telt bij Google ook (de reservering blijft)", db.gebruikt() === 1, String(db.gebruikt()));

    nep.zet([tokenRegel, { naam: "stroom", past: isStroom, antwoord: { json: STROOM } }]);
    // Het plafond vol: geen Google-vraag.
    const vol = new NepDb();
    vol.rijen.alerts_log.push({ id: "x", event_type: LIVE_LEZING_EVENT, dedupe_key: tellerSleutel("ander", "k", LIVE_PLAFOND_PER_QUOTUMDAG), sent_at: new Date(MIDDAG - 60_000).toISOString() });
    const p = await leesZoektermenVorigJaar(vol as never, "gads-1", "2026-11", { toegang: toegangOk, accountId: account, terugtest: () => false, nuMs: MIDDAG });
    await nep.wachtTotStil();
    check("plafond vol: niet gelukt, vaste zin, geen Google-vraag", !p.ok && p.zin === ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT && nep.verzoeken.filter(isStroom).length === 0, JSON.stringify(p));

    const g = await leesZoektermenVorigJaar(new NepDb() as never, "gads-1", "2026-11", { toegang: toegangNee, accountId: account, terugtest: () => false, nuMs: MIDDAG });
    check("geen koppeling: niet gelukt, vaste zin, geen Google-vraag", !g.ok && g.zin === ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT && nep.verzoeken.filter(isStroom).length === 0);
    const a = await leesZoektermenVorigJaar(new NepDb() as never, "gads-1", "2026-11", { toegang: toegangOk, accountId: async () => null, terugtest: () => false, nuMs: MIDDAG });
    check("geen account-id: niet gelukt, geen Google-vraag", !a.ok && nep.verzoeken.filter(isStroom).length === 0);
    const t = await leesZoektermenVorigJaar(new NepDb() as never, "gads-1", "2026-11", { toegang: toegangOk, accountId: account, terugtest: () => true, nuMs: MIDDAG });
    check("terugtest: niet gelukt, geen Google-vraag", !t.ok && nep.verzoeken.filter(isStroom).length === 0);
    const w = await leesZoektermenVorigJaar(new NepDb() as never, "gads-1", "2026-11", { toegang: async () => { throw new Error("db weg"); }, accountId: account, terugtest: () => false, nuMs: MIDDAG });
    check("een worp onderweg: niet gelukt, gooit niet", !w.ok && w.zin === ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT);
  }

  console.log("4. De vergelijking: alleen afgeleide lijsten");
  {
    const vorig: TermTotaal[] = [
      { term: "leren bank", impressions: 100, clicks: 25, cost: 40, conversions: 4 },
      { term: "bank kopen", impressions: 200, clicks: 30, cost: 50, conversions: 6 },
      { term: "tuinset winter", impressions: 500, clicks: 60, cost: 30, conversions: 0 },
      { term: "fauteuil", impressions: 50, clicks: 5, cost: 5, conversions: 1 },
    ];
    const nuRijen = [
      { month: "2026-11-01", search_term: "Bank kopen", impressions: 150, clicks: 20, cost: 40, conversions: 2 },
      { month: "2026-11-01", search_term: "fauteuil", impressions: 50, clicks: 6, cost: 6, conversions: 1 },
      { month: "2026-10-01", search_term: "leren bank", impressions: 99, clicks: 9, cost: 9, conversions: 9 }, // andere maand
    ];
    const nu = totalenUitMaandtabel(nuRijen, "2026-11");
    check("de maandtabel: alleen de focusmaand", nu.length === 2 && !nu.some((t) => t.term === "leren bank"));
    const v = vergelijkZoektermen(nu, vorig, "2026-11", "2025-11");
    check("vorig jaar met conversies, nu weg: 'leren bank'", v.verdwenen.map((p) => p.term).join() === "leren bank", JSON.stringify(v.verdwenen));
    check("verslechterd: 'bank kopen' van 6 naar 2 (hoofdletters gelijk)", v.verslechterd.map((p) => p.term).join() === "bank kopen", JSON.stringify(v.verslechterd));
    check("seizoen: 'tuinset winter' (veel klikken, geen conversie, nu weg)", v.seizoen.map((p) => p.term).join() === "tuinset winter");
    check("een gelijk gebleven term staat in geen lijst", ![...v.verdwenen, ...v.verslechterd, ...v.seizoen].some((p) => p.term === "fauteuil"));
    check("deel van de conversies vorig jaar op termen die nu klikken: 7 van 11", Math.abs((v.conversiesVorigNogActief ?? 0) - 7 / 11) < 1e-9, String(v.conversiesVorigNogActief));
    const sectie = zoektermenJaarOpJaarSectie({ ok: true, maand: "2025-11", termen: vorig }, nu, "2026-11");
    check("de sectie noemt de bron (live, niet bewaard, zonder PMax) en de lijsten", /live bij Google/.test(sectie) && /niet bewaard/.test(sectie) && /zonder Performance Max/.test(sectie) && sectie.includes("| leren bank |"), sectie);
    check("de sectie: controleren vóór een actie", /controleer dat voordat je een actie adviseert/.test(sectie));
    const google = totalenUitGoogle([
      { campaignName: "a", campaignType: "SEARCH", searchTerm: "X", impressions: 1, clicks: 1, cost: 1, conversions: 1, conversionsValue: 0 },
      { campaignName: "b", campaignType: "SEARCH", searchTerm: " x ", impressions: 1, clicks: 1, cost: 1, conversions: 1, conversionsValue: 0 },
    ]);
    check("Google-rijen per term opgeteld over campagnes", google.length === 1 && google[0].conversions === 2);
  }

  console.log("5. De volledigheidspoort: live opgehaald of live niet gelukt, nooit een gat");
  {
    const ok = zoektermenVorigJaarOordeel({ ok: true, maand: "2025-11", termen: 2 });
    const nee = zoektermenVorigJaarOordeel({ ok: false, maand: "2025-11", zin: ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT });
    check("opgehaald: live_opgehaald, geen gat", ok.uitkomst === "live_opgehaald" && ok.tabel === ZOEKTERMEN_VORIG_JAAR && !isGat(ok), JSON.stringify(ok));
    check("niet gelukt: live_niet_gelukt, geen gat, met de vaste zin", nee.uitkomst === "live_niet_gelukt" && !isGat(nee) && nee.zin.includes(ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT));
    check("niet gelukt mag als 'niet beschikbaar' (met de zin)", ECHT_NIET_BESCHIKBAAR.includes("live_niet_gelukt") && !ECHT_NIET_BESCHIKBAAR.includes("live_opgehaald"));
    check("de maandanalyse leest het", BENODIGD.monthly.includes(ZOEKTERMEN_VORIG_JAAR) && !BENODIGD.weekly.includes(ZOEKTERMEN_VORIG_JAAR));
    const besluit = analyseStartbesluit([nee], "monthly");
    check("live niet gelukt houdt een automatische maandrun niet tegen", besluit.automatisch && besluit.gaten.length === 0, JSON.stringify(besluit));
    check("Databasis-blok: een regel [live opgehaald] / [live niet gelukt]", heeftRegel(databasisBlok([ok], "monthly"), "live opgehaald") && heeftRegel(databasisBlok([nee], "monthly"), "live niet gelukt")
      && !heeftRegel(databasisBlok([ok], "weekly"), "live opgehaald"));

    // Een compleet account: de zoektermen staan er (de laatste twee maanden, bewaarregel).
    const aanwezig: Record<string, Bereik | null> = {};
    for (const x of VERWACHT) if (x.korrel === "maand" || x.korrel === "week") aanwezig[x.tabel] = { van: "2026-10-01", tot: "2026-12-01" };
    const inp: VolledigheidInvoer = {
      eind: "2026-12-10", accountStart: "2020-01-01", aanwezig, dagStand: {},
      profiel: { pmax: false, video: false, shopping: false, checkout: false, regio: false, zoeken: true, zoektermen: true, vertoningsaandeel: true },
    };
    const basis = beoordeelVolledigheid(inp);
    check("zonder live lezing: de zoektermen staan als bewaarregel (ongewijzigd)", basis.find((o) => o.tabel === "ads_search_terms_monthly")?.uitkomst === "bewaarregel");
    const vj = "Zoektermen van vorig jaar zijn niet beschikbaar.";
    check("zonder live lezing: 'ouder dan twee maanden niet beschikbaar' mag (bewaarregel)", onterechteOntbreekt("Zoektermen ouder dan twee maanden zijn niet beschikbaar.", basis, "monthly").length === 0);
    const metOk = [...basis, ok];
    const fout = onterechteOntbreekt(vj, metOk, "monthly");
    check("live opgehaald: 'zoektermen van vorig jaar niet beschikbaar' is onwaar en wordt vervangen, met de zin van de lezing",
      fout.length === 1 && /live bij Google opgehaald/.test(fout[0].reden), JSON.stringify(fout));
    check("live opgehaald: ook in het Engels ('last year')", onterechteOntbreekt("Search terms from last year are not available.", metOk, "monthly").length === 1);
    check("live niet gelukt: 'zoektermen van vorig jaar niet beschikbaar' is waar, mag", onterechteOntbreekt(vj, [...basis, nee], "monthly").length === 0);
    check("live opgehaald: 'ouder dan twee maanden niet beschikbaar' blijft de bewaarregel (waar)", onterechteOntbreekt("Zoektermen ouder dan twee maanden zijn niet beschikbaar.", metOk, "monthly").length === 0);
    check("live opgehaald: de PMax-zoektermen van vorig jaar blijven de bewaarregel (niet in dezelfde vraag)",
      onterechteOntbreekt("PMax-zoektermen van vorig jaar zijn niet beschikbaar.", [...basis.map((o) => o.tabel === "ads_pmax_search_terms_monthly" ? { ...o, uitkomst: "bewaarregel" as const, aanwezig: { van: "2026-11-01", tot: "2026-12-01" } } : o), ok], "monthly").length === 0);

    const v0 = { oordelen: basis, besluit: analyseStartbesluit(basis, "monthly"), blok: databasisBlok(basis, "monthly") };
    const v1 = metExtraOordeel(v0, nee, "monthly");
    const v2 = metExtraOordeel(v1, ok, "monthly");
    check("metExtraOordeel: het blok krijgt de regel, het besluit blijft", heeftRegel(v1.blok, "live niet gelukt") && !heeftRegel(v0.blok, "live niet gelukt") && v1.besluit.automatisch === v0.besluit.automatisch);
    check("metExtraOordeel: vervangt een eerder oordeel van dezelfde tabel", v2.oordelen.filter((o) => o.tabel === ZOEKTERMEN_VORIG_JAAR).length === 1 && heeftRegel(v2.blok, "live opgehaald") && !heeftRegel(v2.blok, "live niet gelukt"));
  }

  console.log("6. Broncontrole: de route leest live na de poort, de module schrijft niets, de uitzondering staat erin");
  {
    const route = lees("app/api/analysis/monthly/route.ts");
    const poort = route.indexOf("poortVoorAnalyse(enrichment.volledigheid, triggeredBy)");
    const live = route.indexOf("leesZoektermenVorigJaar(supabase, clientId, analysisMonth)");
    check("de maandroute leest de zoektermen van vorig jaar, NA de volledigheidspoort", poort > 0 && live > poort);
    check("de maandroute zet het oordeel in de volledigheid en de sectie in de zoektermstap",
      /metExtraOordeel\(enrichment\.volledigheid, zoektermenVorigJaarOordeel\(/.test(route) && /zoektermenJaarOpJaarSectie\(zoektermenVorigJaar,/.test(route));
    check("de maandroute bewaart de ruwe lijst niet (geen zoektermenVorigJaar.termen in een opslag of uitvoer)",
      (route.match(/zoektermenVorigJaar\.termen/g) ?? []).length === 1 && /termen: zoektermenVorigJaar\.termen\.length/.test(route));
    const mod = lees("lib/analysis/maand-v3/zoektermen-vorig-jaar.ts");
    check("de module raakt geen tabel (geen .from, insert, upsert of rpc)", !/\.(from|insert|upsert|rpc)\(/.test(mod));
    check("de module leest onder metLivePlafond met de koppeling van het bureau", /metLivePlafond\)\(/.test(mod) && /googleToegangVoorKlant/.test(mod) && !/GOOGLE_ADS_REFRESH_TOKEN/.test(mod));
    const toegestaan = lees("lib/google-db/__geen_live_lezing_test.ts");
    check("de uitzondering staat in TOEGESTAAN, met een reden", /"lib\/analysis\/maand-v3\/zoektermen-vorig-jaar\.ts": "[^"]{20,}"/.test(toegestaan));
  }

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
