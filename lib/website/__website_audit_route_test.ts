// De kern van POST /api/analysis/website-audit (route-kern.ts) met een nep-Supabase en een nep-renderer: toegang,
// demo, opslag in sop_analysis_output (twee secties, zonder schermafbeelding of volledige paginatekst), en de lezer
// van de laatste meting (opslag.ts, vers of verouderd). Plus de start vanuit de Second Opinion (so-start.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { demoPaginas, leegFeiten } from "./nep-feiten";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { invoerGewijzigd, isMislukteMeting, leesLaatsteWebsiteAudit, leesResultaat, SECTIE_FEITEN, SECTIE_MARKDOWN, WEBSITE_SOP_TYPE } from "./opslag";
import { nepRenderer, onbeschikbareRenderer, type Renderer } from "./renderer";
import { ALLES_TOEGESTAAN } from "./robots";
import { binnenTijd } from "./renderer-playwright";
import { behandelWebsiteAudit, type WebsiteRouteAfhankelijkheden } from "./route-kern";
import { zorgVoorVerseWebsiteMeting } from "./so-start";
import type { WebsiteAuditResultaat } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

function nepSupabase(rijen: Array<Record<string, unknown>> = []) {
  const geschreven: Array<{ tabel: string; rij: Record<string, unknown> }> = [];
  const keten = (tabel: string) => {
    const filters: Record<string, unknown> = {};
    const q = {
      select() { return q; },
      eq(k: string, v: unknown) { filters[k] = v; return q; },
      order() { return q; },
      limit() {
        return Promise.resolve({
          data: rijen.filter((r) => Object.entries(filters).every(([k, v]) => r[k] === v)).sort((a, b) => String(b.analysis_date).localeCompare(String(a.analysis_date))),
          error: null,
        });
      },
      upsert(rij: Record<string, unknown>) { geschreven.push({ tabel, rij }); rijen.push(rij); return Promise.resolve({ error: null }); },
    };
    return q;
  };
  return { sb: { from: keten } as unknown as SupabaseClient, geschreven, rijen };
}

const D = "https://www.winkel.example";
const geheim = "GEHEIME-PAGINATEKST-DIE-NIET-OPGESLAGEN-MAG-WORDEN";

function dep(over: Partial<WebsiteRouteAfhankelijkheden> & { supabase: SupabaseClient }): WebsiteRouteAfhankelijkheden {
  return {
    vandaag: "2026-12-17",
    toegang: async () => null,
    demoSlot: async () => null,
    isDemo: (id) => id.startsWith("demo-"),
    renderer: async () => nepRenderer({ [`${D}/`]: leegFeiten(`${D}/`, "desktop", { tekst: geheim, tekstLengte: 5000 }), [`${D}/offerte`]: "bot_blokkade" }),
    robots: async () => ALLES_TOEGESTAAN,
    invoer: async () => ({
      start: { hoofddomein: "winkel.example", homepage: `${D}/`, landingspaginas: [`${D}/offerte`], reden: null },
      concurrentUrls: [], kenmerken: { webshop: false, conversie: "lead" }, duursteProduct: null,
    }),
    ...over,
  };
}

async function main() {
  console.log("toegang en invoer:");
  const { sb, geschreven } = nepSupabase();
  assert((await behandelWebsiteAudit({}, dep({ supabase: sb }))).status === 400, "zonder client_id: 400");
  const geweigerd = await behandelWebsiteAudit({ client_id: "k1" }, dep({ supabase: sb, toegang: async () => Response.json({ error: "nee" }, { status: 403 }) }));
  assert(geweigerd.status === 403 && geschreven.length === 0, "geen toegang: 403 en niets geschreven");
  const demoDicht = await behandelWebsiteAudit({ client_id: "demo-x" }, dep({ supabase: sb, demoSlot: async () => Response.json({ error: "log in" }, { status: 401 }) }));
  assert(demoDicht.status === 401, "demo zonder sessie: 401");

  console.log("demo:");
  const demo = await behandelWebsiteAudit({ client_id: "demo-greentech" }, dep({ supabase: sb, renderer: async () => { throw new Error("de demo start geen browser"); } }));
  const demoJson = await demo.json() as { resultaat: WebsiteAuditResultaat; opgeslagen: boolean };
  assert(demo.status === 200 && demoJson.opgeslagen === false && geschreven.length === 0, "demo: verzonnen pagina's, geen browser, niets opgeslagen");
  assert(demoJson.resultaat.paginas.some((p) => p.status === "gerenderd") && Object.keys(demoPaginas()).length === 3, "demo: pagina's gemeten");

  console.log("een echte run, met opslag:");
  const r = await behandelWebsiteAudit({ client_id: "k1" }, dep({ supabase: sb }));
  const j = await r.json() as { resultaat: WebsiteAuditResultaat; opgeslagen: boolean };
  assert(r.status === 200 && j.opgeslagen, "200 en opgeslagen");
  const secties = geschreven.filter((g) => g.tabel === "sop_analysis_output").map((g) => g.rij.section);
  assert(JSON.stringify(secties) === JSON.stringify([SECTIE_FEITEN, SECTIE_MARKDOWN]), `twee secties: ${secties.join(", ")}`);
  assert(geschreven.every((g) => g.rij.sop_type === WEBSITE_SOP_TYPE && g.rij.client_id === "k1"), "sop_type website_audit");
  const alles = JSON.stringify(geschreven);
  assert(!alles.includes(geheim), "de volledige paginatekst staat niet in de opslag");
  assert(!/schermafbeelding"\s*:|base64|data:image/.test(alles), "geen schermafbeelding in de opslag");
  const lp = j.resultaat.paginas.filter((p) => p.url === `${D}/offerte`);
  assert(lp.length === 2 && lp.every((p) => p.status === "niet_leesbaar" && p.reden === "bot_blokkade"), "niet leesbare LP staat erin met de reden, per viewport");
  assert(j.resultaat.oordelen[3].score === "niet_beoordeeld", "#3 zonder gerenderde LP: Niet beoordeeld");

  console.log("lezen:");
  const vers = await leesLaatsteWebsiteAudit(sb, "k1", "2026-12-20");
  assert(vers.soort === "vers" && vers.resultaat.datum === "2026-12-17", "een meting van 3 dagen oud is vers");
  const oud = await leesLaatsteWebsiteAudit(sb, "k1", "2027-01-31");
  assert(oud.soort === "verouderd", "na 30 dagen verouderd");
  assert((await leesLaatsteWebsiteAudit(sb, "k2", "2026-12-20")).soort === "geen", "andere klant: geen meting");
  assert(leesResultaat("{\"datum\":\"x\"}") === null && leesResultaat("kapot") === null, "een kapotte of onvolledige rij telt niet als meting");
  const fout = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, limit: async () => ({ data: null, error: { message: "relation does not exist" } }) }) } as unknown as SupabaseClient;
  assert((await leesLaatsteWebsiteAudit(fout, "k1", "2026-12-20")).soort === "mislukt", "leesfout: mislukt, niet 'geen'");

  console.log("de start vanuit de Second Opinion:");
  let aangeroepen: string | null = null;
  const al = await zorgVoorVerseWebsiteMeting(sb, "k1", "2026-12-20", "https://app.example", async (url) => { aangeroepen = url; return { status: 200, ok: true, data: {} }; });
  assert(al.uitkomst === "al_vers" && aangeroepen === null, "verse meting: geen nieuwe meting");
  const nieuw = await zorgVoorVerseWebsiteMeting(sb, "k9", "2026-12-20", "https://app.example", async (url, o) => { aangeroepen = url; assert(JSON.parse(o.body).client_id === "k9" && o.timeoutMs > 240_000, "de body noemt de klant, de deadline ligt boven het budget van de meting"); return { status: 200, ok: true, data: {} }; });
  assert(nieuw.uitkomst === "gemeten" && aangeroepen === "https://app.example/api/analysis/website-audit", "geen meting: de route wordt intern aangeroepen");
  const mis = await zorgVoorVerseWebsiteMeting(sb, "k9", "2026-12-20", "https://app.example", async () => { throw new Error("deadline"); });
  assert(mis.uitkomst === "mislukt" && /deadline/.test(mis.detail ?? ""), "een mislukte meting houdt de audit niet tegen");

  console.log("review 17 december 2026: een mislukte meting is geen verse meting:");
  {
    const { sb: sb2, geschreven: g2 } = nepSupabase();
    const kapot = await behandelWebsiteAudit({ client_id: "k3" }, dep({ supabase: sb2, renderer: async () => onbeschikbareRenderer("chromium start niet") }));
    const kj = await kapot.json() as { resultaat: WebsiteAuditResultaat; opgeslagen: boolean; mislukt?: boolean };
    assert(kapot.status === 502 && kj.opgeslagen && kj.mislukt === true, `geen enkele pagina geladen: 502, opgeslagen als poging (${kapot.status})`);
    assert(isMislukteMeting(kj.resultaat) && g2.length === 2, "de poging staat erin (twee secties), met de reden per pagina");
    const vandaag = await leesLaatsteWebsiteAudit(sb2, "k3", "2026-12-17");
    assert(vandaag.soort === "poging_mislukt", `de lezer noemt hem poging_mislukt, niet vers (${vandaag.soort})`);
    let geroepen = 0;
    const zelfdeDag = await zorgVoorVerseWebsiteMeting(sb2, "k3", "2026-12-17", "https://app.example", async () => { geroepen += 1; return { status: 200, ok: true, data: {} }; });
    assert(zelfdeDag.uitkomst === "al_geprobeerd" && geroepen === 0, "dezelfde dag: niet opnieuw 255 s wachten");
    const volgendeDag = await zorgVoorVerseWebsiteMeting(sb2, "k3", "2026-12-18", "https://app.example", async () => { geroepen += 1; return { status: 200, ok: true, data: {} }; });
    assert(volgendeDag.uitkomst === "gemeten" && geroepen === 1, "de volgende dag: opnieuw meten");
    // Een geslaagde meting van eerder blijft vers, ook als er daarna een mislukte poging staat.
    const { sb: sb3 } = nepSupabase();
    await behandelWebsiteAudit({ client_id: "k4" }, dep({ supabase: sb3, vandaag: "2026-12-10" }));
    await behandelWebsiteAudit({ client_id: "k4" }, dep({ supabase: sb3, vandaag: "2026-12-17", renderer: async () => onbeschikbareRenderer("weg") }));
    const stand = await leesLaatsteWebsiteAudit(sb3, "k4", "2026-12-17");
    assert(stand.soort === "vers" && stand.resultaat.datum === "2026-12-10", `een verse geslaagde meting gaat voor een latere mislukte poging (${stand.soort})`);
    // Een renderer die gooit (gecrashte browser): geen 500 zonder opslag, maar per pagina renderer_onbeschikbaar.
    const { sb: sb4 } = nepSupabase();
    const gooit: Renderer = { async render() { throw new Error("Target page, context or browser has been closed"); }, async sluit() {} };
    const crash = await behandelWebsiteAudit({ client_id: "k5" }, dep({ supabase: sb4, renderer: async () => gooit }));
    const cj = await crash.json() as { resultaat: WebsiteAuditResultaat };
    assert(crash.status === 502 && cj.resultaat.paginas.length > 0 && cj.resultaat.paginas.every((p) => p.reden === "renderer_onbeschikbaar"), `gecrashte browser: per pagina renderer_onbeschikbaar, opgeslagen (${crash.status})`);
    // Een renderer die SYNCHROON gooit (buiten de .catch per pagina om): de route vangt het, slaat een poging op met de
    // reden, en geeft geen ongevangen 500.
    const { sb: sb5, geschreven: g5 } = nepSupabase();
    const syncGooit = { render: () => { throw new Error("browser weg"); }, sluit: async () => {} } as unknown as Renderer;
    const syncRes = await behandelWebsiteAudit({ client_id: "k6" }, dep({ supabase: sb5, renderer: async () => syncGooit }));
    const sj = await syncRes.json() as { resultaat: WebsiteAuditResultaat };
    assert(syncRes.status === 502 && g5.length === 2 && /brak af \(browser weg\)/.test(sj.resultaat.oordelen[1].toelichting), `synchroon gooiende renderer: opgeslagen poging met de reden (${syncRes.status})`);
  }

  console.log("review 17 december 2026: opgegeven concurrenten tellen meteen, niet pas na 30 dagen:");
  {
    // Een nep-Supabase met ook klantfeiten (in/is), zoals leesWebsiteFeiten ze leest.
    const rijen: Array<Record<string, unknown>> = [];
    const keten = () => {
      const f: Array<(r: Record<string, unknown>) => boolean> = [];
      const q = {
        select() { return q; },
        eq(k: string, v: unknown) { f.push((r) => r[k] === v); return q; },
        in(k: string, vs: unknown[]) { f.push((r) => vs.includes(r[k])); return q; },
        is(k: string, v: unknown) { f.push((r) => (r[k] ?? null) === v); return q; },
        order() { return q; },
        limit() { return Promise.resolve({ data: rijen.filter((r) => f.every((x) => x(r))).sort((a, b) => String(b.analysis_date ?? "").localeCompare(String(a.analysis_date ?? ""))), error: null }); },
        upsert(rij: Record<string, unknown>) {
          const i = rijen.findIndex((r) => r.client_id === rij.client_id && r.sop_type === rij.sop_type && r.analysis_date === rij.analysis_date && r.section === rij.section);
          if (i >= 0) rijen[i] = rij; else rijen.push(rij);
          return Promise.resolve({ error: null });
        },
      };
      return q;
    };
    const sbK = { from: keten } as unknown as SupabaseClient;
    const feit = (sleutel: string, url: string) => rijen.push({ client_id: "k7", soort: "concurrent", sleutel, waarde: { url }, geldig_tot: null });
    // De invoer zoals laadWebsiteInvoer hem geeft: de open klantfeiten van NU.
    const invoerNu = async () => {
      const concurrenten = rijen.filter((r) => r.soort === "concurrent" && r.client_id === "k7").map((r) => (r.waarde as { url: string }).url);
      return { start: { hoofddomein: "winkel.example", homepage: `${D}/`, landingspaginas: [], reden: null }, opgegeven: { website: null, concurrenten }, concurrentUrls: concurrenten, kenmerken: { webshop: false, conversie: "lead" as const }, duursteProduct: null };
    };
    await behandelWebsiteAudit({ client_id: "k7" }, dep({ supabase: sbK, vandaag: "2026-12-10", invoer: invoerNu }));
    const eerste = await leesLaatsteWebsiteAudit(sbK, "k7", "2026-12-12");
    assert(eerste.soort === "vers" && JSON.stringify(eerste.resultaat.opgegeven) === JSON.stringify({ website: null, concurrenten: [] }), "de meting legt vast wat er opgegeven was");
    let geroepen = 0;
    const roep = async () => { geroepen += 1; return { status: 200, ok: true, data: {} }; };
    assert((await zorgVoorVerseWebsiteMeting(sbK, "k7", "2026-12-12", "https://app.example", roep)).uitkomst === "al_vers" && geroepen === 0, "niets gewijzigd: de verse meting blijft");
    feit("1", "https://bladwerk.example/");
    const naOpgave = await zorgVoorVerseWebsiteMeting(sbK, "k7", "2026-12-12", "https://app.example", roep);
    assert(naOpgave.uitkomst === "gemeten" && geroepen === 1, `concurrent opgegeven na de meting: opnieuw meten, binnen de 30 dagen (${naOpgave.uitkomst})`);
    // De nieuwe meting mislukt (geen pagina): die legt de NIEUWE invoer vast, dus geen nieuwe poging bij elke Second
    // Opinion dezelfde dag; de dag erna wel.
    await behandelWebsiteAudit({ client_id: "k7" }, dep({ supabase: sbK, vandaag: "2026-12-12", invoer: invoerNu, renderer: async () => onbeschikbareRenderer("weg") }));
    const naPoging = await leesLaatsteWebsiteAudit(sbK, "k7", "2026-12-12");
    assert(naPoging.soort === "vers" && naPoging.resultaat.datum === "2026-12-10" && naPoging.poging?.resultaat.datum === "2026-12-12", "de lezer geeft de verse meting en de latere poging");
    assert((await zorgVoorVerseWebsiteMeting(sbK, "k7", "2026-12-12", "https://app.example", roep)).uitkomst === "al_geprobeerd" && geroepen === 1, "dezelfde dag met dezelfde invoer: niet opnieuw 255 s wachten");
    assert((await zorgVoorVerseWebsiteMeting(sbK, "k7", "2026-12-13", "https://app.example", roep)).uitkomst === "gemeten" && geroepen === 2, "de dag erna: opnieuw");
    // Weer gewijzigd na de mislukte poging: meteen opnieuw.
    feit("2", "https://groeihuis.example/");
    assert((await zorgVoorVerseWebsiteMeting(sbK, "k7", "2026-12-12", "https://app.example", roep)).uitkomst === "gemeten" && geroepen === 3, "na de poging nog een concurrent erbij: opnieuw");
    // Een meting met de opgegeven invoer is vers, ook als hij daarna gewoon slaagt.
    await behandelWebsiteAudit({ client_id: "k7" }, dep({ supabase: sbK, vandaag: "2026-12-13", invoer: invoerNu }));
    assert((await zorgVoorVerseWebsiteMeting(sbK, "k7", "2026-12-14", "https://app.example", roep)).uitkomst === "al_vers" && geroepen === 3, "een meting met de huidige invoer: vers");
    // Klantfeiten niet te lezen: de oude regel (alleen de leeftijd), geen meting bij elke Second Opinion.
    const kapot = { from: (t: string) => (t === "klantfeiten" ? { select() { throw new Error("relation does not exist"); } } : keten()) } as unknown as SupabaseClient;
    assert((await zorgVoorVerseWebsiteMeting(kapot, "k7", "2026-12-14", "https://app.example", roep)).uitkomst === "al_vers" && geroepen === 3, "klantfeiten niet te lezen: alleen de leeftijd telt");

    const r0 = { opgegeven: { website: "https://winkel.example/", concurrenten: ["https://a.example/", "https://b.example"] } } as unknown as WebsiteAuditResultaat;
    assert(!invoerGewijzigd(r0, { website: "https://WINKEL.example", concurrenten: ["https://b.example/", "https://a.example/"] }), "volgorde, hoofdletters en slotslash tellen niet");
    assert(invoerGewijzigd(r0, { website: "https://www.winkel.example/", concurrenten: ["https://a.example/", "https://b.example/"] }), "een ander website-adres telt wel");
    const oudZonderVeld = {} as unknown as WebsiteAuditResultaat;
    assert(invoerGewijzigd(oudZonderVeld, { website: null, concurrenten: ["https://a.example/"] }) && !invoerGewijzigd(oudZonderVeld, { website: null, concurrenten: [] }), "een meting van vóór het veld: gewijzigd zodra er iets is opgegeven");
  }

  console.log("de renderer: elke stap in de pagina met een grens, een gecrashte browser geen ongevangen fout:");
  {
    const nooit = new Promise<string>(() => {});
    const begin = Date.now();
    const uit = await binnenTijd(nooit, 600, "extractie").then(() => "klaar", (e: Error) => e.message);
    assert(/timeout: extractie/.test(uit) && Date.now() - begin < 3000, `een pagina die nooit antwoordt, stopt op de grens (${uit})`);
    assert(await binnenTijd(Promise.resolve("ok"), 600, "x") === "ok", "een snelle stap komt gewoon door");
    const bron = readFileSync(join(process.cwd(), "lib/website/renderer-playwright.ts"), "utf8");
    const render = bron.slice(bron.indexOf("async function render("));
    assert(/try \{\s*context = await binnenTijd\(browser\.newContext\(/.test(render), "newContext staat binnen een try (renderer_onbeschikbaar in plaats van een 500)");
    for (const stap of ["page.title()", "page.content()", "page.evaluate(extractieExpressie", "page.screenshot(", "context.close()"]) {
      const i = render.indexOf(stap);
      assert(i > 0 && render.slice(Math.max(0, i - 40), i).includes("binnenTijd("), `${stap} heeft een eigen grens`);
    }
  }

  console.log("de website-JSON hoort niet als 'laatste SOP' in een prompt of in de publieke teller:");
  {
    const lees = (f: string) => readFileSync(join(process.cwd(), f), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const rapport = lees("app/api/client-reports/route.ts");
    const laatsteSop = rapport.match(/from\("sop_analysis_output"\)[^\n]*maybeSingle\(\)/g) ?? [];
    assert(laatsteSop.length === 1 && laatsteSop.every((q) => /\.neq\("sop_type", WEBSITE_SOP_TYPE\)/.test(q)), "client-reports: de laatste SOP sluit website_audit uit");
    const pulse = lees("app/api/public/platform-pulse/route.ts");
    assert(/from\("sop_analysis_output"\)[^\n]*\.neq\("sop_type", WEBSITE_SOP_TYPE\)/.test(pulse), "platform-pulse: website-audits tellen niet als analyse");
  }

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle website-audit-route-tests groen.");
}

void main();
