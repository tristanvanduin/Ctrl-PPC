"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { Loader2, AlertTriangle, Scale, Eye, CheckCircle2, DatabaseZap, MoonStar, PlugZap } from "lucide-react";
import { useTodayFeed } from "@/lib/feed/use-today-feed";
import type { FeedItem, FeedSeverity, FeedChannel } from "@/lib/feed/feed-item";
import { FeedCard } from "./feed-card";
import { Kerncijfer } from "@/components/ui/kerncijfer";
import { CodeRoodPaneel } from "@/components/adoptie/code-rood-paneel";
import { GodViewTeaser } from "@/components/terminal/god-view-teaser";
import { WachtendeVoorstellenPerKlant } from "./wachtende-voorstellen";
import { Uitleg } from "@/components/ui/uitleg";
import { useKlanten } from "@/lib/clients";
import { useAccess } from "@/lib/auth/use-access";
import { toonDatum } from "@/lib/weergave/analysetekst";
import { haalTeam, type TeamResultaat } from "@/components/insights/eigenaar-kiezer";
import { toewijsKeuzes } from "@/lib/feed/toewijzen";

/** De uitweg uit de demo: de cockpit zelf, met de demovlag van het tabblad uit. */
export const ECHTE_FEED_HREF = "/vandaag?demo=0";

// De "Vandaag"-cockpit: cross-client triage. Beantwoordt in één blik — is er iets kapot,
// welke beslissingen wachten, wat moet vandaag, wat is nieuw, en wie is veilig buiten beeld.
// Leest bestaande bronnen via useTodayFeed; verandert geen analyse/forecast/drempel.

type OwnerFilter = "team" | "mine" | "unassigned";
type ChannelFilter = "all" | FeedChannel;

// Per band: de sortering blijft zichtbaar (die bepaalt hoe je de lijst leest), wanneer iets in de
// band komt staat achter de i (besluit eigenaar, 7 december 2026: informatieteksten achter een i).
// Die drie definities stonden eerder als losse kaart over de kleuren in de rechterkolom.
const BANDS: { key: FeedSeverity; label: string; sortering: string | null; uitleg: string; icon: React.ReactNode; dot: string; count: string }[] = [
  { key: "critical", label: "Kapot / tijdkritisch", sortering: "gesorteerd op € risico", uitleg: "Rood: tracking/sync kapot, budget acuut fout, grote spend-anomalie, conversies vallen weg, deadline vandaag/verlopen. Schaars en vandaag actioneerbaar.", icon: <AlertTriangle className="w-4 h-4 text-red-500" />, dot: "bg-red-500", count: "bg-red-500 text-white" },
  { key: "decision", label: "Beslissing gevraagd", sortering: "gesorteerd op impact & ICE", uitleg: "Oranje: beslissing nodig, substantiële afwijking, hoge ICE, budgetherallocatie. Door de data voorbereid.", icon: <Scale className="w-4 h-4 text-amber-500" />, dot: "bg-amber-400", count: "bg-amber-400 text-white" },
  { key: "watch", label: "Volgt / deze week", sortering: null, uitleg: "Geel: optimalisatiekans, trendverslechtering, monitoring. Geen brand, kan wachten.", icon: <Eye className="w-4 h-4 text-gray-400" />, dot: "bg-gray-300", count: "bg-gray-300 text-brand-gray" },
];

function Pulse({ label, value, tone }: { label: string; value: string; tone?: "warn" | "ok" }) {
  // De pols van de dag. Het kaartje blijft van deze pagina; het cijfer erin komt uit de gedeelde
  // tegel, zodat het dezelfde maat heeft als hetzelfde soort cijfer op een klantpagina.
  return (
    <div className="bg-card rounded-xl border border-border px-3.5 py-2 shadow-sm min-w-[104px]">
      <Kerncijfer
        label={label}
        waarde={value}
        formaat="compact"
        toon={tone === "warn" ? "waarschuwing" : tone === "ok" ? "goed" : undefined}
      />
    </div>
  );
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; l: string }[] }) {
  return (
    // B24: "Alle kanalen" brak op 390 over twee regels; de knoppen blijven heel en de groep schuift
    // als hij niet past.
    <div className="inline-flex max-w-full overflow-x-auto bg-gray-100 border border-border rounded-lg p-0.5 gap-0.5">
      {options.map((o) => (
        <button key={o.v} onClick={() => onChange(o.v)} className={`shrink-0 whitespace-nowrap text-[12.5px] font-medium px-3 py-1.5 rounded-md transition-colors ${value === o.v ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground hover:text-brand-gray"}`}>{o.l}</button>
      ))}
    </div>
  );
}

const eur = (v: number): string => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v);

// Hoeveel kaarten per band standaard zichtbaar zijn voor "Toon meer" inklapt. Elke band rendert
// zonder deze grens ongelimiteerd -- gemeten op demo-greentech: 349 kaarten in één ongepagineerde
// kolom, een pagina van bijna 57.000px. Precies het soort "het is geen bug, het rendert gewoon"
// dat deze codebase elders al kent (zie AGENTS.md's kaartoverloop-controle): geen van de tests of
// de build zag dit, want er is niets kapot -- de lijst is alleen nooit bedoeld om ongelimiteerd te
// tonen op een "wat vraagt vandaag aandacht"-triagescherm.
const BAND_PAGE_SIZE = 15;

// toonGodViewTeaser: alleen voor wie GEEN toegang tot God View heeft (de server beslist het,
// app/(app)/vandaag/page.tsx met lib/auth/god-view-toegang.ts). Sinds het besluit van 7 december
// 2026 ziet iedereen deze cockpit, ook de platformbeheerder en de performance_marketeer; die vinden
// God View in de zijbalk en krijgen hier geen upsell voor iets wat ze al hebben.
/**
 * Een bureau zonder één klant (net zelf aangemeld, lib/tenancy/aanmelden.ts): geen lege cockpit maar de
 * eerste stap, Google Ads koppelen in Instellingen. Daarna zet de Google-accountkeuze de actieve accounts
 * als klanten klaar (lib/tenancy/google-automatisch.ts).
 */
function EersteStap({ groet, magKoppelen }: { groet: string; magKoppelen: boolean }) {
  // Alleen wie mag koppelen (connection:manage, de admin) krijgt de knop; een meekijker of specialist zonder
  // toegewezen klanten kan niet koppelen en krijgt de weg naar de beheerder (review 10 december 2026, punt 11).
  if (!magKoppelen) {
    return (
      <div className="space-y-6" data-eerste-stap="geen-klanten">
        <h1 className="text-page font-bold text-brand-blue-ink">{groet}</h1>
        <div className="rounded-xl border border-border bg-card shadow-sm p-10 text-center max-w-xl mx-auto">
          <p className="text-title font-semibold text-brand-gray">Je hebt nog geen klanten.</p>
          <p className="text-lead text-muted-foreground mt-1.5">Vraag de beheerder van je bureau om je klanten toe te wijzen.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-6" data-eerste-stap="google-ads">
      <h1 className="text-page font-bold text-brand-blue-ink">{groet}</h1>
      <div className="rounded-xl border border-border bg-card shadow-sm p-10 text-center max-w-xl mx-auto">
        <div className="w-12 h-12 rounded-full bg-brand-blue/10 flex items-center justify-center mx-auto mb-4"><PlugZap className="w-6 h-6 text-brand-blue-ink" /></div>
        <p className="text-title font-semibold text-brand-gray">Je bureau heeft nog geen klanten.</p>
        <p className="text-lead text-muted-foreground mt-1.5">
          Koppel Google Ads. Daarna zetten we de actieve accounts als klanten van je bureau klaar en halen we de cijfers op.
        </p>
        <div className="flex gap-2.5 justify-center mt-5">
          <Link href="/settings#google-ads" className="text-lead font-semibold text-white bg-brand-blue rounded-lg px-4 py-2 hover:brightness-110">Google Ads koppelen</Link>
        </div>
      </div>
    </div>
  );
}

export function TodayFeed({ toonGodViewTeaser = false }: { toonGodViewTeaser?: boolean }) {
  const feed = useTodayFeed();
  const { stand: klantenStand, klanten } = useKlanten();
  const access = useAccess();
  const [owner, setOwner] = useState<OwnerFilter>("team");
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [expanded, setExpanded] = useState<Record<FeedSeverity, boolean>>({ critical: false, decision: false, watch: false });
  const [wachtendAlles, setWachtendAlles] = useState(false);
  // Echte collega's voor Toewijzen (lib/feed/toewijzen.ts); in de demo de vaste demonamen.
  // Alleen ophalen als toewijzen mag: /api/team vereist sprint:write, en een meekijker kreeg anders
  // bij elk openen van Vandaag een 403 in de console, voor een uitkomst die vooraf vaststaat. In de
  // demo zijn het de vaste demonamen; dan ook geen verzoek.
  const magToewijzen = !access.loading && access.can("sprint:write");
  const haalTeamNu = magToewijzen && !feed.demoMode;
  const [team, setTeam] = useState<TeamResultaat | null>(null);
  useEffect(() => {
    if (!haalTeamNu) return;
    let actief = true;
    haalTeam().then((t) => { if (actief) setTeam(t); });
    return () => { actief = false; };
  }, [haalTeamNu]);
  const toewijsNamen = useMemo(
    () => toewijsKeuzes({ demo: feed.demoMode, team: haalTeamNu ? team : null }),
    [feed.demoMode, haalTeamNu, team],
  );

  const match = useMemo(() => (i: FeedItem): boolean => {
    if (channel !== "all" && i.channel !== channel) return false;
    if (owner === "unassigned" && i.ownerName) return false;
    if (owner === "mine" && i.ownerName !== feed.currentUser) return false;
    return true;
  }, [channel, owner, feed.currentUser]);

  const bands = useMemo(() => ({
    critical: feed.bands.critical.filter(match),
    decision: feed.bands.decision.filter(match),
    watch: feed.bands.watch.filter(match),
  }), [feed.bands, match]);

  const myActions = useMemo(() => feed.myActions.filter(match), [feed.myActions, match]);
  const snoozedVisible = useMemo(() => feed.snoozed.filter(match), [feed.snoozed, match]);
  const totalVisible = bands.critical.length + bands.decision.length + bands.watch.length;

  const now = new Date();
  const greeting = now.getHours() < 12 ? "Goedemorgen" : now.getHours() < 18 ? "Goedemiddag" : "Goedenavond";
  // C18 (#79): alleen de eerste letter als hoofdletter; `capitalize` op de hele string gaf "December".
  const datumKaal = now.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const dateStr = datumKaal.charAt(0).toUpperCase() + datumKaal.slice(1);

  const zonderKlanten = !feed.demoMode && klantenStand.status === "klaar" && klantenStand.sessie && !klantenStand.isPlatform && !klantenStand.zonderBureau && klanten.length === 0;
  if (feed.loading || (zonderKlanten && access.loading)) {
    return <div className="flex items-center justify-center py-20 gap-3"><Loader2 className="w-6 h-6 animate-spin text-brand-blue-ink" /><p className="text-sm text-muted-foreground">Vandaag samenstellen…</p></div>;
  }

  // Ingelogd, eigen bureau, nog geen enkele klant: de eerste stap in plaats van een lege cockpit.
  if (zonderKlanten) {
    return <EersteStap groet={greeting} magKoppelen={access.can("connection:manage")} />;
  }

  // Geen live data én geen demo-mode: heldere data-unavailable state i.p.v. stilletjes demo tonen.
  if (!feed.demoMode && !feed.hasRealData) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-page font-bold text-brand-blue-ink">{greeting}{feed.currentUser ? `, ${feed.currentUser.split("@")[0]}` : ""}</h1>
          <p className="text-lead text-muted-foreground">{dateStr}</p>
        </div>
        {feed.error && <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-body text-amber-800">{feed.error}</div>}
        <div className="rounded-xl border border-border bg-card shadow-sm p-10 text-center max-w-xl mx-auto">
          <div className="w-12 h-12 rounded-full bg-brand-blue/10 flex items-center justify-center mx-auto mb-4"><DatabaseZap className="w-6 h-6 text-brand-blue-ink" /></div>
          <p className="text-title font-semibold text-brand-gray">Geen live data beschikbaar voor de Vandaag-feed.</p>
          <p className="text-lead text-muted-foreground mt-1.5">Koppel databronnen of bekijk een demo van de triagecockpit.</p>
          <div className="flex gap-2.5 justify-center mt-5">
            <Link href="/vandaag?demo=1" className="text-lead font-semibold text-white bg-brand-blue rounded-lg px-4 py-2 hover:brightness-110">Bekijk demo</Link>
            <Link href="/portfolio" className="text-lead font-semibold text-brand-gray border border-border rounded-lg px-4 py-2 hover:border-brand-blue hover:text-brand-blue-ink">Ga naar portfolio</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Kop + pols */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-page font-bold text-brand-blue-ink">{greeting}{feed.currentUser ? `, ${feed.currentUser.split("@")[0]}` : ""}</h1>
          <p className="text-lead text-muted-foreground">{dateStr}</p>
        </div>
        {/* B24 (visuele ronde, #80): op 390 stonden de telkaarten 2-2-1, elk zo breed als zijn
            label. Nu een raster van twee gelijke kolommen, een oneven laatste over de volle breedte;
            vanaf sm weer naast elkaar. */}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap [&>*:last-child:nth-child(odd)]:col-span-2" data-telkaarten="">
          <Pulse label="Klanten met aandacht" value={String(feed.pulse.attention)} tone={feed.pulse.attention > 0 ? "warn" : "ok"} />
          <Pulse label="Klanten op koers" value={String(feed.pulse.onTrack)} tone="ok" />
          <Pulse label="Risico open (gemeten)" value={feed.pulse.measuredRisk > 0 ? eur(feed.pulse.measuredRisk) : "€0"} tone={feed.pulse.measuredRisk > 0 ? "warn" : undefined} />
          <Pulse label="Acties niet toegewezen" value={String(feed.pulse.unassigned)} tone={feed.pulse.unassigned > 0 ? "warn" : undefined} />
          {feed.pulse.openTodos > 0 && <Pulse label="Taken open" value={String(feed.pulse.openTodos)} />}
        </div>
      </div>

      {feed.error && <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-body text-amber-800">{feed.error}</div>}
      {feed.demoMode && (
        <div className="rounded-lg border border-purple-300 bg-purple-50 px-4 py-3 text-[12.5px] text-purple-900 flex items-start gap-2.5">
          <MoonStar className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">
            <strong>Demo-modus actief:</strong> deze signalen zijn voorbeelddata en tellen niet mee als echte businessdata. De cijfers hieronder zijn <strong>demo-cijfers</strong>.
            {/* Naar de cockpit, niet naar "/" (de publieke homepage). ?demo=0 zet de demovlag van dit
                tabblad uit (lib/demo/demo-mode.ts); zonder die bleef /vandaag de demo tonen.
                Een HARDE navigatie, geen next/link: binnen de client naar dezelfde route bleef
                TodayFeed staan, useTodayFeed las de demovlag maar één keer, en de module-caches
                (teamlijst, de Supabase-singleton, de klantenlijst) hielden de demo vast. De
                adresbalk zei demo=0, het scherm bleef demo. */}
            <a href={ECHTE_FEED_HREF} className="ml-2 font-semibold underline whitespace-nowrap">Terug naar de echte feed →</a>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex items-center gap-2 flex-wrap">
        <Seg value={owner} onChange={setOwner} options={[{ v: "team", l: "Team" }, { v: "mine", l: "Mijn" }, { v: "unassigned", l: "Niet toegewezen" }]} />
        <Seg value={channel} onChange={setChannel} options={[{ v: "all", l: "Alle kanalen" }, { v: "google", l: "Google" }, { v: "meta", l: "Meta" }, { v: "linkedin", l: "LinkedIn" }, { v: "microsoft", l: "Microsoft" }]} />
        <span className="ml-auto text-meta text-muted-foreground bg-card border border-border rounded-full px-3 py-1">Nieuw sinds gisteren · {feed.pulse.newSince}</span>
      </div>

      {/* minmax(0,1fr): met een kale 1fr kreeg de hoofdkolom de breedte van zijn breedste inhoud en
          duwde de rechterkolom tussen 1024 en ~1160 px over de schermrand. */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        {/* Feed */}
        <div className="space-y-6">
          {/* Code Rood/Amber: klant-churnrisico, los van de triage-banden hieronder -- zie de
              koptekst van code-rood-paneel.tsx voor waarom dit een eigen vocabulaire heeft. Toont
              zichzelf niet (null) zolang er niets open staat. */}
          <CodeRoodPaneel />

          {/* Welke beslissingen wachten, per klant: aantal en zwaarste voorstel uit dezelfde bron als
              "Wat nu" op het Overzicht. Los van de filters hierboven (die gaan over de feedkaarten). */}
          {feed.wachtend && (
            <WachtendeVoorstellenPerKlant stand={feed.wachtend} alles={wachtendAlles} onAlles={() => setWachtendAlles(true)} />
          )}

          {BANDS.map((b) => (
            <section key={b.key}>
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className={`w-2.5 h-2.5 rounded-full ${b.dot}`} />
                <h2 className="text-sm font-bold text-brand-gray">{b.label}</h2>
                <span className={`text-meta font-bold rounded-full px-2 py-0.5 tabular-nums ${b.count}`}>{bands[b.key].length}</span>
                <Uitleg label={`Wanneer staat iets in ${b.label}?`}>{b.uitleg}</Uitleg>
                {b.sortering && <span className="text-meta text-muted-foreground ml-auto text-right">{b.sortering}</span>}
              </div>
              {bands[b.key].length === 0 ? (
                <p className="text-body text-muted-foreground bg-card border border-border rounded-lg px-4 py-3">Niets in deze band{owner !== "team" || channel !== "all" ? " binnen dit filter" : ""}.</p>
              ) : (
                <div className="space-y-2">
                  {(expanded[b.key] ? bands[b.key] : bands[b.key].slice(0, BAND_PAGE_SIZE)).map((item) => (
                    <FeedCard key={item.id} item={item} toewijsNamen={toewijsNamen} onSnooze={feed.snooze} onAssign={feed.assign} onStatus={feed.setStatus} />
                  ))}
                  {!expanded[b.key] && bands[b.key].length > BAND_PAGE_SIZE && (
                    <button
                      onClick={() => setExpanded((prev) => ({ ...prev, [b.key]: true }))}
                      className="text-meta font-medium text-brand-blue-ink hover:underline px-1"
                    >
                      Toon {bands[b.key].length - BAND_PAGE_SIZE} meer
                    </button>
                  )}
                </div>
              )}
            </section>
          ))}

          {totalVisible === 0 && (
            <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50 px-5 py-4 text-lead text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4.5 h-4.5" />
              Onder deze lijn: {feed.pulse.onTrack} klanten op koers, niets dat vandaag je aandacht vraagt.
            </div>
          )}

          {/* Gesnoozed — komt terug op de ingestelde tijd */}
          {snoozedVisible.length > 0 && (
            <section>
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-gray-300" />
                <h2 className="text-sm font-bold text-brand-gray">Gesnoozed</h2>
                <span className="text-meta font-bold rounded-full px-2 py-0.5 tabular-nums bg-gray-200 text-brand-gray">{snoozedVisible.length}</span>
                <span className="text-meta text-muted-foreground ml-auto">komt terug op de ingestelde tijd</span>
              </div>
              <div className="space-y-2">
                {snoozedVisible.map((item) => (
                  <div key={item.id} className="bg-card rounded-xl border border-border border-l-[3px] border-l-gray-300 shadow-sm p-3 flex items-center gap-3 opacity-80">
                    <span className="text-lead font-semibold text-brand-gray truncate max-w-[32%]">{item.clientName}</span>
                    <span className="text-body text-muted-foreground truncate flex-1 min-w-0">{item.title}</span>
                    {item.snoozeReason && <span className="text-meta text-muted-foreground italic truncate hidden sm:inline">&ldquo;{item.snoozeReason}&rdquo;</span>}
                    {item.snoozedUntil && <span className="text-meta text-muted-foreground shrink-0">tot {toonDatum(item.snoozedUntil)}</span>}
                    {item.isMock && <span className="text-micro font-bold uppercase px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 shrink-0">Demo</span>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Feedback: "tease god mode" voor bureaus zonder platformtoegang. Sinds 7 december 2026
              ziet iedereen deze cockpit (God View staat op /god-view); de teaser is de upsell en
              komt dus alleen bij wie geen toegang heeft (toonGodViewTeaser, door de server gezet).
              Onderaan, na de echte content, niet ervoor. */}
          {toonGodViewTeaser && !feed.demoMode && <GodViewTeaser />}
        </div>

        {/* Rechterkolom */}
        <aside className="space-y-4 lg:sticky lg:top-4">
          <div className="bg-card rounded-xl border border-border shadow-sm px-4 py-3">
            <div className="flex items-baseline justify-between mb-2.5">
              <h3 className="flex items-center gap-1.5 text-meta uppercase tracking-wider text-muted-foreground">
                Mijn acties vandaag
                <Uitleg label="Uitleg bij Mijn acties vandaag">Dezelfde feed, gefilterd op deadline vandaag of verlopen{feed.currentUser ? " of jouw naam" : ""}.</Uitleg>
              </h3>
              <span className="text-body font-bold text-brand-blue-ink tabular-nums">{myActions.length}</span>
            </div>
            {myActions.length === 0 ? (
              <p className="text-body text-muted-foreground">Geen acties met deadline vandaag.</p>
            ) : (
              <ul className="space-y-2">
                {myActions.slice(0, 8).map((i) => (
                  <li key={i.id} className="text-[12.5px] border-t border-border pt-2 first:border-0 first:pt-0">
                    <span className="text-brand-gray">{i.title}</span>
                    <span className="block text-meta text-muted-foreground mt-0.5">{i.clientName}{i.dueAt ? ` · ${new Date(i.dueAt) <= now ? "verlopen" : toonDatum(i.dueAt)}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bg-card rounded-xl border border-border shadow-sm px-4 py-3">
            <h3 className="text-meta uppercase tracking-wider text-muted-foreground mb-3">Nieuw sinds gisteren</h3>
            {(["critical", "decision", "watch"] as FeedSeverity[]).map((k, idx) => (
              <div key={k} className={`flex justify-between text-[12.5px] py-1.5 ${idx > 0 ? "border-t border-border" : ""}`}>
                <span className="text-muted-foreground">{k === "critical" ? "Kapot / tijdkritisch" : k === "decision" ? "Beslissing gevraagd" : "Volgt deze week"}</span>
                <span className="font-bold tabular-nums text-brand-gray">+{feed.newByBand[k]}</span>
              </div>
            ))}
            <div className="flex justify-between text-[12.5px] py-1.5 border-t border-border">
              <span className="text-muted-foreground">Automatisch opgelost</span>
              <span className="font-bold tabular-nums text-emerald-600">{feed.pulse.autoResolved}</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
