"use client";

// Een uitleg die pas verschijnt als je erom vraagt.
//
// ── WAAROM DIT ER KOMT ──────────────────────────────────────────────────────
//
// De kaarten waren tekstzwaar geworden: boven bijna elke tabel stond een alinea die uitlegde wat
// de kolommen betekenen. Dat leest de eerste keer prettig en daarna nooit meer -- en het duwt de
// cijfers, waar je voor komt, onder de vouw.
//
// Een blok proza dat er altijd staat en zelden gelezen wordt, is erger dan geen uitleg: het leert
// de lezer die plek over te slaan, en dan mist hij hem op de dag dat er wél iets bijzonders staat.
// Dezelfde regel als bij de samenvattingszin die null mag zijn.
//
// ── WAAROM EEN KNOP EN GEEN title-ATTRIBUUT ─────────────────────────────────
//
// `title=""` is gratis, maar: hij verschijnt pas na ongeveer een seconde, hij is met het
// toetsenbord niet te bereiken, op aanraakschermen bestaat hij niet, en hij is niet op te maken.
// Deze variant is een echte knop -- tabbaar, met aria-label, en hij opent op tik (zie hieronder).
//
// De inhoud van de hover is dus GEEN vervanging voor iets wat je moet weten om het scherm te
// kunnen lezen. Wat noodzakelijk is staat op het scherm; hier staat wat het preciezer maakt.
//
// ── WAAROM EEN POPOVER EN GEEN TOOLTIP ──────────────────────────────────────
//
// Tot 7 december 2026 was dit de Tooltip van base-ui, en die opende op een telefoon NIET. Zijn
// hover is `mouseOnly`, en bij focus opent hij alleen op :focus-visible; een tik geeft geen van
// beide. Gemeten in Chromium met een aanraakcontext: tikken gaf geen bubbel, hover en Tab wel. De
// kop beloofde "opent ook op tik", en dat klopte niet -- precies op het scherm waar het besluit
// over ging.
//
// Nu is het de Popover van base-ui:
//   - tik of klik wisselt open/dicht; een tik buiten de bubbel of Escape sluit hem;
//   - met de muis opent hij ook op hover (`openOnHover`, alleen muis), en een klik na de hover
//     houdt hem open;
//   - met het toetsenbord: Tab naar de i, Enter of spatie opent, Escape sluit. Hij opent NIET meer
//     vanzelf op focus: bij een knop die op Enter wisselt, zou Enter hem dan juist sluiten.
//   - voor een schermlezer is het een knop met aria-expanded en aria-controls; openen zet de focus
//     in de bubbel, een `role="dialog"` met de uitleg als aria-describedby. Zo komt de tekst in de
//     leesvolgorde, in plaats van alleen in een geportalde laag die niets aankondigt.
// `scripts/check-uitleg-tik.mjs` legt dat vast in een echte browser met aanraakscherm, met een
// zelftest die de oude Tooltip-opbouw terugzet en eist dat hij afgekeurd wordt.

import { Popover } from "@base-ui/react/popover";
import { Info } from "lucide-react";

/**
 * Eén blok in de bubbel. De bubbel is hier een gewoon blok, maar de oude (een `inline-flex` met
 * `gap-1.5`) maakte van elk tekststuk een flex-item: zodra er een `<span>` of `<br />` tussen stond,
 * viel de uitleg uiteen in kolommen van een paar tekens breed. Dit blok houdt de tekst als één
 * doorlopende alinea, wat er ook omheen staat. Het is ook de beschrijving van de dialog
 * (Popover.Description zet aria-describedby op de bubbel).
 */
function Inhoud({ children }: { children: React.ReactNode }) {
  return <Popover.Description render={<span className="block" />}>{children}</Popover.Description>;
}

/** De bubbel zelf: geportald, donker, smal genoeg voor een telefoon. */
function Bubbel({ children, side, label }: { children: React.ReactNode; side: "top" | "bottom" | "left" | "right"; label: string }) {
  return (
    <Popover.Portal>
      <Popover.Positioner side={side} sideOffset={6} collisionPadding={16} className="isolate z-50">
        <Popover.Popup
          aria-label={label}
          // Een klik in de bubbel blijft in de bubbel. React laat events door een portal heen naar
          // de ouders in de boom bubbelen; een tik op de tekst zou anders een sorteerbare kolomkop
          // of een klikbare rij eronder bedienen.
          onClick={(e) => e.stopPropagation()}
          className="z-50 max-w-64 origin-(--transform-origin) rounded-md bg-foreground px-3 py-1.5 text-left text-xs leading-snug text-background shadow-md outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
        >
          <Inhoud>{children}</Inhoud>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}

export function Uitleg({
  children,
  /** Wat er in de knop-toelichting komt voor wie hem niet ziet maar hoort. */
  label = "Uitleg",
  side = "top",
  /** Extra klassen voor de knop (plek, z-index). */
  className = "",
  /**
   * Het onzichtbare raakvlak rond de 16 px-knop: "normaal" 24 px, "groot" 44 px (het aanpaspaneel op
   * een telefoon, waar elk raakdoel 44 px is; vanaf een tablet 24 px, zodat de bubbel niet al opent bij hover
   * over de regel eronder). Een prop en geen extra klasse: twee after:-inset-klassen
   * naast elkaar winnen op de volgorde in de CSS, niet op die in className.
   */
  raakvlak = "normaal",
}: {
  children: React.ReactNode;
  label?: string;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
  raakvlak?: "normaal" | "groot";
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={80}
        aria-label={label}
        // 16 px in de opmaak, zodat hij naast een titel de regel niet hoger maakt; het raakvlak is met
        // het ::after-vlak (-inset-1) 24 px, groot genoeg voor een duim op een telefoon.
        className={`relative inline-flex h-4 w-4 shrink-0 after:absolute ${raakvlak === "groot" ? "max-sm:after:-inset-[14px] sm:after:-inset-1" : "after:-inset-1"} after:content-[''] items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-brand-blue-ink data-[popup-open]:text-brand-blue-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue-ink ${className}`}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </Popover.Trigger>
      <Bubbel side={side} label={label}>{children}</Bubbel>
    </Popover.Root>
  );
}

/**
 * Een kolomkop die zelf de trigger is.
 *
 * Bij acht kolommen naast elkaar is er geen ruimte voor een los icoontje per kop -- dat zou de
 * kolom breder maken dan het getal eronder. De kop krijgt daarom een stippellijn eronder: het
 * bekende teken voor "hier zit meer achter", zonder extra breedte. Zelfde gedrag als Uitleg: tik,
 * klik, hover met de muis, Enter.
 */
export function UitlegKop({
  children,
  uitleg,
  className = "",
}: {
  children: React.ReactNode;
  uitleg: React.ReactNode;
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={80}
        className={`cursor-help underline decoration-dotted decoration-from-font underline-offset-4 transition-colors hover:text-brand-gray focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue-ink ${className}`}
      >
        {children}
      </Popover.Trigger>
      <Bubbel side="top" label={typeof children === "string" ? `Uitleg bij ${children}` : "Uitleg bij deze kolom"}>{uitleg}</Bubbel>
    </Popover.Root>
  );
}
