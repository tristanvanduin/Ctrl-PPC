import { TodayFeed } from "@/components/today/today-feed";
import { getAuthUser } from "@/lib/auth/server";
import { godViewToegang } from "@/lib/auth/god-view-toegang";

// De ingelogde landingspagina -- verplaatst van '/' (zie app/page.tsx voor de publieke
// marketingpagina uit Fase 5, Task 1).
//
// Besluit eigenaar (7 december 2026, letterlijk): "God view mag nooit de standaard zijn. God view is
// een upsell, en exclusief."
//
// Vandaag is daarom voor IEDEREEN de triagecockpit (TodayFeed): ook voor een platformbeheerder
// (scope ALL_CLIENTS) en een performance_marketeer, en zonder sessie met ?demo=1 de cockpit in
// demomodus. Tot dit besluit routeerde deze pagina op rol (Fase 5, Task 3: platformscope -> God Mode,
// performance_marketeer -> Agency God View, geen sessie met ?demo=1 -> de God View-demo), en zag de
// eigenaar op Vandaag nooit de cockpit, ook niet het blok "Voorstellen die wachten, per klant" dat hij
// juist voor Vandaag vroeg.
//
// God View staat nu op een eigen route, app/(app)/god-view/page.tsx, met precies de toegangsregels
// die hier stonden (lib/auth/god-view-toegang.ts). De teaser onderaan de cockpit is de upsell en
// hoort alleen bij wie die toegang NIET heeft: wie hem wel heeft, vindt God View in de zijbalk.
export default async function VandaagPage() {
  const user = await getAuthUser();
  return <TodayFeed toonGodViewTeaser={godViewToegang(user) === null} />;
}
