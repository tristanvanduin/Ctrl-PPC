"use client";

// De knop "Pagina aanpassen" in de paginakop, de regel "Weergave: <naam>" in de tabrij en de link
// "Mist er iets? Voeg een blok toe" onderaan het Overzicht (besluit eigenaar 7-8 december 2026, optie A
// van de schets). Ze vervangen de balk "Indeling: ... [Aanpassen]" midden op de pagina. Wie ze ziet,
// beslist client-dashboard.tsx (aanpasDoel, lib/indeling/pagina-aanpassen.ts): voor een viewer, voor
// Basis en zolang de rol onbekend is, staat hier niets. Uitleg van het geheel:
// docs/editor-pagina-aanpassen.md.

import { createPortal } from "react-dom";
import { useSyncExternalStore } from "react";
import { Pencil, X } from "lucide-react";
import { useAccess } from "@/lib/auth/use-access";
import { hintSleutel, leesHintGezien, markeerHintGezien, toonHint, TOEVOEG_KOP_ID, type AanpasDoel } from "@/lib/indeling/pagina-aanpassen";

/**
 * Het aanhechtingspunt in de bovenbalk. Deze id staat óók in components/layout/top-bar.tsx en in
 * components/chat/chat-drawer.tsx (de knop Sparren). Verandert hij daar, dan staat deze knop op zijn
 * terugvalplek in de kopregel van het dashboard: zichtbaar, niet weg en niet zwevend.
 */
const TOPBALK_SLOT = "topbalk-acties";

const geenAbonnement = () => () => {};
/**
 * Drie standen: undefined = nog onbekend (de server en de hydratie: dan staat de knop nog niet in de
 * bovenbalk), een element = de bovenbalk, null = er is geen bovenbalk (de terugval).
 */
function useAanhechting(): HTMLElement | null | undefined {
  return useSyncExternalStore(geenAbonnement, () => document.getElementById(TOPBALK_SLOT), () => undefined);
}

// ── De eenmalige hint ──────────────────────────────────────────────────────────────────────────
// Gelezen met useSyncExternalStore (geen setState in een effect: de lint-ratel). De server en de
// hydratie zeggen "gezien", zodat er geen hydratiefout is; de hint verschijnt pas daarna.
const geheugen = new Set<string>();
const luisteraars = new Set<() => void>();
function opslag(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
function abonneerHint(melding: () => void) {
  luisteraars.add(melding);
  window.addEventListener("storage", melding);
  return () => {
    luisteraars.delete(melding);
    window.removeEventListener("storage", melding);
  };
}
function markeer(email: string | null) {
  if (!email) return;
  markeerHintGezien(opslag(), hintSleutel(email), geheugen);
  for (const l of luisteraars) l();
}

/** De id van de hint, per plek (er staan op één pagina twee varianten van de knop, één verborgen). */
export const HINT_ID = "pagina-aanpassen-hint";

type Plek = "bovenbalk" | "kopregel";

/**
 * Waar de knop staat. Vanaf een tablet in de bovenbalk, links van Sparren (een portal: de bovenbalk staat
 * in de root-layout en weet niets van de klant, zoals bij chat-drawer.tsx). Op een telefoon in de
 * kopregel van het dashboard, naast de schakelaar: in de bovenbalk was er naast de titel, Sparren, het
 * thema en de bel geen ruimte meer voor een knop met tekst (hij duwde de balk breder dan 390 px), en "met
 * tekst én icoon, niet alleen een icoon" (schets Plaatsing) gaat voor de plek.
 *
 * De variant van de telefoon hangt niet aan de bovenbalk, dus die staat er al bij de server-render: geen
 * sprong na de hydratie. De variant van de bovenbalk wacht tot bekend is of die er is (undefined). Is er
 * geen bovenbalk (een andere layout), dan staat de knop op elk scherm in de kopregel: zichtbaar, niet weg
 * en niet zwevend.
 */
export function PaginaAanpassenKnop({ doel, open, onOpen }: {
  doel: AanpasDoel;
  /** Staat de editor van dit doel open? */
  open: boolean;
  onOpen: () => void;
}) {
  const aanhechting = useAanhechting();
  const toegang = useAccess();
  const email = toegang.email;
  const gezien = useSyncExternalStore(
    abonneerHint,
    () => (email ? leesHintGezien(opslag(), hintSleutel(email), geheugen) : true),
    () => true,
  );
  const hint = toonHint({ doel, loading: toegang.loading, ingelogd: toegang.ingelogd, email, gezien, paneelOpen: open });

  const knop = (plek: Plek, klasse: string) => {
    const hintId = `${HINT_ID}-${plek}`;
    return (
      <div className={`relative ${klasse}`} data-pagina-aanpassen-plek={plek}>
        <button type="button" data-pagina-aanpassen data-doel={doel} aria-label="Pagina aanpassen" aria-haspopup="dialog" aria-expanded={open}
          aria-describedby={hint ? hintId : undefined}
          onClick={() => { markeer(email); onOpen(); }}
          className="inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-brand-blue-ink bg-card px-3 text-body font-medium text-brand-blue-ink transition-colors hover:bg-brand-blue/10 sm:h-9">
          <Pencil className="h-4 w-4 shrink-0" aria-hidden />
          Pagina aanpassen
        </button>
        {hint && (
          // Op een telefoon over de volle breedte (min de marge), zodat hij nooit buiten het scherm valt.
          <div id={hintId} data-pagina-aanpassen-hint
            className="z-50 mt-2 flex items-start gap-2 rounded-lg bg-foreground px-3 py-2 text-meta text-background shadow-lg max-sm:fixed max-sm:inset-x-4 sm:absolute sm:right-0 sm:top-full sm:w-64">
            <span className="min-w-0 grow">Nieuw: pas deze pagina aan voor deze klant</span>
            <button type="button" aria-label="Melding sluiten" onClick={() => markeer(email)}
              className="-my-1 -mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-background/80 hover:text-background">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}
      </div>
    );
  };

  // Geen bovenbalk: overal in de kopregel.
  if (aanhechting === null) return knop("kopregel", "order-2 sm:order-4");
  return (
    <>
      {knop("kopregel", "order-2 sm:hidden")}
      {aanhechting && createPortal(knop("bovenbalk", "order-first hidden sm:block"), aanhechting)}
    </>
  );
}

/** "Weergave: Management (aangepast) · bureaustandaard": platte tekst rechts in de tabrij. */
export function WeergaveRegel({ naam, achter, kanaal }: { naam: string; achter: string; kanaal?: string }) {
  return (
    <p data-indeling-weergave data-kanaal={kanaal} className="ml-auto min-w-0 max-w-[60%] shrink truncate text-meta text-muted-foreground">
      Weergave: <strong className="font-semibold text-brand-gray">{naam}</strong>{achter}
    </p>
  );
}

/** De kop "Blok toevoegen" in beeld en in focus, als het paneel al open staat (anders doet de editor dat bij openen). */
export function toonToevoegStap(): void {
  const kop = document.getElementById(TOEVOEG_KOP_ID);
  if (!kop) return;
  kop.scrollIntoView({ block: "start" });
  kop.focus();
}

/** Onderaan het Overzicht: opent het paneel bij "Blok toevoegen". */
export function VoegBlokToeLink({ onOpen }: { onOpen: () => void }) {
  return (
    <p className="text-center text-meta text-muted-foreground">
      Mist er iets?{" "}
      <button type="button" data-voeg-blok-toe onClick={onOpen}
        className="inline-flex min-h-11 items-center px-2 font-medium text-brand-blue-ink underline underline-offset-2 hover:text-brand-blue">
        Voeg een blok toe
      </button>
    </p>
  );
}
