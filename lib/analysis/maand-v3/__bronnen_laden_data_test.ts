// De lezers voor de benodigde tabellen die de maandanalyse nog niet las, en het uurschema per maand (jury maandrun
// 12 december 2026, punten 7, 9 en h). Elke regel faalt op de code van vóór 16 december 2026 (de lezers bestonden niet,
// en een uurschema per maand werd als het oude totaal beschreven).
//
//   L1  het uurschema per maand: de focusmaand wordt gevonden; ontbreekt hij, dan zegt de dekking "per maand", niet
//       "geen venster binnen"
//   L2  de weken per campagne uit ads_campaign_daily, gepagineerd voorbij 1.000 rijen, met hele en halve weken
//   L3  de video-, Demand Gen- en PMax-plaatsingen, opgeteld per plaatsing (PMax-plaatsingen zonder kosten zijn niet compleet)
//   L4  de RSA-assets (geen id-kolom: de volgorde op de primaire sleutel), voorbij 1.000 rijen
//   L5  de apparaten per campagne, niet het account
//   L6  de feedkoppeling per campagne uit ads_campaign_metadata (shopping_merchant_id)
//   L7  een lezer die op zijn plafond stopt, verliest de oudste maand, niet de focusmaand (review 16 december 2026;
//       faalt op de oplopende volgorde van b52ef17)
//
// Een nep-Supabase met het plafond van 1.000 rijen per verzoek en sorteren op meer kolommen. Alle namen en bedragen
// verzonnen. Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__bronnen_laden_data_test.ts

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  laadUurschema, uurschemaNietInPeriode, dekkingUitBlad, laadCampagneDagen, wekenPerCampagne, laadVideoPlaatsingen, plaatsingenTotaal,
  laadRsaAssets, laadApparatenCampagne, laadFeedKoppeling, feedKoppelingUit,
} from "./bronnen-laden";
import { plaatsingenSectie } from "./bronnen-blokken";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type Rij = Record<string, unknown>;
const PLAFOND = 1000;

/** Filters (eq, gte, lte), sorteren op meer kolommen, range en limit, hooguit 1.000 rijen per verzoek; een fout per tabel. */
function nepSupabase(tabellen: Record<string, Rij[]>, fouten: Record<string, string> = {}): { client: SupabaseClient; verzoeken: () => number } {
  let verzoeken = 0;
  const bouw = (tabel: string) => {
    let r = [...(tabellen[tabel] ?? [])];
    const sorteer: Array<[string, boolean]> = [];
    let bereik: [number, number] | null = null;
    let limiet: number | null = null;
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => { r = r.filter((x) => x[k] === v); return b; },
      gte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) >= v); return b; },
      lte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) <= v); return b; },
      order: (k: string, o?: { ascending?: boolean }) => { sorteer.push([k, o?.ascending !== false]); return b; },
      range: (a: number, z: number) => { bereik = [a, z]; return b; },
      limit: (n: number) => { limiet = n; return b; },
      then: (ok: (v: { data: Rij[] | null; error: { message: string } | null }) => unknown) => {
        verzoeken += 1;
        if (fouten[tabel]) return Promise.resolve({ data: null, error: { message: fouten[tabel] } }).then(ok);
        const s = [...r].sort((x, y) => {
          for (const [k, op] of sorteer) {
            const a = x[k] as number | string, c = y[k] as number | string;
            if (a !== c) return (a < c ? -1 : 1) * (op ? 1 : -1);
          }
          return 0;
        });
        const [a, z] = bereik ?? [0, s.length - 1];
        return Promise.resolve({ data: s.slice(a, Math.min(z + 1, a + PLAFOND, limiet ?? Infinity)), error: null }).then(ok);
      },
    };
    return b;
  };
  return { client: { from: (t: string) => bouw(t) } as unknown as SupabaseClient, verzoeken: () => verzoeken };
}

async function main(): Promise<void> {
  // ── L1: het uurschema per maand ──
  const maandRijen = (maand: string, einde: string, n: number, start: number): Rij[] => Array.from({ length: n }, (_, i) => ({
    id: start + i, client_id: "nep", period_start: maand, period_end: einde, campaign_id: String(1 + (i % 3)), day_of_week: ["MONDAY", "FRIDAY", "SUNDAY"][i % 3], hour_of_day: i % 24, cost: 2, conversions: 0, conversions_value: 0,
  }));
  const okt = maandRijen("2026-10-01", "2026-10-31", 300, 1);
  const nov = maandRijen("2026-11-01", "2026-11-30", 1200, 1000);
  const dec = maandRijen("2026-12-01", "2026-12-15", 50, 5000);
  const { client: c1 } = nepSupabase({ ads_ad_schedule_performance: [...okt, ...nov, ...dec] });
  const u = await laadUurschema(c1, "nep", "2026-11", "2026-11-30");
  check("L1 de focusmaand per maand wordt gevonden, alle 1.200 rijen (voorbij het plafond van 1.000), geen andere maand", u.past && u.data.length === 1200 && u.data.every((r) => r.period_start === "2026-11-01"), `${u.past} ${u.data.length}`);
  check("L1 dan geen dekkingsregel voor het uurschema", dekkingUitBlad({}, { uurschema: u, focusMaand: "2026-11" }).length === 0);
  // November ontbreekt (geen vertoningen of nog niet opgehaald): niet "geen venster binnen", wel "per maand ... geen rijen".
  const { client: c2 } = nepSupabase({ ads_ad_schedule_performance: [...okt, ...dec] });
  const u2 = await laadUurschema(c2, "nep", "2026-11", "2026-11-30");
  check("L1 november ontbreekt tussen andere maanden: niet gelezen, met de maanden die er wel zijn", !u2.past && u2.data.length === 0 && u2.beschikbaar?.perMaand === true && u2.beschikbaar.van === "2026-10-01" && u2.beschikbaar.tot === "2026-12-15", JSON.stringify(u2.beschikbaar));
  const d2 = dekkingUitBlad({}, { uurschema: u2, focusMaand: "2026-11" });
  check("L1 de dekking zegt 'per maand' en noemt geen venster binnen november (de tegenspraak van de jury)", d2.length === 1 && /per maand van 2026-10 t\/m 2026-12/.test(d2[0].reden) && !/geen venster binnen/.test(d2[0].reden), JSON.stringify(d2));
  const s2 = uurschemaNietInPeriode("2026-11", u2.beschikbaar);
  check("L1 stap 12 krijgt de zin per maand, met GEEN oordeel", /per maand van 2026-10 t\/m 2026-12/.test(s2) && /GEEN oordeel/.test(s2) && !/geen venster binnen/.test(s2), s2);
  // Het oude totaal (alleen): de oude zin blijft (het venster dat er is).
  const { client: c3 } = nepSupabase({ ads_ad_schedule_performance: maandRijen("2025-10-01", "2026-12-11", 10, 1) });
  const u3 = await laadUurschema(c3, "nep", "2026-11", "2026-11-30");
  check("L1 alleen het oude totaal: niet gelezen, beschreven als het venster (geen 'per maand')", !u3.past && !u3.beschikbaar?.perMaand && u3.beschikbaar?.van === "2025-10-01" && /2025-10-01 t\/m 2026-12-11/.test(uurschemaNietInPeriode("2026-11", u3.beschikbaar)), JSON.stringify(u3.beschikbaar));

  // ── L2: weken per campagne ──
  const dagen: Rij[] = [];
  for (let d = 0; d < 61; d++) {
    const datum = new Date(Date.UTC(2026, 9, 1) + d * 86_400_000).toISOString().slice(0, 10);
    for (let c = 0; c < 20; c++) dagen.push({ client_id: "nep", date: datum, campaign_id: String(100 + c), campaign_name: `Campagne ${c}`, campaign_type: "SEARCH", impressions: 10, clicks: 1, cost: 5, conversions: c === 0 ? 1 : 0, conversions_value: 0 });
  }
  const { client: c4, verzoeken: v4 } = nepSupabase({ ads_campaign_daily: dagen });
  const cd = await laadCampagneDagen(c4, "nep", "2026-11-01", "2026-11-30");
  check("L2 alle 600 dagrijen van november (30 dagen maal 20 campagnes), gepagineerd", cd.data.length === 600 && !cd.afgekapt, `${cd.data.length}`);
  const alleDagen = await laadCampagneDagen(c4, "nep", "2026-10-01", "2026-11-30");
  check("L2 voorbij het plafond van 1.000: 1.220 rijen in twee verzoeken", alleDagen.data.length === 1220 && v4() >= 3, `${alleDagen.data.length} ${v4()}`);
  const weken = wekenPerCampagne(cd.data);
  const c0 = weken.filter((w) => w.campagneId === "100");
  check("L2 de weken van één campagne: zes weken die november raken, met de maandag als sleutel", c0.map((w) => w.week).join() === "2026-10-26,2026-11-02,2026-11-09,2026-11-16,2026-11-23,2026-11-30", c0.map((w) => w.week).join());
  check("L2 een hele week heeft 7 dagen, de randweken minder (1 november is een zondag, 30 november een maandag)", c0.find((w) => w.week === "2026-11-23")?.dagen === 7 && c0.find((w) => w.week === "2026-10-26")?.dagen === 1 && c0.find((w) => w.week === "2026-11-30")?.dagen === 1);
  check("L2 de som van een week", c0.find((w) => w.week === "2026-11-23")?.kosten === 35 && c0.find((w) => w.week === "2026-11-23")?.conversies === 7);
  check("L2 de som van alle weken is de maand (geen dag dubbel of kwijt)", Math.abs(weken.reduce((x, w) => x + w.kosten, 0) - 3000) < 1e-9);

  // ── L3: plaatsingen ──
  const plaatsingen: Rij[] = [
    { id: 1, client_id: "nep", month: "2026-10-01", campaign_name: "Display remarketing", placement: "app-weer", display_name: "Weer-app", placement_type: "MOBILE_APPLICATION", cost: 40, conversions: 0, clicks: 30, impressions: 3000, metrics_complete: true },
    { id: 2, client_id: "nep", month: "2026-11-01", campaign_name: "Display remarketing", placement: "app-weer", display_name: "Weer-app", placement_type: "MOBILE_APPLICATION", cost: 60, conversions: 0, clicks: 50, impressions: 4000, metrics_complete: true },
    { id: 3, client_id: "nep", month: "2026-11-01", campaign_name: "Display prospectie", placement: "app-weer", display_name: "Weer-app", placement_type: "MOBILE_APPLICATION", cost: 5, conversions: 1, clicks: 4, impressions: 200, metrics_complete: true },
    { id: 4, client_id: "nep", month: "2026-11-01", campaign_name: "PMax", placement: "kanaal-x", display_name: "Kanaal X", placement_type: "YOUTUBE_CHANNEL", cost: 0, conversions: 0, clicks: 0, impressions: 900, metrics_complete: false },
    { id: 5, client_id: "nep", month: "2026-08-01", campaign_name: "Display remarketing", placement: "site-oud", display_name: "Oud", placement_type: "WEBSITE", cost: 99, conversions: 0, clicks: 1, impressions: 10, metrics_complete: true },
  ];
  const { client: c5 } = nepSupabase({ ads_video_placements: plaatsingen });
  const vp = await laadVideoPlaatsingen(c5, "nep", "2026-10-01", "2026-11-30");
  check("L3 de plaatsingen in het venster (niet augustus)", vp.data.length === 4 && !vp.data.some((r) => r.month === "2026-08-01"));
  const tot = plaatsingenTotaal(vp.data);
  check("L3 opgeteld per plaatsing over maanden en campagnes, duurste eerst", tot[0].plaatsing === "app-weer" && tot[0].kosten === 105 && tot[0].conversies === 1 && tot[0].campagnes.length === 2, JSON.stringify(tot[0]));
  check("L3 een PMax-plaatsing zonder kosten is niet compleet", tot.find((p) => p.plaatsing === "kanaal-x")?.compleet === false);

  // ── L4: RSA-assets (geen id-kolom) ──
  const assets: Rij[] = Array.from({ length: 1500 }, (_, i) => ({ client_id: "nep", month: i < 700 ? "2026-10-01" : "2026-11-01", ad_id: String(1000 + Math.floor(i / 15)), asset_id: String(i), field_type: i % 15 < 12 ? "HEADLINE" : "DESCRIPTION", performance_label: "GOOD", impressions: 10, clicks: 1, cost: 1 }));
  const { client: c6 } = nepSupabase({ google_ads_rsa_assets: assets });
  const ra = await laadRsaAssets(c6, "nep", "2026-10-01", "2026-11-30");
  check("L4 alle 1.500 assets, zonder dubbele of gemiste rij over de paginagrens", ra.data.length === 1500 && new Set(ra.data.map((r) => `${r.month}|${r.ad_id}|${r.asset_id}`)).size === 1500, String(ra.data.length));

  // ── L5: apparaten per campagne ──
  const apparaten: Rij[] = [
    ...["MOBILE", "DESKTOP"].map((d, i) => ({ id: i + 1, client_id: "nep", month: "2026-11-01", level: "account", device: d, campaign_name: null, cost: 100 })),
    ...["MOBILE", "DESKTOP"].flatMap((d, i) => ["A", "B"].map((c, j) => ({ id: 10 + i * 2 + j, client_id: "nep", month: "2026-11-01", level: "campaign", device: d, campaign_name: `Campagne ${c}`, cost: 50 }))),
  ];
  const { client: c7 } = nepSupabase({ ads_device_performance_monthly: apparaten });
  const ac = await laadApparatenCampagne(c7, "nep", "2026-11-01", "2026-11-30");
  check("L5 alleen de campagnerijen (4), niet het account", ac.data.length === 4 && ac.data.every((r) => r.level === "campaign"));

  // ── L6: de feedkoppeling ──
  const meta: Rij[] = [
    { client_id: "nep", campaign_id: "1", campaign_name: "Remarketing dynamisch", campaign_type: "DISPLAY", shopping_merchant_id: 123456789, shopping_feed_label: "NL", shopping_priority: null },
    { client_id: "nep", campaign_id: "2", campaign_name: "Shopping hoofd", campaign_type: "SHOPPING", shopping_merchant_id: "123456789", shopping_feed_label: "", shopping_priority: 0 },
    { client_id: "nep", campaign_id: "3", campaign_name: "Zoeken merk", campaign_type: "SEARCH", shopping_merchant_id: null, shopping_feed_label: null, shopping_priority: null },
  ];
  const { client: c8 } = nepSupabase({ ads_campaign_metadata: meta });
  const fk = await laadFeedKoppeling(c8, "nep");
  check("L6 een Display-campagne met een merchant-id is gekoppeld aan de feed", fk?.find((f) => f.campagne === "Remarketing dynamisch")?.merchantId === "123456789" && fk?.find((f) => f.campagne === "Remarketing dynamisch")?.type === "DISPLAY", JSON.stringify(fk));
  check("L6 zonder merchant-id: geen koppeling; prioriteit 0 blijft 0, een lege feedlabel is null", fk?.find((f) => f.campagne === "Zoeken merk")?.merchantId === null && fk?.find((f) => f.campagne === "Shopping hoofd")?.prioriteit === 0 && fk?.find((f) => f.campagne === "Shopping hoofd")?.feedLabel === null);
  check("L6 een merchant-id 0 is geen koppeling", feedKoppelingUit([{ campaign_name: "x", shopping_merchant_id: 0 }])[0].merchantId === null);
  const { client: c9 } = nepSupabase({}, { ads_campaign_metadata: "column ads_campaign_metadata.shopping_merchant_id does not exist" });
  check("L6 zonder de kolommen (migratie 135): onbekend (null), niet 'geen feed'", (await laadFeedKoppeling(c9, "nep")) === null);

  // ── L7: afgekapt verliest de OUDSTE maand, nooit de focusmaand (review 16 december 2026) ──
  // PMax geeft tot 10.000 plaatsingen per maand: vier maanden kunnen boven het plafond van de lezer komen. Oplopend
  // gesorteerd viel de nieuwste maand (de focusmaand) weg en zei het blok "geen plaatsingen in de focusmaand".
  const veel = (maand: string, n: number, start: number): Rij[] => Array.from({ length: n }, (_, i) => ({
    id: start + i, client_id: "nep", month: maand, campaign_name: "PMax", placement: `p${start + i}`, display_name: `P ${start + i}`, placement_type: "WEBSITE",
    cost: 1, conversions: 0, clicks: 1, impressions: 10, metrics_complete: true, ad_id: String(start + i), asset_id: "1", field_type: "HEADLINE", asset_text: `Kop ${start + i}`,
    level: "campaign", device: "MOBILE",
  }));
  const oudEnNieuw = [...veel("2026-08-01", 1500, 1), ...veel("2026-09-01", 1500, 2001), ...veel("2026-10-01", 1500, 4001), ...veel("2026-11-01", 400, 6001)];
  const { client: c10 } = nepSupabase({ ads_video_placements: oudEnNieuw, google_ads_rsa_assets: oudEnNieuw, ads_device_performance_monthly: oudEnNieuw });
  for (const [naam, lezing] of [
    ["plaatsingen", await laadVideoPlaatsingen(c10, "nep", "2026-08-01", "2026-11-30", 2000)],
    ["RSA-assets", await laadRsaAssets(c10, "nep", "2026-08-01", "2026-11-30", 2000)],
    ["apparaten per campagne", await laadApparatenCampagne(c10, "nep", "2026-08-01", "2026-11-30", 2000)],
  ] as const) {
    check(`L7 ${naam}: afgekapt, en de focusmaand staat er helemaal in`, lezing.afgekapt && lezing.data.filter((r) => r.month === "2026-11-01").length === 400, `${lezing.afgekapt} ${lezing.data.filter((r) => r.month === "2026-11-01").length}`);
    check(`L7 ${naam}: wat wegvalt is de oudste maand`, !lezing.data.some((r) => r.month === "2026-08-01"));
  }
  const afgekaptBlok = plaatsingenSectie((await laadVideoPlaatsingen(c10, "nep", "2026-08-01", "2026-11-30", 2000)).data, "2026-11", { afgekapt: true });
  check("L7 het blok van een afgekapte lezing noemt de plaatsingen van de focusmaand", /Gelezen: 400 plaatsingen in november 2026/.test(afgekaptBlok) && !/Geen plaatsingen met vertoningen in/.test(afgekaptBlok), afgekaptBlok.slice(0, 400));
}

main().then(() => {
  console.log(`\nbronnen-laden (data): ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
