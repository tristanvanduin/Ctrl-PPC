"use client";

// De opmaak van het aanpaspaneel, gedeeld door de editor van het Overzicht (indeling-editor.tsx) en die
// van een kanaaltabblad (kanaal-indeling-editor.tsx). Besluit eigenaar 7-8 december 2026: één knop
// "Pagina aanpassen" in de paginakop, en een paneel in drie stappen met een vaste voet. De uitleg van
// het geheel staat in docs/editor-pagina-aanpassen.md.
//
// ALLEEN OPMAAK. Geen staat over de indeling, geen fetch, geen opslaan: de editors geven alles mee en
// houden hun eigen handlers (die zijn in lib/indeling/__pagina_aanpassen_test.ts gehasht tegen de stand
// van vóór dit herontwerp). Hier ook geen live region: de editor telt de zijne (T-S8).

import { useCallback, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { MoreHorizontal, X } from "lucide-react";
import { Uitleg } from "@/components/ui/uitleg";

/** Een i in het paneel: 44 px raakvlak (telefoon), verder de gewone Uitleg. */
export function PaneelUitleg({ label, children, side = "top" }: { label: string; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return <Uitleg label={label} side={side} raakvlak="groot">{children}</Uitleg>;
}

/**
 * Hoort deze Escape bij iets anders dan het paneel? Dan sluit het paneel niet. Twee gevallen: de toets
 * komt uit een andere dialoog (de bubbel van een i is een geportalde role="dialog"), of in het paneel
 * staat een bubbel open die met de muis (hover) opende, zodat de focus nog in het paneel staat. Die
 * bubbel sluit zelf op Escape; het concept blijft.
 */
export function escapeVoorIetsAnders(doelwit: EventTarget | null, paneel: HTMLElement | null): boolean {
  const el = doelwit instanceof Element ? doelwit : null;
  if (el && !paneel?.contains(el) && el.closest('[role="dialog"]')) return true;
  return !!paneel?.querySelector("[data-popup-open]");
}

/** De focusval: alleen wat zichtbaar is (er staan bewust verborgen varianten in het paneel, per schermbreedte). */
export function zichtbaarFocusbaar(paneel: HTMLElement, selector: string): HTMLElement[] {
  return [...paneel.querySelectorAll<HTMLElement>(selector)].filter((el) => el.getClientRects().length > 0);
}

export function PaneelKop({ kopId, onder, sluitRef, onSluit }: {
  kopId: string;
  onder: string;
  sluitRef: RefObject<HTMLButtonElement | null>;
  onSluit: () => void;
}) {
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-3">
      <div className="min-w-0 grow">
        <h2 id={kopId} className="truncate text-title font-semibold text-brand-gray">Pagina aanpassen</h2>
        <p className="truncate text-meta text-muted-foreground">{onder}</p>
      </div>
      <button ref={sluitRef} type="button" onClick={onSluit} aria-label="Sluiten"
        className="-mr-2 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-gray-100 hover:text-brand-gray">
        <X className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

/** Een stap: een eigen sectie met een kop (de kop is het label van de sectie). */
export function Stap({ kopId, titel, rechts, uitleg, kopRef, children }: {
  kopId: string;
  titel: string;
  rechts?: ReactNode;
  uitleg?: { label: string; tekst: ReactNode };
  kopRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={kopId} className="min-w-0 space-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <h3 id={kopId} ref={kopRef} tabIndex={kopRef ? -1 : undefined}
          className="min-w-0 truncate text-meta font-bold text-brand-blue-ink outline-none focus-visible:underline">{titel}</h3>
        {uitleg && <PaneelUitleg label={uitleg.label}>{uitleg.tekst}</PaneelUitleg>}
        {rechts && <div className="ml-auto shrink-0">{rechts}</div>}
      </div>
      {children}
    </section>
  );
}

/** Tussenkop binnen stap 2 ("Altijd bovenaan", "Op de pagina"). */
export function Groepkop({ titel, uitleg }: { titel: string; uitleg?: { label: string; tekst: ReactNode } }) {
  return (
    <div className="flex items-center gap-1.5">
      <p className="text-micro font-semibold uppercase tracking-wide text-muted-foreground">{titel}</p>
      {uitleg && <PaneelUitleg label={uitleg.label}>{uitleg.tekst}</PaneelUitleg>}
    </div>
  );
}

/**
 * "Klant ziet dit": dezelfde betekenis als het oude oog (voorKlant). Uit = de meekijker van de klant
 * (rol viewer) ziet het blok niet; jij en je collega's wel.
 */
export function KlantZietSchakelaar({ naam, aan, disabled, onWissel, blokId }: {
  naam: string;
  aan: boolean;
  disabled: boolean;
  onWissel: () => void;
  blokId: string;
}) {
  return (
    <button type="button" role="switch" aria-checked={aan} disabled={disabled} aria-label={`${naam}: klant ziet dit`}
      data-klant-ziet={blokId} onClick={onWissel}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-1 text-micro text-brand-gray disabled:opacity-50 sm:min-h-0 sm:py-0.5">
      <span aria-hidden className={`relative inline-block h-4 w-7 shrink-0 rounded-full transition-colors ${aan ? "bg-brand-blue-ink" : "bg-gray-300"}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${aan ? "left-3.5" : "left-0.5"}`} />
      </span>
      Klant ziet dit
    </button>
  );
}

export interface BlokMenuActies { omhoog: boolean; omlaag: boolean; verwijderen: boolean }

/**
 * Het ⋯-menu van een rij: Omhoog en Omlaag (alleen in de groep "Op de pagina") en Verwijderen (niet bij
 * een vergrendeld blok; de reden staat in de i van de rij). Toetsenbord: openen zet de focus op het
 * eerste werkende item, pijl omlaag en omhoog lopen rond, Escape sluit alleen het menu (niet het paneel)
 * en zet de focus terug op de knop, Tab sluit het menu.
 */
export function BlokMenu({ naam, blokId, open, onOpen, onSluit, acties, verplaatsbaar, onOmhoog, onOmlaag, onVerwijder }: {
  naam: string;
  blokId: string;
  open: boolean;
  onOpen: () => void;
  onSluit: () => void;
  acties: BlokMenuActies;
  /** Staan Omhoog en Omlaag er (de groep "Op de pagina")? Aan de rand zijn ze uitgeschakeld. */
  verplaatsbaar: boolean;
  onOmhoog: () => void;
  onOmlaag: () => void;
  onVerwijder: () => void;
}) {
  const knop = useRef<HTMLButtonElement>(null);
  const menuId = `blok-menu-${blokId}`;
  // Een vaste ref-callback (geen effect): bij het verschijnen van het menu de focus op het eerste item.
  const bijOpenen = useCallback((menu: HTMLDivElement | null) => {
    menu?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, []);
  const sluitEnTerug = () => { onSluit(); knop.current?.focus(); };
  const kies = (actie: () => void) => () => { onSluit(); actie(); };
  const opToets = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      // Alleen het menu: de luisteraar op document (die het paneel sluit) krijgt deze toets niet.
      e.stopPropagation();
      sluitEnTerug();
      return;
    }
    if (e.key === "Tab") { onSluit(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])')];
    if (items.length === 0) return;
    const nu = items.indexOf(document.activeElement as HTMLButtonElement);
    const volgende = e.key === "ArrowDown" ? (nu + 1) % items.length : (nu - 1 + items.length) % items.length;
    items[volgende].focus();
  };
  if (!verplaatsbaar && !acties.verwijderen) return null;
  const item = "flex min-h-11 w-full items-center px-3 text-left text-[13px] hover:bg-gray-50 focus:bg-gray-50 focus:outline-none disabled:opacity-40 sm:min-h-9";
  return (
    <div className="relative shrink-0"
      onBlur={(e) => { if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) onSluit(); }}>
      <button ref={knop} type="button" aria-label={`Meer acties voor ${naam}`} aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? menuId : undefined} data-blok-menu={blokId}
        onClick={() => (open ? onSluit() : onOpen())}
        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-gray-100 hover:text-brand-gray sm:h-8 sm:w-8">
        <MoreHorizontal className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        // mousedown houdt de focus in het menu (Safari focust een knop niet bij een klik; dan sloot de
        // blur het menu voordat de klik aankwam).
        <div ref={bijOpenen} role="menu" id={menuId} aria-label={`Acties voor ${naam}`} onKeyDown={opToets}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute right-0 top-full z-10 mt-1 w-44 overflow-hidden rounded-lg border border-border bg-card py-1 shadow-lg">
          {verplaatsbaar && (
            <>
              <button type="button" role="menuitem" disabled={!acties.omhoog} onClick={kies(onOmhoog)} className={`${item} text-brand-gray`}>Omhoog</button>
              <button type="button" role="menuitem" disabled={!acties.omlaag} onClick={kies(onOmlaag)} className={`${item} text-brand-gray`}>Omlaag</button>
            </>
          )}
          {acties.verwijderen && (
            <button type="button" role="menuitem" onClick={kies(onVerwijder)} className={`${item} text-red-600`}>Verwijderen</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Een rij in "Blok toevoegen": naam, één zin wat het blok laat zien, en "+ Toevoegen". */
export function ToevoegRij({ id, naam, omschrijving, nietVoorKlant, vol, onVoegToe }: {
  id: string;
  naam: string;
  omschrijving: string;
  nietVoorKlant: boolean;
  vol: boolean;
  onVoegToe: () => void;
}) {
  return (
    <li data-toevoegen={id} className="flex min-w-0 items-center gap-3 rounded-[10px] border border-border px-3 py-2">
      <div className="min-w-0 grow">
        <p className="truncate text-[14px] font-medium text-brand-gray">{naam}</p>
        <p className="text-micro text-muted-foreground">{omschrijving}</p>
        {nietVoorKlant && <p className="text-micro text-amber-700">Standaard niet zichtbaar voor de klant.</p>}
      </div>
      <button type="button" disabled={vol} aria-label={`${naam} toevoegen`} onClick={onVoegToe}
        className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-[#c7d2fe] bg-brand-blue/10 px-3 text-meta font-medium text-brand-blue-ink hover:bg-brand-blue/20 disabled:opacity-40 sm:min-h-8">
        + Toevoegen
      </button>
    </li>
  );
}

/**
 * "Opslaan voor: Deze klant / Alle klanten van het bureau": twee echte radio's, opgemaakt als pillen.
 * De onChange is die van de editor, ongewijzigd. De editor zet hem in een <fieldset> met een <legend>.
 */
export function DoelKeuze({ name, doel, onKies, uitleg }: {
  name: string;
  doel: "klant" | "bureau";
  onKies: (d: "klant" | "bureau") => void;
  uitleg: ReactNode;
}) {
  const pil = "inline-flex h-9 items-center rounded-full border px-3 text-meta peer-checked:border-brand-blue-ink peer-checked:bg-brand-blue-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-blue-ink border-border bg-card text-brand-gray";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span aria-hidden className="text-meta font-medium text-brand-gray">Opslaan voor:</span>
      <label className="cursor-pointer">
        <input type="radio" name={name} className="peer sr-only" checked={doel === "klant"} onChange={() => onKies("klant")} />
        <span className={pil}>Deze klant</span>
      </label>
      <label className="cursor-pointer">
        <input type="radio" name={name} className="peer sr-only" checked={doel === "bureau"} onChange={() => onKies("bureau")} />
        <span className={pil}>Alle klanten van het bureau</span>
      </label>
      <PaneelUitleg label="Uitleg bij opslaan voor het bureau">{uitleg}</PaneelUitleg>
    </div>
  );
}

/** De knoppenrij van de vaste voet: "Terug naar standaard" als tekstlink, dan Annuleren en de primaire knop. */
export function VoetKnoppen({ terug, annuleren, primair }: { terug: ReactNode; annuleren: ReactNode; primair: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="max-sm:basis-full">{terug}</div>
      <div className="ml-auto flex items-center gap-2 max-sm:w-full">
        {annuleren}
        {primair}
      </div>
    </div>
  );
}

export const TERUG_KLASSE = "inline-flex min-h-11 items-center text-meta font-medium text-brand-blue-ink underline underline-offset-2 disabled:opacity-40 sm:min-h-0";
export const ANNULEER_KLASSE = "inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-3 text-meta font-medium text-brand-gray max-sm:flex-1 sm:min-h-9";
export const PRIMAIR_KLASSE = "inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-blue-ink px-4 text-meta font-medium text-white disabled:opacity-40 max-sm:flex-[2] sm:min-h-9";
