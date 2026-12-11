"use client";

// Een vak dat zijwaarts scrolt, zegt dat het zijwaarts scrolt.
//
// Waarom (visuele ronde 11 december 2026, B0a): op Campagnes (1280 px) viel de kolom "t.o.v." half
// buiten de kaart, op God View de kolom Mediane ROAS, op Prognose op een telefoon de kolom RATIO. De
// tabellen scrolden wél, maar niets wees daarop: een afgesneden kolom leest als een kapotte kolom,
// en wie niet toevallig zijwaarts veegt, ziet hem nooit.
//
// De hint is een vervaging aan de kant waar nog iets staat, zolang er iets staat: rechts zolang je
// niet aan het eind bent, links zodra je bent opgeschoven. Geen browseropslag, geen tekst.
//
// De beslissing (welke kant) is een pure functie (`scrollHintStand`) met een test; de hook meet
// alleen. Een ResizeObserver houdt hem bij als de kaart of de tabel van breedte verandert (een
// zijbalk die inklapt, een rij die uitklapt).

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/** Tolerantie in px: subpixelafronding laat een tabel die precies past soms 0,5 px "uitsteken". */
const MARGE = 2;

export interface ScrollHintStand {
  /** Er staat links nog iets (je bent opgeschoven). */
  links: boolean;
  /** Er staat rechts nog iets. */
  rechts: boolean;
}

export const GEEN_HINT: ScrollHintStand = { links: false, rechts: false };

/** Welke kant een hint krijgt, uit de drie maten van het scrollvak. */
export function scrollHintStand(m: { scrollLeft: number; scrollWidth: number; clientWidth: number }): ScrollHintStand {
  const over = m.scrollWidth - m.clientWidth;
  if (!(over > MARGE)) return GEEN_HINT;
  return { links: m.scrollLeft > MARGE, rechts: m.scrollLeft < over - MARGE };
}

/** Dezelfde beslissing voor een vak dat verticaal scrolt: `links` is dan boven, `rechts` onder. */
export function scrollHintStandVerticaal(m: { scrollTop: number; scrollHeight: number; clientHeight: number }): ScrollHintStand {
  return scrollHintStand({ scrollLeft: m.scrollTop, scrollWidth: m.scrollHeight, clientWidth: m.clientHeight });
}

/** Meet een scrollvak en geeft de stand. Server en eerste render: geen hint (de markup blijft gelijk). */
export function useScrollHint<T extends HTMLElement>(richting: "x" | "y" = "x") {
  const ref = useRef<T | null>(null);
  const [stand, setStand] = useState<ScrollHintStand>(GEEN_HINT);
  const meet = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const nieuw = richting === "x" ? scrollHintStand(el) : scrollHintStandVerticaal(el);
    setStand((oud) => (oud.links === nieuw.links && oud.rechts === nieuw.rechts ? oud : nieuw));
  }, [richting]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener("scroll", meet, { passive: true });
    let ro: ResizeObserver | null = null;
    let frame: number | null = null;
    // De eerste meting: een ResizeObserver meldt zich direct na `observe` met de huidige maat, dus
    // die meet vanzelf; zonder observer één frame later (niet synchroon in het effect).
    if (typeof ResizeObserver === "undefined") {
      frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(meet) : null;
    } else {
      ro = new ResizeObserver(meet);
      ro.observe(el);
      // De inhoud (de tabel) kan breder worden zonder dat het vak zelf verandert.
      if (el.firstElementChild) ro.observe(el.firstElementChild);
    }
    return () => {
      el.removeEventListener("scroll", meet);
      ro?.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [meet]);
  return { ref, stand };
}

/**
 * De twee vervagingen. Zet ze in een `relative` ouder die NIET zelf scrolt (anders schuiven ze mee
 * met de inhoud). `kleur` is de achtergrond waarop het vak staat (standaard de kaart).
 */
export function ScrollHintRanden({ stand, kleur = "from-card" }: { stand: ScrollHintStand; kleur?: string }) {
  return (
    <>
      {stand.links && (
        <div
          aria-hidden
          data-scrollhint="links"
          className={`pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r ${kleur} to-transparent`}
        />
      )}
      {stand.rechts && (
        <div
          aria-hidden
          data-scrollhint="rechts"
          className={`pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l ${kleur} to-transparent`}
        />
      )}
    </>
  );
}

/**
 * Een zijwaarts scrollend vak met hint, voor wat geen `Tabel` is (een maandstrip, een tabbalk, een
 * sprintbord). `className` gaat op het scrollvak zelf (padding, gap, flex); `buitenClassName` op de
 * ouder (marges, breedte).
 */
export function ScrollVak({
  children,
  className = "",
  buitenClassName = "",
  kleur,
}: {
  children: ReactNode;
  className?: string;
  buitenClassName?: string;
  kleur?: string;
}) {
  const { ref, stand } = useScrollHint<HTMLDivElement>();
  return (
    <div className={`relative min-w-0 ${buitenClassName}`}>
      <div ref={ref} className={`overflow-x-auto ${className}`}>
        {children}
      </div>
      <ScrollHintRanden stand={stand} kleur={kleur} />
    </div>
  );
}

/**
 * Een lijst met een vaste hoogte die verticaal scrolt, met een vervaging onderaan zolang er nog
 * regels onder de rand staan (B21, visuele ronde: de lijst conversieacties eindigde op een halve
 * rij, en niets zei dat er meer kwam). `className` gaat op het scrollvak (max-h, space-y).
 */
export function ScrollLijst({ children, className = "", kleur = "from-card" }: { children: ReactNode; className?: string; kleur?: string }) {
  const { ref, stand } = useScrollHint<HTMLDivElement>("y");
  return (
    <div className="relative">
      <div ref={ref} className={`overflow-y-auto ${className}`}>
        {children}
      </div>
      {stand.rechts && (
        <div aria-hidden data-scrollhint="onder" className={`pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t ${kleur} to-transparent`} />
      )}
    </div>
  );
}
