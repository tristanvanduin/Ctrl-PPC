// =====================================================================
// Centrale toegangscontrole. Staat ALTIJD aan; of hij afgedwongen wordt beslist alleen
// authAfgedwongen() uit lib/auth/afdwingen.ts. De enige uitzondering is O1_AUTH_ENFORCED=false
// buiten Vercel, voor lokaal werk en de browserpoorten tegen localhost. Op Vercel (productie en
// Preview) telt "false" niet en hoeft de vlag dus niet gezet te worden; een leeg of verkeerd
// getypte vlag laat de controle aan. Tot december 2026 was het omgekeerd: alleen precies "true"
// zette hem aan, en een vergeten vlag maakte van elke API-route een open doorgang met de
// service-rol (Supabase-onderzoek, punt A5).
//
// Sessies, cookies, redirects en de lookups zijn getest tegen de echte productie-Supabase
// (masterplan 15.7): publieke paden blijven publiek, beveiligde paden redirecten,
// eigen-bureau-toegang wordt toegelaten, andere-bureau-toegang geweigerd.
//
// Ontbreekt de Supabase-configuratie, dan is er niets om tegen te toetsen: beveiligde paden
// krijgen dan een 503 in plaats van doorgelaten te worden. Publieke paden, cron en het
// CRON_SECRET gaan daarvoor al door.
//
// De scope-check hier dekt het beurs-id in de querystring en in het paginapad. Staat het in
// een request-body, dan kan de middleware er niet bij zonder de stream op te eten; die
// routes gebruiken requireClientAccess uit lib/auth/server.ts.
//
// ── WAAROM DIT NOG middleware.ts HEET EN GEEN proxy.ts ──────────────────────
//
// Next 16 schaft de naam `middleware` af en waarschuwt daarover bij elke build. De hernoeming
// is geprobeerd en TERUGGEDRAAID, want in 16.2.2 met Turbopack wordt proxy.ts niet
// geregistreerd. Gemeten aan .next/server/middleware-manifest.json na een schone build:
//
//   middleware.ts  →  "middleware": { "/": { ...matchers... } }
//   proxy.ts       →  "middleware": {}, "sortedMiddleware": []
//
// Zowel `export function proxy` als `export default` geprobeerd; beide leeg. De build meldt
// intussen wel "ƒ Proxy (Middleware)" in de routetabel, dus de build zegt ja terwijl het
// manifest nee zegt -- er is geen foutmelding die dit verklapt. Hernoemen zou de hele
// toegangscontrole stilzwijgend hebben uitgezet.
//
// Opnieuw proberen bij een volgende Next-versie, en dan het manifest controleren en niet de
// buildmelding geloven.
//
// STAND 2026-08-05: dit project draait 16.2.2, en op npm staat 16.3.0. De voorwaarde voor een
// hertest is dus vervuld, maar een Next-upgrade is een aparte beslissing en geen bijproduct van
// een hernoeming. De volgorde als je het doet:
//
//   1. upgraden en de poorten draaien -- eerst zonder iets te hernoemen;
//   2. dan pas middleware.ts -> proxy.ts, schoon bouwen (.next weg), en
//      .next/server/middleware-manifest.json openen;
//   3. staat daar "middleware": {} met een lege sortedMiddleware, dan is er niets geregistreerd
//      en moet de hernoeming terug -- ook als de routetabel "ƒ Proxy (Middleware)" meldt.
//
// Draai stap 2 niet met een server aan: die serveert uit dezelfde .next.
// =====================================================================

import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import {
  isPublicPath, isCronPath, capabilityForApi, can, canAccessClient, clientIdsUitVerzoek, alleenSessieNodig,
} from "@/lib/auth/roles";
import { ACTIEF_BUREAU_COOKIE, bepaalScope } from "@/lib/auth/scope";
import { authAfgedwongen } from "@/lib/auth/afdwingen";

export async function middleware(request: NextRequest) {
  // De www/non-www- en .nl->.com-doorverwijzing stond hier tot een productie-uitval met
  // ERR_TOO_MANY_REDIRECTS: Vercel doet die doorverwijzing sinds kort zelf op domeinniveau,
  // en de twee bleken elkaar te lussen. Verwijderd, niet uitgeschakeld -- de doorverwijzing
  // hoort nu op precies één plek te staan, niet op twee die elkaar kunnen tegenspreken.
  // lib/domein.ts en lib/__domein_test.ts zijn om dezelfde reden verwijderd.

  if (!authAfgedwongen()) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  // Cron blijft op het bestaande CRON_SECRET-headerpatroon: de route valideert zelf.
  if (isCronPath(pathname)) return NextResponse.next();

  // Interne server-naar-server-aanroepen dragen geen browsersessie maar wel het CRON_SECRET:
  // trigger-sops fetcht de analyse-routes op de eigen origin, en zonder deze doorgang zou het
  // AANZETTEN van de vlag alle automatische SOP-runs op de inlogwal laten stuklopen — precies
  // het soort activatieverrassing dat de /api/cron-paden al eens raakte (zie de bugfix-notitie
  // van 17 augustus in lib/auth/roles.ts). Zonder secret in de omgeving bestaat deze doorgang
  // niet (fail-closed);
  // de route-eigen checks (vereisKlantToegangUitBody) hanteren hetzelfde geheim.
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    // Zonder configuratie is er geen sessie te toetsen. Doorlaten betekende hier: elke
    // API-route open met de service-rol, en dat valt niet op omdat alles gewoon werkt. Een 503
    // valt wel op, en zegt dat het aan de omgeving ligt en niet aan de gebruiker.
    console.error("[middleware] toegangscontrole staat aan maar de Supabase-configuratie ontbreekt; 503");
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Toegangscontrole niet geconfigureerd" }, { status: 503 });
    }
    return new NextResponse("Tijdelijk niet beschikbaar: de toegangscontrole is niet geconfigureerd.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isApi = pathname.startsWith("/api/");
  if (!user) {
    if (isApi) return NextResponse.json({ error: "Niet ingelogd" }, { status: 401 });
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  // Dezelfde afleiding als in lib/auth/server.ts, uit één bestand. Hier stond eerst een eigen
  // kopie die scopeFor() rechtstreeks aanriep, en die gaf voor een organisatiebrede rol
  // ALL_CLIENTS terug: élke klant van élk bureau. De bureaugrens uit migratie 057 was daarmee
  // wel in de database en in de routes doorgevoerd, maar niet in de poortwachter ervoor.
  // Met het actieve bureau uit de cookie, zoals lib/auth/server.ts: rol en klanten volgen dat bureau.
  const { role, scope } = await bepaalScope(supabase as never, user.id, request.cookies.get(ACTIEF_BUREAU_COOKIE)?.value ?? null);

  // Elk id dat het verzoek noemt, niet alleen het eerste: een route die clientId leest terwijl
  // hier alleen client_id was getoetst, gaf de gegevens van een klant buiten de scope terug.
  const clientIds = clientIdsUitVerzoek(pathname, request.nextUrl.searchParams);
  if (clientIds.some((id) => !canAccessClient(scope, id))) {
    if (isApi) return NextResponse.json({ error: "Onvoldoende rechten" }, { status: 403 });
    const url = request.nextUrl.clone();
    // '/' is sinds Fase 5 de publieke marketingpagina, niet meer de ingelogde cockpit -- een
    // ingelogde gebruiker die hier terechtkomt hoort naar zijn eigen startpagina terug te gaan,
    // niet naar de uitlogpagina van het product.
    url.pathname = "/vandaag";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Een gebruiker die zichzelf net aanmeldde heeft nog geen rol; de route die zijn eigen bureau inricht,
  // toetst zelf (alleenSessieNodig, één exact pad). De sessie is hierboven al geëist.
  if (isApi && alleenSessieNodig(pathname)) return response;

  if (isApi && !can(role, capabilityForApi(pathname, request.method))) {
    return NextResponse.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }

  return response;
}

export const config = {
  // Alles behalve de statische Next-assets; de fijnmazige uitzonderingen (login, auth,
  // bestanden, cron) zitten in het pure beleid hierboven.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
