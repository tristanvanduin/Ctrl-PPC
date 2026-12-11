// Test: Toewijzen op Vandaag en de uitweg uit de demo (ronde 11 december 2026).
// Draaien: tsx components/today/__toewijzen_test.ts
//
// 1. De knop Toewijzen toonde in de ECHTE feed de drie verzonnen namen uit MOCK_TEAM en schreef die
//    keuze echt weg. Nu: in de demo de demonamen, daarbuiten de collega's uit /api/team, en geen
//    knop als die lijst er niet is.
// 2. "Terug naar de echte feed" in de demobanner ging naar "/" (de publieke homepage).

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FeedCard } from "./feed-card";
import { toewijsKeuzes } from "@/lib/feed/toewijzen";
import { MOCK_TEAM } from "@/lib/feed/owners-mock";
import type { FeedItem } from "@/lib/feed/feed-item";

const req = createRequire(__filename);
const React = req("react") as typeof import("react");
const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── toewijsKeuzes ──
check("demo: de demonamen", JSON.stringify(toewijsKeuzes({ demo: true, team: null })) === JSON.stringify(MOCK_TEAM));
check("echt, team nog niet geladen: niemand", toewijsKeuzes({ demo: false, team: null }) === null);
check("echt, team geweigerd: niemand", toewijsKeuzes({ demo: false, team: { ok: false, leden: [] } }) === null);
check("echt, team leeg: niemand", toewijsKeuzes({ demo: false, team: { ok: true, leden: [] } }) === null);
const echt = toewijsKeuzes({ demo: false, team: { ok: true, leden: [{ naam: "Collega A" }, { naam: " " }, { naam: "Collega B" }, { naam: "Collega A" }] } });
check("echt: de collega's, zonder lege of dubbele", JSON.stringify(echt) === JSON.stringify(["Collega A", "Collega B"]), JSON.stringify(echt));
check("echt: nooit een demonaam", !(echt ?? []).some((n) => (MOCK_TEAM as readonly string[]).includes(n)));

// ── FeedCard ──
const item: FeedItem = {
  id: "x", clientId: "k1", clientName: "Klant", channel: "google", severity: "decision", type: "decision",
  title: "Titel", explanation: "", status: "new", ownerId: null, ownerName: null, ownerIsMock: false,
  impactValue: null, impactLabel: "", impactType: "estimated", impactDirection: "neutral",
  primaryAction: { kind: "view", label: "Bekijk" }, secondaryActions: [],
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", dueAt: null, snoozedUntil: null,
  snoozeReason: null, resolvedAt: null, autoResolved: false, resolutionReason: null, iceScore: null,
  clientUrl: "/client/k1", actionUrl: "/client/k1", source: "signal", isMock: false,
} as FeedItem;
const leeg = () => {};
const render = (toewijsNamen: readonly string[] | null) =>
  renderToStaticMarkup(React.createElement(FeedCard, { item, toewijsNamen, onSnooze: leeg, onAssign: leeg, onStatus: leeg }));
const zonder = render(null);
check("zonder namen: geen toewijsknop", !/aria-label="Toewijzen"/.test(zonder), zonder);
check("zonder namen: 'Niet toegewezen' is geen knop", !/<button[^>]*>(?:(?!<\/button>).)*Niet toegewezen/.test(zonder));
check("zonder namen: wel 'Niet toegewezen' als status", zonder.includes("Niet toegewezen"));
const met = render(["Collega A"]);
check("met namen: toewijsknop", /aria-label="Toewijzen"/.test(met), met);

// ── Bron ──
const wortel = join(__dirname, "..", "..");
const kaart = readFileSync(join(wortel, "components/today/feed-card.tsx"), "utf8");
check("feed-card leest MOCK_TEAM niet meer", !/MOCK_TEAM|owners-mock/.test(kaart));
check("feed-card zegt niet meer 'echte toewijzing (geen demo)'", !kaart.includes("echte toewijzing (geen demo)"));
const feed = readFileSync(join(wortel, "components/today/today-feed.tsx"), "utf8");
check("demobanner linkt niet naar /", !/<Link href="\/"/.test(feed));
check("uitweg is de cockpit met de demovlag uit", /ECHTE_FEED_HREF = "\/vandaag\?demo=0"/.test(feed) && /href=\{ECHTE_FEED_HREF\}/.test(feed));
// Een next/link naar dezelfde route bouwt TodayFeed niet opnieuw op: de demovlag (één keer gelezen)
// en de module-caches bleven staan, het scherm bleef demo terwijl de adresbalk demo=0 zei.
check("uitweg uit de demo is een harde navigatie (geen next/link)", /<a href=\{ECHTE_FEED_HREF\}/.test(feed) && !/<Link href=\{ECHTE_FEED_HREF\}/.test(feed));
// /api/team vereist sprint:write: zonder dat recht (meekijker) en in de demo geen verzoek.
const effect = /useEffect\(\(\) => \{\s*if \(!haalTeamNu\) return;[\s\S]*?haalTeam\(\)[\s\S]*?\}, \[haalTeamNu\]\)/.test(feed);
check("teamlijst alleen met sprint:write en buiten de demo",
  effect && /const magToewijzen = !access\.loading && access\.can\("sprint:write"\)/.test(feed) && /const haalTeamNu = magToewijzen && !feed\.demoMode/.test(feed)
    && (feed.match(/haalTeam\(\)/g) ?? []).length === 1);
check("echte feed geeft toewijsNamen door", /<FeedCard[^>]*toewijsNamen=\{toewijsNamen\}/.test(feed));

console.log(`toewijzen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
