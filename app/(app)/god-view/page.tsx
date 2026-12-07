import { GodMode } from "@/components/terminal/god-mode";
import { AgencyGodView } from "@/components/terminal/agency-god-view";
import { GodViewDemo } from "@/components/terminal/god-view-demo";
import { GodViewTeaser } from "@/components/terminal/god-view-teaser";
import { getAuthUser } from "@/lib/auth/server";
import { godViewToegang } from "@/lib/auth/god-view-toegang";

// God View: een eigen route, niet meer de landingspagina.
//
// Besluit eigenaar (7 december 2026, letterlijk): "God view mag nooit de standaard zijn. God view is
// een upsell, en exclusief." Tot dan stond dit op /vandaag, gerouteerd op rol; nu is /vandaag voor
// iedereen de cockpit (zie de kop van app/(app)/vandaag/page.tsx) en staat God View hier.
//
// De toegangsregels zijn precies die van de vroegere vandaag-pagina (lib/auth/god-view-toegang.ts):
//
//   platform-brede scope (ALL_CLIENTS)          -> God Mode
//   performance_marketeer                       -> Agency God View
//   geen sessie EN ?demo=1                      -> GodViewDemo (statische data uit
//                                                  lib/demo/god-view-demo.ts, geen echte fetch)
//   iedereen anders                             -> de upsell (GodViewTeaser): fictieve, als
//                                                  voorbeeld gelabelde cijfers, GEEN data
//
// De demo-tak staat bewust ACHTER de sessiecheck: een ingelogde gebruiker die ?demo=1 in de URL
// heeft, ziet zijn eigen view (of de upsell), nooit stilzwijgend fictieve data. En wie ingelogd is
// zonder toegang krijgt met ?demo=1 dus ook de upsell, niet de demo.
//
// Dit is UI-gating. De data zelf schermen de API-routes af: /api/platform/god-mode, god-view en
// god-view-churn alleen op ALL_CLIENTS, /api/platform/agency-churn en agency-macrotrends op
// client:read, het eigen bureau, de Growth-tier EN dezelfde regel als hier (godViewToegang): wie hier
// de upsell krijgt, krijgt daar een 403. De route is niet publiek (lib/auth/roles.ts,
// isPublicPath), staat in robots.ts onder disallow en niet in de sitemap.
export default async function GodViewPage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string }>;
}) {
  const user = await getAuthUser();
  const toegang = godViewToegang(user);
  if (toegang === "platform") return <GodMode />;
  if (toegang === "bureau") return <AgencyGodView />;
  if (!user && (await searchParams).demo === "1") return <GodViewDemo />;
  return <GodViewTeaser />;
}
