// robots.txt van de website-analyse (robots.ts): groepen, langste match, `*` en `$`, 404 toegestaan, 5xx verboden,
// onze eigen naam boven `*`, en het ophalen met doorverwijzingen langs veiligAdres. Draait via tsx, zonder netwerk.

import { haalRobots, magOphalen, parseRobots, robotsUitAntwoord, SITE_AUDIT_TOKEN, SITE_AUDIT_UA } from "./robots";
import type { Lookup } from "./veilig-adres";
import { haalPaginaHtml } from "./pagina-ophalen";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const U = (p: string) => `https://winkel.example${p}`;

async function main() {
  console.log("groepen en langste match:");
  const r = parseRobots([
    "User-agent: *",
    "Disallow: /checkout",
    "Disallow: /*?sort=",
    "Disallow: /*.pdf$",
    "Allow: /checkout/info",
    "Crawl-delay: 2",
    "Sitemap: https://winkel.example/sitemap.xml",
  ].join("\n"));
  assert(!magOphalen(r, U("/checkout")), "/checkout verboden");
  assert(!magOphalen(r, U("/checkout/stap-1")), "voorvoegsel /checkout verboden");
  assert(magOphalen(r, U("/checkout/info")), "langere Allow wint van kortere Disallow");
  assert(!magOphalen(r, U("/planten?sort=prijs")), "joker * in het midden");
  assert(magOphalen(r, U("/planten?filter=x")), "zonder sort toegestaan");
  assert(!magOphalen(r, U("/folder/prijslijst.pdf")), "$ einde: .pdf verboden");
  assert(magOphalen(r, U("/folder/prijslijst.pdf?v=2")), "$ einde: met querystring niet meer het einde");
  assert(r.crawlDelayS === 2, "Crawl-delay gelezen");
  assert(r.sitemaps.length === 1, "Sitemap gelezen");
  assert(magOphalen(r, U("/robots.txt")), "robots.txt zelf altijd");

  console.log("eigen naam boven *:");
  const eigen = parseRobots(`User-agent: *\nDisallow: /\n\nUser-agent: ${SITE_AUDIT_TOKEN}\nDisallow: /prive\n`);
  assert(magOphalen(eigen, U("/planten")), "onze groep geldt, niet die van *");
  assert(!magOphalen(eigen, U("/prive/x")), "onze eigen Disallow geldt");
  const alleenAnder = parseRobots("User-agent: Googlebot\nDisallow: /\n");
  assert(magOphalen(alleenAnder, U("/")), "alleen een groep voor een ander: alles toegestaan");
  const gedeeld = parseRobots(`User-agent: Googlebot\nUser-agent: *\nDisallow: /a\n`);
  assert(!magOphalen(gedeeld, U("/a/b")), "meerdere user-agents boven één groep");
  const leeg = parseRobots("User-agent: *\nDisallow:\n");
  assert(magOphalen(leeg, U("/alles")), "lege Disallow verbiedt niets");

  console.log("statussen:");
  assert(robotsUitAntwoord(404, "").soort === "alles", "404: alles toegestaan");
  assert(robotsUitAntwoord(410, "").soort === "alles", "410: alles toegestaan");
  assert(robotsUitAntwoord(503, "").soort === "niets", "5xx: alles verboden");
  assert(robotsUitAntwoord(null, "").soort === "niets", "geen antwoord (time-out): alles verboden");
  assert(!magOphalen(robotsUitAntwoord(500, ""), U("/")), "5xx: ook de homepage niet");

  console.log("ophalen:");
  const lookup: Lookup = async (h) => [{ address: h === "intern.example" ? "10.0.0.1" : "93.184.216.34", family: 4 }];
  const gezien: Array<{ url: string; ua: string | null }> = [];
  const nepFetch = async (url: string, init: RequestInit) => {
    gezien.push({ url, ua: new Headers(init.headers).get("user-agent") });
    if (url === "https://winkel.example/robots.txt") return new Response("", { status: 301, headers: { location: "https://www.winkel.example/robots.txt" } });
    if (url === "https://www.winkel.example/robots.txt") return new Response("User-agent: *\nDisallow: /x\n", { status: 200 });
    if (url === "https://omleiding.example/robots.txt") return new Response("", { status: 302, headers: { location: "http://intern.example/robots.txt" } });
    if (url === "https://kapot.example/robots.txt") throw new Error("ECONNRESET");
    return new Response("", { status: 404 });
  };
  const gevolgd = await haalRobots("https://winkel.example", nepFetch, lookup);
  assert(gevolgd.soort === "regels" && !magOphalen(gevolgd, U("/x")), "doorverwijzing gevolgd en gelezen");
  assert(gezien.every((g) => g.ua === SITE_AUDIT_UA), "elke aanvraag met de eigen User-Agent");
  assert((await haalRobots("https://omleiding.example", nepFetch, lookup)).soort === "niets", "doorverwijzing naar een intern adres: alles verboden");
  assert((await haalRobots("https://kapot.example", nepFetch, lookup)).soort === "niets", "netwerkfout: alles verboden");
  assert((await haalRobots("https://geen.example", nepFetch, lookup)).soort === "alles", "404: alles toegestaan");

  console.log("de landingsaudit (haalPaginaHtml): doorverwijzingen binnen het domein, robots.txt per origin:");
  {
    const site: Record<string, { status: number; location?: string; body?: string }> = {
      "http://shop.example/actie": { status: 301, location: "https://shop.example/actie" },
      "https://shop.example/actie": { status: 301, location: "https://www.shop.example/actie" },
      "https://www.shop.example/actie": { status: 200, body: "<h1>Actie</h1>" },
      "https://www.shop.example/weg": { status: 302, location: "https://ander-domein.example/weg" },
      "https://www.shop.example/geheim": { status: 302, location: "https://intern.shop.example/geheim" },
      "https://www.shop.example/blok": { status: 302, location: "https://m.shop.example/blok" },
    };
    const opgehaald: string[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      opgehaald.push(url);
      assert((init.headers as Record<string, string>)["User-Agent"] === SITE_AUDIT_UA && init.redirect === "manual", `${url}: eigen User-Agent, doorverwijzing handmatig`);
      const r = site[url];
      if (!r) return new Response("", { status: 404 });
      return new Response(r.body ?? "", { status: r.status, headers: r.location ? { location: r.location } : {} });
    };
    const robotsPerOrigin = async (origin: string) => origin === "https://m.shop.example" ? parseRobots("User-agent: *\nDisallow: /") : parseRobots("");
    const adres = async (url: string) => (new URL(url).hostname.startsWith("intern.") ? { ok: false as const, reden: "intern" } : { ok: true as const });
    const afh = { fetchFn, robots: robotsPerOrigin, adres };
    assert((await haalPaginaHtml("http://shop.example/actie", afh)) === "<h1>Actie</h1>", "http naar https en kaal domein naar www: de pagina komt door (was null)");
    assert((await haalPaginaHtml("https://www.shop.example/weg", afh)) === null && !opgehaald.some((u) => u.includes("ander-domein")), "doorverwijzing naar een ander domein: null, niet opgehaald");
    assert((await haalPaginaHtml("https://www.shop.example/geheim", afh)) === null && !opgehaald.some((u) => u.includes("intern.")), "doorverwijzing naar een intern adres: null, niet opgehaald");
    assert((await haalPaginaHtml("https://www.shop.example/blok", afh)) === null && !opgehaald.some((u) => u.includes("m.shop.example")), "robots.txt van de origin NA de doorverwijzing weigert: null");
  }

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle robots-tests groen.");
}

void main();
