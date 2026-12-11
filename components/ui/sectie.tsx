"use client";

// Het ritme van een pagina.
//
// De Overzicht-pagina was dertien kaarten onder elkaar met overal dezelfde `space-y-6`. Elke
// afstand gelijk betekent dat niets groepeert: de kaart over videoplacements staat even ver van
// de kaart over PMax als van de jaarprognose, terwijl de eerste twee bij elkaar horen en de derde
// een ander onderwerp is. De lezer krijgt geen structuur aangereikt en moet er zelf een maken —
// en dat is, naast het ontbreken van schaalcontrast, wat een pagina als een spreadsheet laat lezen.
//
// Ritme is niet "meer witruimte". Het is óngelijke witruimte: veel tussen onderwerpen, weinig
// binnen een onderwerp. Pas door dat verschil ontstaan er groepen, en pas dan kun je een pagina
// scannen in plaats van hem regel voor regel af te lopen.
//
// De verhouding hier is ongeveer 2,5 : 1 — veertig pixels tussen secties, zestien binnen een
// sectie. Genoeg om als scheiding te lezen, niet zoveel dat de pagina uit elkaar valt.

import { createContext, useContext, type ReactNode } from "react";
import { Uitleg } from "@/components/ui/uitleg";

/**
 * Staan het icoon en de titel van een kop als één blok bij elkaar (de nieuwe weergave van het
 * Overzicht), of als losse items in de omloop, zoals het was?
 *
 * WAAROM EEN CONTEXT EN GEEN PROP. Sectie en Deelkop staan op tien schermen (Overzicht, Campagnes,
 * Second Opinion, ...). De kop bijeen houden verandert de omloop: de titel krimpt en loopt om naast
 * de actie, waar voorheen de actie naar een eigen regel brak. Dat is een reparatie voor een
 * telefoon (het icoon stond alleen op een regel, met de titel eronder), maar het is wel een andere
 * opmaak, en de vertrouwde weergave hoort te blijven wat hij was. De nieuwe weergave zet deze
 * context aan rond haar eigen Overzicht; overal elders, en met de schakelaar uit, rendert de kop
 * precies de oude opmaak.
 */
export const SectieKopBijeen = createContext(false);

/**
 * De ruimte boven een blok op SECTIENIVEAU: 40 px (mt-10). Eén maat per niveau (uitlijningsmeting,
 * 11 december 2026): tussen secties en losse blokken die een eigen onderwerp zijn (het logboek, Wat
 * nu, de kaart van de markten, To-do's en Notities) 40 px; binnen een sectie 16 px (`space-y-4`
 * hieronder); de paginakop (kanaaltabs, kerncijferband, meldingen) staat in de `space-y-6` van het
 * tabblad. Een los blok in die `space-y-6` krijgt deze klasse op zijn omhulsel; de 24 px van de
 * broer erboven valt dan weg in de 40 (marges klappen samen). Zonder stond Wat nu 24 px onder de
 * kaart erboven, en op een kanaaltabblad het logboek ook, waar de secties ervoor 40 px hadden.
 */
export const SECTIE_RUIMTE = "mt-10";

/**
 * Dezelfde 40 px, maar ONDER een los blok dat zelf wegvalt als het niets te tonen heeft (de T-minus
 * Forecaster op Prognose, zonder beurzen: null). Wat erna komt is een Sectie met `eerste`, want hij
 * staat ook bovenaan als het blok er niet is; zonder deze marge stond hij 24 px onder het blok.
 */
export const SECTIE_RUIMTE_ONDER = "mb-10";

export function Sectie({
  icoon,
  titel,
  bijschrift,
  uitleg,
  actie,
  children,
  eerste = false,
}: {
  icoon?: ReactNode;
  titel: string;
  /** Een kort label onder de titel dat iemand moet zien. Uitleg hoort in `uitleg`. */
  bijschrift?: string;
  /** Hoe je deze sectie leest of hoe hij berekend is: achter een i-knop naast de titel (UitlegBijTitel). */
  uitleg?: ReactNode;
  /** Rechts uitgelijnd naast de kop: een keuzeknop die bij deze sectie hoort. */
  actie?: ReactNode;
  children: ReactNode;
  /** De eerste sectie van een pagina krijgt geen extra ruimte erboven. */
  eerste?: boolean;
}) {
  return (
    <section className={eerste ? "" : SECTIE_RUIMTE}>
      {/* flex-wrap: bij een brede `actie` (bv. vier campagnetype-knoppen) en weinig ruimte kon de
          titel/bijschrift-kolom (min-w-0) tot 0 breed uitgeknepen worden in plaats van dat de
          actie naar een eigen regel brak -- op een telefoonbreed scherm duwde dat de hele pagina
          breder. */}
      {/* In de nieuwe weergave (SectieKopBijeen) zijn het icoon en de titel samen ÉÉN item van die
          omloop: alleen de actie mag naar een eigen regel. Als twee losse items brak op een telefoon
          niet de actie af maar de titel: een bijschrift van twee regels is breder dan wat er naast
          het icoon overblijft, dus stond het icoon alleen op een regel met de titel eronder. */}
      <div className="mb-4 flex flex-wrap items-center gap-3 gap-y-2">
        <Kop icoon={icoon} maat="h-9 w-9">
          <h2 className="text-base font-bold text-brand-blue-ink">{titel}<UitlegBijTitel titel={titel} uitleg={uitleg} /></h2>
          {bijschrift && <p className="text-xs text-muted-foreground">{bijschrift}</p>}
        </Kop>
        {actie && <div className="ml-auto shrink-0">{actie}</div>}
      </div>
      {/* Binnen een sectie staan de kaarten dichter op elkaar dan de secties onderling — én ze
          wegen niet allemaal even zwaar. De eerste kaart is het antwoord op de vraag die de
          sectiekop stelt; wat erna komt is de onderbouwing. `sectie-kaarten` zet daarom vanaf de
          tweede kaart een rustiger schaduw (zie globals.css). Dat werkt via een variabele, dus het
          erft ook door naar kaarten die dieper in een kind zitten. */}
      <div className="space-y-4 sectie-kaarten">{children}</div>
    </section>
  );
}

/**
 * De uitleg van een kop, achter een i-knop direct na de titel (besluit eigenaar, 7 december 2026:
 * "alle informatieteksten achter een i, zeker op mobiel neemt het teveel ruimte in beslag").
 *
 * IN de kop en niet ernaast: zo staat de knop altijd na het laatste woord van de titel, ook als die
 * op een telefoon omloopt, en hoeft de omloop van de kop eromheen (icoon, titel, actie) niet te
 * veranderen. Zonder uitleg rendert er niets en is de kop letterlijk wat hij was.
 * `align-middle` en `ml-1.5`: de knop is 16 px, even hoog als de regel van de titel, dus hij duwt de
 * regel niet hoger en veroorzaakt geen eigen regel.
 */
function UitlegBijTitel({ titel, uitleg }: { titel: string; uitleg?: ReactNode }) {
  if (!uitleg) return null;
  return <Uitleg label={`Uitleg bij ${titel}`} className="ml-1.5 align-middle">{uitleg}</Uitleg>;
}

/**
 * Het icoon met de titel ernaast.
 *
 * Zonder SectieKopBijeen: twee losse items in de omloop van de kop, zoals het was. Met: één blok
 * dat niet uit elkaar valt. `flex-[1_1_12rem]`: het blok vult de regel en mag krimpen (de tekst
 * loopt dan om, naast het icoon), maar vraagt minstens twaalf rem. Past de actie daar niet meer
 * naast, dan breekt de actie naar een eigen regel; de titel wordt nooit tot nul uitgeknepen.
 */
function Kop({ icoon, maat, children }: { icoon?: ReactNode; maat: string; children: ReactNode }) {
  const bijeen = useContext(SectieKopBijeen);
  const vlak = icoon && (
    <div className={`flex ${maat} shrink-0 items-center justify-center rounded-lg bg-brand-blue/10`}>{icoon}</div>
  );
  if (!bijeen) return <>{vlak}<div className="min-w-0">{children}</div></>;
  return (
    <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
      {vlak}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * Een kop bínnen een sectie: een onderwerp dat bij zijn buren hoort, maar een eigen vraag stelt.
 *
 * Waarom dit bestaat (bouwplan fase 2). De blokken met een vast venster (pacing, het jaaroverzicht,
 * de beurs) stonden verspreid over de pagina, elk onder een eigen sectiekop, met blokken ertussen
 * die de periodekiezer wel volgen. Ze staan nu bij elkaar onder één sectiekop; wat eerder een
 * sectie was, is daarbinnen een deel. De titel, het bijschrift en de keuzeknop blijven precies wat
 * ze waren, alleen een maat kleiner (h3 onder de h2 van de sectie) en met minder lucht erboven dan
 * een sectie: ze horen bij elkaar.
 *
 * `venster` is de plek voor het Vensterlabel van dit deel, als de kaarten eronder er zelf geen
 * dragen.
 */
export function Deelkop({ icoon, titel, bijschrift, uitleg, actie, venster }: {
  icoon?: ReactNode;
  titel: string;
  /** Een kort label onder de titel. Uitleg hoort in `uitleg`. */
  bijschrift?: string;
  /** Hoe je dit deel leest: achter een i-knop direct na de titel, vóór het vensterlabel. */
  uitleg?: ReactNode;
  actie?: ReactNode;
  venster?: ReactNode;
}) {
  return (
    // pt-4: binnen `space-y-4` van de sectie staat een deelkop zo op 32 px van het vorige blok,
    // tussen de 16 px binnen een onderwerp en de 40 px tussen secties in.
    <div className="flex flex-wrap items-center gap-3 gap-y-2 pt-4">
      <Kop icoon={icoon} maat="h-8 w-8">
        <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-title font-bold text-brand-blue-ink">
          {/* De titel en de i samen in één span: in deze flex-kop met gap is elk kind een eigen item, en
              zo breekt de i nooit los van de titel naar een eigen regel. */}
          {uitleg ? <span>{titel}<UitlegBijTitel titel={titel} uitleg={uitleg} /></span> : titel}
          {venster}
        </h3>
        {bijschrift && <p className="text-xs text-muted-foreground">{bijschrift}</p>}
      </Kop>
      {actie && <div className="ml-auto shrink-0">{actie}</div>}
    </div>
  );
}
