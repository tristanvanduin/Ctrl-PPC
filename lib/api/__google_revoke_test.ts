// Ontkoppelen trekt het token bij een Google-provider ook bij Google in
// (https://oauth2.googleapis.com/revoke), en een mislukte revoke blokkeert het lokale intrekken niet
// (docs/google-verificatie-aanvraag.md, blokkade 4). Geen netwerk: fetch en de database zijn nep.
// Draaien: tsx --tsconfig ./tsconfig.json lib/api/__google_revoke_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { trekGoogleTokenIn, REVOKE_URL, type RevokeUitkomst } from "./google-oauth";
import { ontkoppelEnTrekIn, geheimNaam, type Provider } from "../tenancy/koppelingen";
import { zonderCommentaar } from "../data-access/upsert-sleutels";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

type Verzoek = { url: string; init?: RequestInit };
function nepFetch(antwoord: (v: Verzoek) => Response | Promise<Response>) {
  const verzoeken: Verzoek[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const v = { url, init };
    verzoeken.push(v);
    return antwoord(v);
  }) as typeof fetch;
  return { f, verzoeken };
}

interface Rij { [k: string]: unknown }

/** agency_connections plus de kluis, met storingen per stap. */
function nepDb(opties: { wisFout?: boolean; updateFout?: boolean; kluisLeesFout?: boolean; selectFout?: Provider } = {}) {
  const tabel: Rij[] = [];
  const kluis = new Map<string, string>();
  return {
    tabel, kluis,
    zet(agencyId: string, provider: Provider, status: string, token: string | null) {
      tabel.push({ agency_id: agencyId, provider, external_id: null, token_ref: token ? `ref-${provider}` : null, scopes: [], status, expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null });
      if (token) kluis.set(geheimNaam(agencyId, provider), token);
    },
    rij(agencyId: string, provider: Provider) { return tabel.find((r) => r.agency_id === agencyId && r.provider === provider); },
    rpc(naam: string, args: Record<string, string>) {
      if (naam === "lees_oauth_geheim") {
        if (opties.kluisLeesFout) return Promise.resolve({ data: null, error: { message: "timeout" } });
        return Promise.resolve({ data: kluis.get(args.p_naam) ?? null, error: null });
      }
      if (naam === "wis_oauth_geheim") {
        if (opties.wisFout) return Promise.resolve({ data: null, error: { message: "vault weg" } });
        kluis.delete(args.p_naam);
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: null, error: { message: "onbekende rpc" } });
    },
    from(t: string) {
      if (t !== "agency_connections" && t !== "meta_app_gebruikers") throw new Error(`onverwachte tabel ${t}`);
      return {
        select() {
          const bouw = (rijen: Rij[], fout: boolean) => ({
            eq(k: string, v: unknown) { return bouw(rijen.filter((r) => r[k] === v), fout || (k === "provider" && v === opties.selectFout)); },
            maybeSingle() { return Promise.resolve(fout ? { data: null, error: { message: "timeout" } } : { data: rijen[0] ?? null, error: null }); },
          });
          return bouw([...tabel], false);
        },
        update(waarden: Rij) {
          const bouw = (pred: (r: Rij) => boolean) => ({
            eq(k: string, v: unknown) { return bouw((r) => pred(r) && r[k] === v); },
            then(res: (v: { error: unknown }) => void) {
              if (opties.updateFout) return res({ error: { message: "update weg" } });
              for (const r of tabel) if (pred(r)) Object.assign(r, waarden);
              res({ error: null });
            },
          });
          return bouw(() => true);
        },
        delete() { return { eq() { return Promise.resolve({ error: null }); } }; },
      };
    },
  };
}

function spion(uit: RevokeUitkomst | "gooi" = { soort: "ingetrokken" }) {
  const tokens: string[] = [];
  const trekIn = async (token: string): Promise<RevokeUitkomst> => {
    tokens.push(token);
    if (uit === "gooi") throw new Error(`kapot met ${token}`);
    return uit;
  };
  return { tokens, trekIn };
}

async function main() {
  // ── trekGoogleTokenIn ───────────────────────────────────────────────────────
  console.log("trekGoogleTokenIn");
  let n = nepFetch(() => new Response("", { status: 200 }));
  let uit = await trekGoogleTokenIn("rt-x", n.f);
  const v = n.verzoeken[0];
  check("T-V1: precies één POST naar oauth2.googleapis.com/revoke", n.verzoeken.length === 1 && v.url === "https://oauth2.googleapis.com/revoke" && REVOKE_URL === v.url && v.init?.method === "POST", JSON.stringify(n.verzoeken.map((x) => x.url)));
  check("T-V1: content-type x-www-form-urlencoded", new Headers(v.init?.headers as HeadersInit).get("content-type") === "application/x-www-form-urlencoded");
  check("T-V1: body token=rt-x", String(v.init?.body) === "token=rt-x", String(v.init?.body));
  check("T-V1: 200 -> ingetrokken", uit.soort === "ingetrokken", JSON.stringify(uit));

  n = nepFetch(() => new Response(JSON.stringify({ error: "invalid_token", error_description: "Token expired or revoked" }), { status: 400 }));
  uit = await trekGoogleTokenIn("rt-x", n.f);
  check("T-V2: 400 invalid_token -> al_ongeldig", uit.soort === "al_ongeldig", JSON.stringify(uit));

  const fouten: string[] = [];
  n = nepFetch(() => new Response("Service Unavailable rt-x", { status: 503 }));
  uit = await trekGoogleTokenIn("rt-x", n.f);
  check("T-V3: 503 -> mislukt, 'HTTP 503'", uit.soort === "mislukt" && uit.fout.startsWith("HTTP 503"), JSON.stringify(uit));
  if (uit.soort === "mislukt") fouten.push(uit.fout);
  n = nepFetch(() => { throw new Error("getaddrinfo ENOTFOUND voor rt-x"); });
  uit = await trekGoogleTokenIn("rt-x", n.f);
  check("T-V3: netwerkfout -> mislukt (gooit niet)", uit.soort === "mislukt", JSON.stringify(uit));
  if (uit.soort === "mislukt") fouten.push(uit.fout);
  check("T-V3: geen fouttekst bevat het token", fouten.every((f) => !f.includes("rt-x")), JSON.stringify(fouten));

  // T-V4: de 5 s staat vast in de functie; toets dat er een signaal meegaat en dat een abort als
  // mislukt telt.
  n = nepFetch((x) => new Promise<Response>((_, weiger) => {
    const s = x.init?.signal;
    if (!s) return weiger(new Error("geen signaal"));
    s.addEventListener("abort", () => weiger(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
    // Niet 5 s wachten: de nep gedraagt zich alsof het signaal afging (dezelfde TimeoutError).
    setTimeout(() => weiger(new DOMException("The operation was aborted due to timeout", "TimeoutError")), 5);
  }));
  uit = await trekGoogleTokenIn("rt-x", n.f);
  check("T-V4: er gaat een AbortSignal mee", n.verzoeken[0]?.init?.signal instanceof AbortSignal);
  check("T-V4: een time-out (abort) -> mislukt", uit.soort === "mislukt" && /abort|timeout/i.test(uit.fout), JSON.stringify(uit));

  // ── ontkoppelEnTrekIn ──────────────────────────────────────────────────────
  console.log("\nontkoppelEnTrekIn");
  let db = nepDb();
  db.zet("A", "google_ads", "actief", "token-1");
  let s = spion();
  let o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V5: de revoke kreeg token-1", s.tokens.length === 1 && s.tokens[0] === "token-1", JSON.stringify(s.tokens));
  check("T-V5: rij ingetrokken, kluis leeg", db.rij("A", "google_ads")?.status === "ingetrokken" && db.kluis.size === 0, JSON.stringify(db.tabel));
  check("T-V5: uitkomst ok, revoke ingetrokken", o.ok && o.revoke === "ingetrokken", JSON.stringify(o));

  db = nepDb(); db.zet("A", "google_ads", "actief", "token-1");
  s = spion({ soort: "mislukt", fout: "HTTP 503: unavailable" });
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V6: mislukte revoke -> ok:true, revoke mislukt, met de reden", o.ok && o.revoke === "mislukt" && o.revokeFout === "HTTP 503: unavailable", JSON.stringify(o));
  check("T-V6: rij toch ingetrokken, kluis leeg (de mislukte revoke blokkeert niets)", db.rij("A", "google_ads")?.status === "ingetrokken" && db.kluis.size === 0);

  db = nepDb(); db.zet("A", "google_ads", "actief", "token-1");
  s = spion("gooi");
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V7: een gooiende revoke -> ok:true, revoke mislukt", o.ok && o.revoke === "mislukt", JSON.stringify(o));
  check("T-V7: de fout noemt het token niet", !(o.revokeFout ?? "").includes("token-1"), String(o.revokeFout));
  check("T-V7: rij ingetrokken", db.rij("A", "google_ads")?.status === "ingetrokken");

  db = nepDb({ wisFout: true }); db.zet("A", "google_ads", "actief", "token-1");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V8: kluiswissen faalt -> ok:false, GEEN revoke, rij blijft actief met token",
    !o.ok && s.tokens.length === 0 && db.rij("A", "google_ads")?.status === "actief" && db.kluis.size === 1, JSON.stringify(o));

  // Kritiek: faalt de rij-update NA een geslaagde kluiswis, dan is het token lokaal al weg. Zonder
  // revoke bleef het dan bij Google geldig zonder dat Ctrl PPC het nog had om in te trekken.
  db = nepDb({ updateFout: true }); db.zet("A", "google_ads", "actief", "token-1");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V8b: update faalt na de kluiswis -> ok:false, maar de revoke gebeurt WEL (token-1)",
    !o.ok && s.tokens[0] === "token-1" && o.revoke === "ingetrokken" && db.kluis.size === 0, JSON.stringify(o));

  db = nepDb(); db.zet("A", "meta", "actief", "meta-token");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "meta", { trekIn: s.trekIn });
  check("T-V9: Meta -> geen revoke, niet_van_toepassing", o.ok && o.revoke === "niet_van_toepassing" && s.tokens.length === 0, JSON.stringify(o));

  for (const p of ["google_analytics", "search_console"] as const) {
    db = nepDb(); db.zet("A", p, "actief", `token-${p}`);
    s = spion();
    o = await ontkoppelEnTrekIn(db as never, "A", p, { trekIn: s.trekIn });
    check(`T-V10: ${p} (geen andere Google-koppeling) -> revoke aangeroepen`, o.ok && s.tokens[0] === `token-${p}` && o.revoke === "ingetrokken", JSON.stringify(o));
  }

  // Kritiek (besluit): de revoke trekt de hele toestemming van dat Google-account voor deze client in.
  // Heeft het bureau nog een andere Google-koppeling die leeft, dan GEEN revoke ("overgeslagen"),
  // anders brak het ontkoppelen van GA4 stil de Google Ads-koppeling van hetzelfde bureau.
  db = nepDb(); db.zet("A", "google_ads", "actief", "ads-token"); db.zet("A", "google_analytics", "actief", "ga-token");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_analytics", { trekIn: s.trekIn });
  check("T-V10b: GA4 ontkoppelen terwijl Google Ads actief is -> overgeslagen, geen revoke, GA4 wel lokaal ingetrokken",
    o.ok && o.revoke === "overgeslagen" && s.tokens.length === 0 && (o.andereGoogleKoppelingen ?? []).includes("google_ads")
    && db.rij("A", "google_analytics")?.status === "ingetrokken" && db.rij("A", "google_ads")?.status === "actief" && db.kluis.has(geheimNaam("A", "google_ads")), JSON.stringify(o));
  db = nepDb(); db.zet("A", "google_ads", "actief", "ads-token"); db.zet("A", "search_console", "ingetrokken", null);
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V10b: een INGETROKKEN andere Google-koppeling houdt de revoke niet tegen", o.ok && o.revoke === "ingetrokken" && s.tokens[0] === "ads-token", JSON.stringify(o));
  db = nepDb(); db.zet("A", "google_ads", "actief", "ads-token"); db.zet("B", "google_analytics", "actief", "ga-b");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V10b: een koppeling van een ANDER bureau telt niet mee", o.ok && o.revoke === "ingetrokken", JSON.stringify(o));

  db = nepDb(); db.zet("A", "google_ads", "verlopen", null);
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V11: Google-rij zonder geheim -> geen_token, geen revoke, rij ingetrokken",
    o.ok && o.revoke === "geen_token" && s.tokens.length === 0 && db.rij("A", "google_ads")?.status === "ingetrokken", JSON.stringify(o));

  db = nepDb(); db.zet("A", "google_ads", "verlopen", "token-oud");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("een VERLOPEN rij met een geheim wordt ook bij Google ingetrokken", o.ok && s.tokens[0] === "token-oud", JSON.stringify(o));

  // ── Review 8 december 2026: een onleesbare kluis is geen "geen token" ────────
  // Gaf lees_oauth_geheim een fout (time-out), dan maakte leesRefreshToken daar null van en werd het
  // "geen_token": lokaal gewist, geen revoke, en de route gaf geen waarschuwing. Het token bleef bij
  // Google geldig zonder dat het bureau dat hoorde.
  db = nepDb({ kluisLeesFout: true }); db.zet("A", "google_ads", "actief", "token-1");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V13: kluis niet leesbaar -> revoke mislukt met de reden, geen revoke-aanroep, rij toch ingetrokken",
    o.ok && o.revoke === "mislukt" && /niet leesbaar uit de kluis/.test(o.revokeFout ?? "") && s.tokens.length === 0
    && db.rij("A", "google_ads")?.status === "ingetrokken", JSON.stringify(o));
  // token_ref staat op de rij, maar de kluis is leeg: ook dan weten we niet of het token bij Google leeft.
  db = nepDb(); db.zet("A", "google_ads", "actief", "token-1"); db.kluis.clear();
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V13b: token_ref gezet, kluis leeg -> revoke mislukt (waarschuwing), niet geen_token",
    o.ok && o.revoke === "mislukt" && s.tokens.length === 0, JSON.stringify(o));
  // De rij zelf niet leesbaar en de kluis leeg: fail closed, ook "mislukt".
  db = nepDb({ selectFout: "google_ads" }); db.zet("A", "google_ads", "actief", null);
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V13c: eigen rij niet leesbaar en kluis leeg -> revoke mislukt, niet geen_token", o.revoke === "mislukt", JSON.stringify(o));

  // ── Review: een VERLOPEN andere koppeling houdt de revoke niet tegen ──────────
  db = nepDb(); db.zet("A", "google_ads", "actief", "ads-token"); db.zet("A", "search_console", "verlopen", "sc-dood");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V14: search_console op 'verlopen' (invalid_grant) -> Google Ads wordt WEL ingetrokken",
    o.ok && o.revoke === "ingetrokken" && s.tokens[0] === "ads-token", JSON.stringify(o));
  db = nepDb(); db.zet("A", "google_ads", "actief", "ads-token"); db.zet("A", "search_console", "fout", "sc-token");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V14b: search_console op 'fout' (token kan nog werken) -> overgeslagen",
    o.revoke === "overgeslagen" && s.tokens.length === 0 && (o.andereGoogleKoppelingen ?? []).includes("search_console"), JSON.stringify(o));

  // ── Review: een leesfout op een andere Google-rij is fail closed ─────────────
  db = nepDb({ selectFout: "google_analytics" }); db.zet("A", "google_ads", "actief", "ads-token"); db.zet("A", "google_analytics", "actief", "ga-token");
  s = spion();
  o = await ontkoppelEnTrekIn(db as never, "A", "google_ads", { trekIn: s.trekIn });
  check("T-V15: GA4-rij niet leesbaar -> overgeslagen (geen revoke), met de onleesbare koppeling erbij, Ads wel lokaal ingetrokken",
    o.ok && o.revoke === "overgeslagen" && s.tokens.length === 0 && (o.onleesbareGoogleKoppelingen ?? []).includes("google_analytics")
    && db.rij("A", "google_ads")?.status === "ingetrokken", JSON.stringify(o));

  // ── T-V12: de bedrading ────────────────────────────────────────────────────
  console.log("\nDe bedrading (T-V12)");
  const wortel = join(import.meta.dirname, "..", "..");
  const route = zonderCommentaar(readFileSync(join(wortel, "app/api/oauth/[provider]/disconnect/route.ts"), "utf8"));
  check("T-V12: disconnect roept ontkoppelEnTrekIn( aan", route.includes("ontkoppelEnTrekIn("));
  check("T-V12: disconnect roept trekKoppelingIn( niet meer aan", !route.includes("trekKoppelingIn("));
  check("T-V12: disconnect geeft een waarschuwing mee", route.includes("waarschuwing"));
  check("T-V15: disconnect noemt de onleesbare Google-koppelingen in de waarschuwing", route.includes("onleesbareGoogleKoppelingen"));
  const kaart = zonderCommentaar(readFileSync(join(wortel, "components/settings/koppeling-kaart.tsx"), "utf8"));
  check("T-V12: de kaart leest data.waarschuwing", kaart.includes("data.waarschuwing"));
  const pagina = zonderCommentaar(readFileSync(join(wortel, "app/(app)/settings/page.tsx"), "utf8"));
  // Kritiek: in de kaart-state ging de waarschuwing verloren als de kaart na het verversen verdween
  // (GA4/SC zonder vlag). Hij hoort in de pagina-state.
  check("T-V12: de pagina zet de waarschuwing in zijn eigen banner (niet in de kaart)",
    /setOauthBanner\(\{ soort: "waarschuwing", tekst: waarschuwing \}\)/.test(pagina) && !/useState[^\n]*waarschuwing/.test(kaart));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
