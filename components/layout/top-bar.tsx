"use client";

import { usePathname } from "next/navigation";
import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import { Bell, AlertTriangle, Info, X, Search, Menu } from "lucide-react";
import { useKlanten } from "@/lib/clients";
import { ThemaSchakelaar } from "@/components/ui/thema-schakelaar";
import { CommandPalette } from "./command-palette";
import { UserMenu } from "./user-menu";
import { useSidebarMobile } from "./sidebar-mobile-context";
import { useNieuweChrome } from "@/lib/use-weergave";
import { useAccess } from "@/lib/auth/use-access";
import { syncMeldingen, type KlantSyncRegel } from "@/lib/sync/platform-datastand";
import { aiBudgetMelding } from "@/lib/google-db/ai-budget-melding";
import type { WachtrijMelding } from "@/lib/scheduler/wachtrij-meldingen";
import { paginaTitel } from "@/lib/weergave/paginatitel";

interface Notification {
  clientName: string;
  clientId: string;
  severity: "critical" | "warning" | "info";
  message: string;
  /** Waar de melding heen wijst als het geen klant is (een aansluitverzoek: Beheer). */
  href?: string;
}

const geenAbonnement = () => () => {};

export function TopBar() {
  const pathname = usePathname();
  // Gemount of niet, zonder setState in een effect: op de server en in de hydratatierender false.
  const mounted = useSyncExternalStore(geenAbonnement, () => true, () => false);
  // De klantenlijst uit GET /api/klanten (lib/clients.ts). De meldingen hangen aan de sleutel van de
  // Google-klanten: zodra de lijst geladen is (of verandert) worden ze opnieuw opgehaald.
  const { klanten } = useKlanten();
  // De Google-klanten: wie een Google-account heeft (accounts.external_id), niet wie gads- heet (docs/gedeelde-accounts.md).
  const gadsKlanten = klanten.filter((c) => !!c.googleAdsCustomerId);
  // JSON: een klantnaam kan een komma of dubbele punt bevatten.
  const gadsSleutel = gadsKlanten.length ? JSON.stringify(gadsKlanten.map((c) => [c.id, c.name])) : "";
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  const { toggle: toggleSidebar } = useSidebarMobile();
  // De nieuwe weergave van het Overzicht (bouwplan fase 5, elementen 8 en 11 van de elementtabel):
  // op een klantpagina zonder de knop "Zoeken" en zonder de datum van vandaag. Zoeken blijft
  // bereikbaar via het zoekveld in de zijbalk en via de sneltoets (het palet blijft gemount); de
  // datum zei niets over de data en werd met de datastand verward. Met de schakelaar uit, en op
  // elke andere pagina, is de balk wat hij was.
  const nieuweChrome = useNieuweChrome(pathname);

  useEffect(() => {
    if (!gadsSleutel) return;
    let afgebroken = false;
    const clients = (JSON.parse(gadsSleutel) as [string, string][]).map(([id, name]) => ({ id, name }));

    // Meldingen uit de overview. Die leest sinds 10 december 2026 uit de database (ads_account_monthly), niet
    // live bij Google: deze bel draait bij elke paginalaad, en kostte zo 2 Google-operaties per account.
    // Een leesfout is geen melding voor de gebruiker (die gaat naar de log van de server).
    async function loadNotifications() {
      try {

        const clientIds = clients.map((c) => c.id).join(",");
        const res = await fetch(`/api/google-ads/overview?clientIds=${encodeURIComponent(clientIds)}`);
        const data = await res.json();

        const notifs: Notification[] = [];
        for (const account of data.accounts || []) {
          const client = clients.find((c) => c.id === account.clientId);
          if (!client) continue;
          const name = client.name;
          const clientId = client?.id ?? "";

          if (account.ytd) {
            // YoY decline > 20%
            if (account.yoy?.convChange !== null && account.yoy.convChange < -20) {
              notifs.push({
                clientName: name, clientId,
                severity: "critical",
                message: `Conversies ${Math.round(account.yoy.convChange)}% YoY`,
              });
            }
            // Very low ROAS
            if (account.ytd.roas > 0 && account.ytd.roas < 1) {
              notifs.push({
                clientName: name, clientId,
                severity: "warning",
                message: `ROAS ${account.ytd.roas.toFixed(1)}x — onder break-even`,
              });
            }
            // High CPA (> €200)
            if (account.ytd.cpa > 200) {
              notifs.push({
                clientName: name, clientId,
                severity: "warning",
                message: `CPA ${new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(account.ytd.cpa)}`,
              });
            }
          }
        }

        notifs.sort((a, b) => {
          const order = { critical: 0, warning: 1, info: 2 };
          return order[a.severity] - order[b.severity];
        });
        if (!afgebroken) setNotifications(notifs);
      } catch { /* ignore */ }
    }

    loadNotifications();
    return () => { afgebroken = true; };
  }, [gadsSleutel]);

  // De syncmeldingen, ALLEEN voor een platformbeheerder (besluit eigenaar 10 december 2026): gebruikers zien
  // geen syncstatus meer, dus moet de beheerder het in de bel zien als een Google-sync mislukt of onvolledig
  // is, of een kanaal meer dan 36 uur geen verse data heeft (lib/sync/platform-datastand.ts). Apart van de
  // prestatiemeldingen hierboven, zodat de twee lezingen elkaar niet overschrijven.
  const { isPlatform } = useAccess();
  const [syncNotifications, setSyncNotifications] = useState<Notification[]>([]);
  useEffect(() => {
    if (!isPlatform) return;
    let afgebroken = false;
    fetch("/api/admin/datastand")
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (afgebroken || !body?.regels) return;
        // Het AI-budget van het platform (lib/google-db/ai-budget-melding.ts): bovenaan, rood.
        const budget = aiBudgetMelding(typeof body.aiBudget === "string" ? body.aiBudget : null);
        setSyncNotifications([...(budget ? [budget] : []), ...syncMeldingen(body.regels as KlantSyncRegel[])]);
      })
      .catch(() => { /* een leesfout is geen melding; Beheer toont hem */ });
    return () => { afgebroken = true; };
  }, [isPlatform]);

  // De analysewachtrij (migratie 145): budgetstop, rem, wat het venster niet haalt, opgegeven. Alleen de platformbeheerder;
  // zonder wachtrij geeft de route geen meldingen (lib/scheduler/wachtrij-meldingen.ts).
  const [wachtrijNotifications, setWachtrijNotifications] = useState<Notification[]>([]);
  useEffect(() => {
    if (!isPlatform) return;
    let afgebroken = false;
    fetch("/api/admin/analyse-wachtrij")
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { meldingen?: WachtrijMelding[] } | null) => {
        if (afgebroken || !body?.meldingen) return;
        setWachtrijNotifications(body.meldingen);
      })
      .catch(() => { /* geen melding; Beheer toont het */ });
    return () => { afgebroken = true; };
  }, [isPlatform]);

  // Aansluitverzoeken op e-maildomein (besluit eigenaar 10 december 2026): de beheerder van het bureau ziet ze in
  // de bel en in Beheer. Alleen met user:manage; de route geeft zonder migratie 139 een lege lijst.
  const { can: magRecht, ingelogd } = useAccess();
  const magGebruikers = ingelogd && magRecht("user:manage");
  const [verzoekNotifications, setVerzoekNotifications] = useState<Notification[]>([]);
  useEffect(() => {
    if (!magGebruikers) return;
    let afgebroken = false;
    fetch("/api/admin/aansluitverzoeken")
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { verzoeken?: { email: string }[] } | null) => {
        if (afgebroken || !body?.verzoeken) return;
        setVerzoekNotifications(body.verzoeken.map((v) => ({
          clientName: "Vraagt toegang tot je bureau", clientId: "", severity: "info" as const,
          message: `${v.email}: toelaten of afwijzen in Beheer`, href: "/admin",
        })));
      })
      .catch(() => { /* geen melding; Beheer toont het */ });
    return () => { afgebroken = true; };
  }, [magGebruikers]);

  // Close panel on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // Eén naam per pagina, gelijk aan het menu (lib/weergave/paginatitel.ts, C32). Vóór de mount
  // is de klantenlijst er nog niet: dan "Klant" in plaats van een naam die nog wisselt.
  const getTitle = () => paginaTitel(pathname, mounted ? klanten : null);

  // Zonder platformrol telt de synclijst niet mee, ook niet als hij nog uit een eerdere sessie in de staat stond.
  const alleMeldingen = [...(magGebruikers ? verzoekNotifications : []), ...(isPlatform ? wachtrijNotifications : []), ...(isPlatform ? syncNotifications : []), ...notifications];
  const criticalCount = alleMeldingen.filter((n) => n.severity === "critical").length;
  const totalCount = alleMeldingen.length;

  return (
    // Glas met reden: deze balk staat op `sticky top-0`, dus de hele pagina schuift er letterlijk
    // onderdoor. Er is dus een achtergrond om te vervagen en je ziet de inhoud bewegen. Op een
    // kaart zou hetzelfde effect niets doen — daar ligt alleen een egaal paginavlak onder.
    //
    // Dezelfde toets geldt voor de andere plekken waar het staat: de grafiektooltip, het
    // meldingenpaneel hieronder, de periodekiezer en de chip op de merkbalk. Vier plekken, alle
    // vier met inhoud eronder. Waar die inhoud er niet is, staat het er niet.
    //
    // `supports-[backdrop-filter]` houdt de balk dicht op browsers die het niet kunnen; zonder
    // die terugval wordt hij daar half doorzichtig zónder vervaging, en loopt de tekst van de
    // pagina dwars door de titel heen.
    <header className="h-16 lg:max-2xl:h-14 border-b border-border bg-card supports-[backdrop-filter]:bg-[var(--balk-vlak)] supports-[backdrop-filter]:backdrop-blur-md flex items-center justify-between gap-3 px-4 sm:px-6 sticky top-0 z-40">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {/* Alleen zichtbaar onder `lg`: op een breed scherm staat de zijbalk altijd open en is
            er niets om open te klappen. Zie components/layout/sidebar-mobile-context.tsx. */}
        <button
          onClick={toggleSidebar}
          aria-label="Menu openen"
          className="-ml-1 shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-gray-100 lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        <h2 className="truncate text-lg font-bold text-brand-blue-ink">{getTitle()}</h2>
      </div>

      <div className="flex items-center gap-2 sm:gap-4">
        {/* ── PLEK VOOR ACTIES VAN DE PAGINA ────────────────────────────────────
            Leeg gelaten voor knoppen die bij het huidige scherm horen maar in de chrome thuis
            zijn. Op dit moment vult alleen de sparrenknop hem, via een portal vanuit ChatDrawer.

            Waarom niet gewoon hier een knop: de bovenbalk staat in de root-layout en weet niets
            van welke klant er open is, terwijl de chatlade dat wel weet -- die hangt onder
            client-dashboard. Een portal laat de eigenaar van de toestand ook de eigenaar van de
            knop blijven, in plaats van de klantcontext door de layout te trekken.

            De id staat óók in chat-drawer.tsx. Verandert hij, dan valt de knop daar terug op zijn
            oude zwevende plek in plaats van te verdwijnen. */}
        <div id="topbalk-acties" className="flex items-center gap-2" />

        {/* Cmd+K/Ctrl+K quick-search (Fase 5). De knop is de ontdekbare ingang; de sneltoets werkt
            overal, ook zonder deze knop ooit aangeklikt te hebben (zie command-palette.tsx). */}
        {!nieuweChrome && (
        <button
          onClick={() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }))}
          // data-chrome-oud: vóór React al verborgen voor wie de nieuwe weergave koos (lib/weergave-init.ts).
          data-chrome-oud
          className="hidden items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-meta text-muted-foreground transition-colors hover:bg-gray-100 sm:flex"
        >
          <Search className="h-3.5 w-3.5" />
          Zoeken
          <kbd className="ml-1 rounded border border-border bg-gray-50 px-1 text-micro">⌘K</kbd>
        </button>
        )}
        <CommandPalette />

        {/* De thema-keuze staat in de bovenbalk en niet weggestopt in de instellingen: het is een
            weergavevoorkeur van dit scherm, geen accountinstelling. */}
        <ThemaSchakelaar />

        {/* Notification bell */}
        {mounted && (
          <div className="relative" ref={panelRef}>
            <button
              onClick={() => setShowNotifications(!showNotifications)}
              className="relative p-2 rounded-lg hover:bg-gray-100 transition-colors"
            >
              <Bell className="w-5 h-5 text-muted-foreground" />
              {totalCount > 0 && (
                <span className={`absolute -top-0.5 -right-0.5 w-5 h-5 text-micro font-bold rounded-full flex items-center justify-center text-white ${
                  criticalCount > 0 ? "bg-red-500" : "bg-amber-500"
                }`}>
                  {totalCount > 9 ? "9+" : totalCount}
                </span>
              )}
            </button>

            {/* Dropdown */}
            {showNotifications && (
              <div className="absolute right-0 top-12 w-80 bg-card supports-[backdrop-filter]:bg-[var(--zweef-vlak)] supports-[backdrop-filter]:backdrop-blur-md rounded-xl border border-border shadow-lg overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <span className="text-sm font-semibold text-brand-blue-ink">Meldingen</span>
                  <button onClick={() => setShowNotifications(false)}>
                    <X className="w-4 h-4 text-muted-foreground" />
                  </button>
                </div>
                {alleMeldingen.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                    Geen meldingen — alles ziet er goed uit.
                  </div>
                ) : (
                  <div className="max-h-80 overflow-y-auto divide-y divide-border">
                    {alleMeldingen.map((n, i) => (
                      <a
                        key={i}
                        href={n.href ?? (n.clientId ? `/client/${n.clientId}` : "#")}
                        className="flex items-start gap-3 px-4 py-3 hover:bg-gray-50 transition-colors"
                        onClick={() => setShowNotifications(false)}
                      >
                        {n.severity === "critical" ? (
                          <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                        ) : n.severity === "warning" ? (
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                        ) : (
                          <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-brand-gray">{n.clientName}</p>
                          <p className="text-xs text-muted-foreground">{n.message}</p>
                        </div>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Verborgen onder `md`: samen met de titel, het meldingenbelletje, de thema-schakelaar
            en het gebruikersmenu paste de volle datum nergens meer onder ~480px -- de balk liep
            zelf al over zijn eigen breedte heen (zie sectie 13.2, docs/MASTERPLAN.md). De datum
            is de minst functionele van de balk (staat nergens anders, maar kost ook niemand een
            handeling als hij er even niet is), dus die gaat als eerste. */}
        {/* Nooit over twee regels (whitespace-nowrap): op een laptop van 1280 px met Windows-schaling
            brak "donderdag 10 december 2026" in tweeën en duwde de balk hoger. Tot 1536 px de korte
            vorm ("do 10 dec 2026"), daarboven de volle. Tussen 1024 en 1280 px geen datum: daar staat
            de zijbalk al open en liep het rechterblok anders tot x=1097 op een scherm van 1024. */}
        {!nieuweChrome && (
        <span data-chrome-oud className="hidden shrink-0 whitespace-nowrap text-sm text-muted-foreground md:inline lg:max-xl:hidden">
          {mounted ? (
            <>
              <span className="2xl:hidden">
                {new Date().toLocaleDateString("nl-NL", { weekday: "short", year: "numeric", month: "short", day: "numeric" })}
              </span>
              <span className="hidden 2xl:inline">
                {new Date().toLocaleDateString("nl-NL", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
              </span>
            </>
          ) : ""}
        </span>
        )}

        <UserMenu />
      </div>
    </header>
  );
}
