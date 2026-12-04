// Het verwijderverzoek van Meta (Data Deletion Request Callback).
//
// Meta eist van een app met Facebook Login een manier om gebruikersgegevens te laten verwijderen.
// Haalt iemand de app weg in zijn Facebook-instellingen, dan POST Meta naar onze callback een
// formulierveld `signed_request`: `<handtekening>.<payload>`, allebei base64url. De handtekening
// is HMAC-SHA256 over de payload-STRING (zoals hij binnenkomt, nog gecodeerd) met het app-geheim.
// De payload is JSON met `algorithm`, `expires`, `issued_at` en `user_id` (het app-scoped id).
// Meta wil als antwoord `{ url, confirmation_code }`: een plek waar de gebruiker de status kan
// zien, en een code om zijn verzoek aan te herkennen.
// Bron: https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
//
// WAT WE VAN EEN META-GEBRUIKER BEWAREN: het langlevende token (in de kluis, via agency_connections)
// en het app-scoped id (meta_app_gebruikers, migratie 112). Van een verwerkt verzoek bewaren we
// alleen de bevestigingscode (meta_verwijderbevestigingen, ook 112), zodat de statuspagina een
// code kan herkennen; die code is niet terug te rekenen naar een persoon. De advertentiedata die
// de sync ophaalt, is van het advertentieaccount van de klant van het bureau, niet van deze
// persoon; die blijft. Het verzoek trekt de koppeling in met dezelfde logica als de ontkoppelknop
// (trekKoppelingIn).

import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bewaarKoppeling, trekKoppelingIn } from "@/lib/tenancy/koppelingen";
import { haalMetaGebruikerId } from "@/lib/api/meta-oauth";
import { isOntbrekendeTabel } from "./sync";

export const VERWIJDER_REDEN = "verwijderverzoek van Meta: de gebruiker haalde de app weg";

/** Het pad van de route; de statuspagina in `url` is dezelfde route met ?code=. */
export const VERWIJDER_PAD = "/api/public/meta-gegevensverwijdering";

/** Speling op `expires`, in seconden: de klok van Meta en de onze lopen niet gelijk. */
export const KLOKMARGE_S = 300;

function base64urlNaarBuffer(s: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(s)) return null;
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

export interface GeverifieerdVerzoek {
  userId: string;
  issuedAt: number | null;
}

/**
 * Controleert de handtekening en leest de payload. Null bij alles wat niet klopt: een verkeerde
 * vorm, een ander algoritme, een handtekening die niet past, geen user_id, of een verzoek dat
 * volgens zijn eigen `expires` verlopen is.
 *
 * Zonder deze controle kan iedereen die de URL kent, met een verzonnen user_id de koppeling van
 * een bureau intrekken: de route is publiek, want Meta stuurt geen sessie mee.
 *
 * `expires`: zonder die controle is een eerder onderschept, geldig verzoek later opnieuw af te
 * spelen, en trekt het dan een koppeling in die dezelfde persoon intussen opnieuw gaf. Ontbreekt
 * het veld, dan keuren we niet af: de bron noemt het, maar niet als verplicht.
 */
export function leesSignedRequest(
  signedRequest: string,
  appSecret: string,
  nuInSeconden: number = Date.now() / 1000
): GeverifieerdVerzoek | null {
  if (!appSecret) return null;
  const delen = signedRequest.split(".");
  if (delen.length !== 2 || !delen[0] || !delen[1]) return null;
  const [sigDeel, payloadDeel] = delen;

  const sig = base64urlNaarBuffer(sigDeel);
  const payloadBuf = base64urlNaarBuffer(payloadDeel);
  if (!sig || !payloadBuf) return null;

  const verwacht = createHmac("sha256", appSecret).update(payloadDeel).digest();
  if (sig.length !== verwacht.length || !timingSafeEqual(sig, verwacht)) return null;

  let payload: { algorithm?: unknown; user_id?: unknown; issued_at?: unknown; expires?: unknown };
  try {
    payload = JSON.parse(payloadBuf.toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload.algorithm !== "string" || payload.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
  const userId = typeof payload.user_id === "string" ? payload.user_id
    : typeof payload.user_id === "number" ? String(payload.user_id) : "";
  if (!userId.trim()) return null;
  if (payload.expires !== undefined) {
    if (typeof payload.expires !== "number" || !Number.isFinite(payload.expires)) return null;
    if (payload.expires + KLOKMARGE_S < nuInSeconden) return null;
  }
  const issuedAt = typeof payload.issued_at === "number" ? payload.issued_at : null;
  return { userId, issuedAt };
}

/**
 * De bevestigingscode. Afgeleid uit het verzoek zelf (HMAC met het app-geheim), zodat een herhaald
 * verzoek dezelfde code krijgt. Er staat geen user id in leesbare vorm in: de code komt op een
 * publieke statuspagina en in meta_verwijderbevestigingen.
 */
export function bevestigingscode(verzoek: GeverifieerdVerzoek, appSecret: string): string {
  return createHmac("sha256", appSecret)
    .update(`verwijderverzoek:${verzoek.userId}:${verzoek.issuedAt ?? ""}`)
    .digest("hex")
    .slice(0, 20);
}

/** Legt vast welk Meta-account de koppeling van dit bureau gaf. Zie bewaarMetaKoppeling. */
export async function legMetaGebruikerVast(
  supabase: SupabaseClient,
  agencyId: string,
  metaUserId: string
): Promise<{ ok: boolean; tabelOntbreekt?: boolean; fout?: string }> {
  try {
    const { error } = await supabase.from("meta_app_gebruikers").upsert(
      // vastgelegd_op expliciet: bij een herkoppeling door hetzelfde account moet hij weer de
      // jongste zijn, en een default geldt alleen bij een insert.
      { agency_id: agencyId, meta_user_id: metaUserId, vastgelegd_op: new Date().toISOString() },
      { onConflict: "agency_id,meta_user_id" }
    );
    if (error) return { ok: false, tabelOntbreekt: isOntbrekendeTabel(error), fout: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }
}

export type MetaKoppelUitkomst =
  | { ok: true; waarschuwing?: string }
  | { ok: false; reden: "geen_gebruiker_id" | "opslaan_mislukt" | "vastleggen_mislukt"; fout: string };

/**
 * Bewaart een verse Meta-toestemming SAMEN met wie hem gaf. Dit is wat de OAuth-callback doet na
 * de tokenwissel; het staat hier zodat het met een nep-database te toetsen is.
 *
 * ── GEEN TOKEN ZONDER ID ─────────────────────────────────────────────────
 *
 * Het verwijderverzoek van Meta noemt alleen het app-scoped id. Een token waarvan we niet weten
 * van wie het is, kunnen we bij zo'n verzoek niet vinden; en een verzoek dat niets vindt, kan dan
 * niet zeggen "we hebben niets van u". Daarom:
 *   - geeft /me geen id, dan wordt het token NIET bewaard (een bestaande koppeling blijft zoals ze was);
 *   - mislukt het vastleggen terwijl de tabel er is, dan gaat de net bewaarde koppeling weer dicht;
 *   - alleen zolang migratie 112 niet gedraaid is, blijft de koppeling met een waarschuwing staan.
 *     De verwijderroute antwoordt dan 503, en na de migratie houdt verwerkVerwijderverzoek zo'n
 *     koppeling zonder id tegen (geen bevestigingscode) tot het bureau opnieuw koppelt.
 */
export async function bewaarMetaKoppeling(
  supabase: SupabaseClient,
  input: { agencyId: string; accessToken: string; scopes: string[]; expiresAt: string | null; connectedBy: string | null },
  haalId: (accessToken: string) => Promise<string | null> = haalMetaGebruikerId
): Promise<MetaKoppelUitkomst> {
  const metaUserId = await haalId(input.accessToken).catch(() => null);
  if (!metaUserId) {
    return { ok: false, reden: "geen_gebruiker_id", fout: "Meta gaf geen user id terug (GET /me)" };
  }

  const opgeslagen = await bewaarKoppeling(supabase, {
    agencyId: input.agencyId,
    provider: "meta",
    refreshToken: input.accessToken,
    scopes: input.scopes,
    expiresAt: input.expiresAt,
    connectedBy: input.connectedBy,
  });
  if (!opgeslagen.ok) return { ok: false, reden: "opslaan_mislukt", fout: opgeslagen.fout ?? "opslaan mislukt" };

  const vast = await legMetaGebruikerVast(supabase, input.agencyId, metaUserId);
  if (vast.ok) return { ok: true };
  if (vast.tabelOntbreekt) {
    return { ok: true, waarschuwing: "migratie 112 niet gedraaid: Meta-user id niet vastgelegd; verwijderverzoeken krijgen 503" };
  }
  const reden = `Meta-user id niet vastgelegd (${vast.fout ?? "onbekend"}); koppel opnieuw`;
  const dicht = await trekKoppelingIn(supabase, input.agencyId, "meta", reden);
  return {
    ok: false,
    reden: "vastleggen_mislukt",
    fout: dicht.ok ? reden : `${reden}; en intrekken mislukte: ${dicht.fout}`,
  };
}

export type Verwerking =
  | { status: "verwerkt"; ingetrokken: number; alleenGewist: number }
  | { status: "onvolledig"; ingetrokken: number; zonderId: string[] }
  | { status: "tabel_ontbreekt" }
  | { status: "fout"; fout: string };

/**
 * Verwerkt een geverifieerd verzoek: per bureau waar dit account de JONGSTE Meta-toestemming gaf,
 * gaat de koppeling dicht (token uit de kluis, rij op 'ingetrokken'). Bij bureaus waar later een
 * ander account koppelde, staat diens token in de kluis; daar verdwijnt alleen de rij van dit
 * account. Daarna is er van deze persoon niets meer over.
 *
 * ── "NIETS GEVONDEN" IS ALLEEN EEN ANTWOORD ALS ER NIETS ONBEKENDS IS ──────
 *
 * Geen rijen voor dit id betekent "we bewaren niets van dit account" ALLEEN als elk Meta-token in
 * de kluis een vastgelegd id heeft. Een koppeling met token maar zonder rij in
 * meta_app_gebruikers (gekoppeld vóór migratie 112) kan van deze persoon zijn; dan is de uitkomst
 * 'onvolledig' en komt er geen bevestigingscode. Wat wel te vinden was, is dan al ingetrokken.
 */
export async function verwerkVerwijderverzoek(
  supabase: SupabaseClient,
  metaUserId: string
): Promise<Verwerking> {
  try {
    const { data, error } = await supabase.from("meta_app_gebruikers").select("agency_id").eq("meta_user_id", metaUserId);
    if (error) return isOntbrekendeTabel(error) ? { status: "tabel_ontbreekt" } : { status: "fout", fout: error.message };
    const bureaus = [...new Set(((data ?? []) as { agency_id: string }[]).map((r) => r.agency_id))];

    let ingetrokken = 0;
    let alleenGewist = 0;
    for (const agencyId of bureaus) {
      const { data: jongste, error: e2 } = await supabase.from("meta_app_gebruikers")
        .select("meta_user_id")
        .eq("agency_id", agencyId)
        .order("vastgelegd_op", { ascending: false })
        .limit(1);
      if (e2) return { status: "fout", fout: e2.message };
      const vanDitAccount = ((jongste ?? []) as { meta_user_id: string }[])[0]?.meta_user_id === metaUserId;
      if (vanDitAccount) {
        // trekKoppelingIn wist bij 'meta' ook de rijen van dit bureau in meta_app_gebruikers.
        const r = await trekKoppelingIn(supabase, agencyId, "meta", VERWIJDER_REDEN);
        if (!r.ok) return { status: "fout", fout: r.fout ?? "intrekken mislukt" };
        ingetrokken++;
      } else {
        alleenGewist++;
      }
    }

    // Pas na het intrekken: mislukt dat, dan blijft de rij staan en vindt een herhaald verzoek
    // het bureau nog.
    const { error: e3 } = await supabase.from("meta_app_gebruikers").delete().eq("meta_user_id", metaUserId);
    if (e3) return { status: "fout", fout: e3.message };

    // Meta-tokens waarvan niet vastligt van wie ze zijn.
    const { data: koppelingen, error: e4 } = await supabase.from("agency_connections")
      .select("agency_id, token_ref").eq("provider", "meta");
    if (e4) return { status: "fout", fout: e4.message };
    const { data: bekend, error: e5 } = await supabase.from("meta_app_gebruikers").select("agency_id");
    if (e5) return { status: "fout", fout: e5.message };
    const metId = new Set(((bekend ?? []) as { agency_id: string }[]).map((r) => r.agency_id));
    const zonderId = ((koppelingen ?? []) as { agency_id: string; token_ref: string | null }[])
      .filter((k) => k.token_ref != null && !metId.has(k.agency_id))
      .map((k) => k.agency_id);
    if (zonderId.length > 0) return { status: "onvolledig", ingetrokken, zonderId };

    return { status: "verwerkt", ingetrokken, alleenGewist };
  } catch (e) {
    return { status: "fout", fout: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Het hele antwoord op Meta's POST, los van Next zodat het met een nep-database te toetsen is. De
 * route geeft het app-geheim, de admin-client en de omgeving mee.
 *
 * Alleen een bevestigingscode als er echt gezocht en verwijderd is, en als de code is opgeslagen
 * (de statuspagina herkent alleen opgeslagen codes). Een code bij een ontbrekende tabel, een fout
 * of een token waarvan niet vaststaat van wie het is, zou beweren dat er verwijderd is terwijl dat
 * niet zo is; Meta toont de mislukking dan in zijn dashboard.
 *
 * `handmatigToken`: META_ADS_ACCESS_TOKEN staat in de omgeving (het instellingenscherm beschrijft
 * hoe je er een maakt). Dat token staat niet in de kluis, de code kan het niet wissen en weet niet
 * van wie het is. Zolang het er staat, geen bevestigingscode.
 */
export async function beantwoordVerwijderverzoek(
  req: Request,
  deps: { appSecret: string; supabase: SupabaseClient | null; handmatigToken?: boolean; nuInSeconden?: number }
): Promise<Response> {
  if (!deps.appSecret) return Response.json({ error: "Meta-app niet geconfigureerd" }, { status: 503 });

  const form = await req.formData().catch(() => null);
  const signed = form?.get("signed_request");
  const verzoek = typeof signed === "string" ? leesSignedRequest(signed, deps.appSecret, deps.nuInSeconden) : null;
  if (!verzoek) return Response.json({ error: "Ongeldige signed_request" }, { status: 400 });

  if (!deps.supabase) return Response.json({ error: "Database niet geconfigureerd" }, { status: 503 });

  const uitkomst = await verwerkVerwijderverzoek(deps.supabase, verzoek.userId);
  if (uitkomst.status === "tabel_ontbreekt") {
    return Response.json({ error: "Verwijderen nog niet ingericht (migratie 112)" }, { status: 503 });
  }
  if (uitkomst.status === "fout") {
    console.error("[meta-gegevensverwijdering] verwerken mislukt:", uitkomst.fout);
    return Response.json({ error: "Verwijderen mislukt" }, { status: 500 });
  }
  if (uitkomst.status === "onvolledig") {
    // De bureau-id's alleen in het serverlog: de route is publiek.
    console.error(`[meta-gegevensverwijdering] Meta-koppeling(en) zonder vastgelegd user id: ${uitkomst.zonderId.join(", ")}; laat die bureaus opnieuw koppelen`);
    return Response.json(
      { error: "Niet vast te stellen of alles verwijderd is: er zijn Meta-koppelingen zonder vastgelegd gebruikers-id" },
      { status: 503 });
  }
  if (deps.handmatigToken) {
    console.error("[meta-gegevensverwijdering] META_ADS_ACCESS_TOKEN staat in de omgeving; dat token is niet automatisch te wissen");
    return Response.json(
      { error: "Niet vast te stellen of alles verwijderd is: er staat een handmatig Meta-token in de omgeving" },
      { status: 503 });
  }

  const code = bevestigingscode(verzoek, deps.appSecret);
  const { error } = await deps.supabase.from("meta_verwijderbevestigingen")
    .upsert({ code, afgerond_op: new Date().toISOString() }, { onConflict: "code" });
  if (error) {
    console.error("[meta-gegevensverwijdering] code niet opgeslagen:", error.message);
    return Response.json(
      { error: "Verwijderd, maar de bevestiging is niet opgeslagen" },
      { status: isOntbrekendeTabel(error) ? 503 : 500 });
  }
  const url = `${new URL(req.url).origin}${VERWIJDER_PAD}?code=${encodeURIComponent(code)}`;
  return Response.json({ url, confirmation_code: code });
}

const NIET_OP_TE_VRAGEN = "De status is nu niet op te vragen. Probeer het later opnieuw.";

function tekst(inhoud: string, status: number): Response {
  return new Response(inhoud, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/**
 * De statuspagina waar `url` naar wijst. Meldt alleen een code als afgerond die wij hebben
 * uitgegeven en opgeslagen. Een eerdere versie zei het bij ELKE hex-code, ook een verzonnen; de
 * pagina kon dat niet weten, want er werd niets opgeslagen.
 */
export async function verwijderStatus(req: Request, supabase: SupabaseClient | null): Promise<Response> {
  const code = (new URL(req.url).searchParams.get("code") ?? "").trim().toLowerCase();
  if (!code) return tekst("Geen bevestigingscode opgegeven.", 400);
  // Alleen de vorm die bevestigingscode() maakt; zo herhaalt de pagina geen willekeurige invoer.
  if (!/^[0-9a-f]{20}$/.test(code)) return tekst("Onbekende bevestigingscode.", 404);
  if (!supabase) return tekst(NIET_OP_TE_VRAGEN, 503);
  try {
    const { data, error } = await supabase.from("meta_verwijderbevestigingen")
      .select("afgerond_op").eq("code", code).limit(1);
    if (error) return tekst(NIET_OP_TE_VRAGEN, 503);
    const rij = ((data ?? []) as { afgerond_op: string }[])[0];
    if (!rij) return tekst(`Onbekende bevestigingscode ${code}: deze code is niet door ons uitgegeven.`, 404);
    return tekst(
      `Verwijderverzoek ${code}: afgerond op ${String(rij.afgerond_op).slice(0, 10)}. De Meta-koppeling en het bijbehorende toegangstoken zijn verwijderd.`,
      200);
  } catch {
    return tekst(NIET_OP_TE_VRAGEN, 503);
  }
}
