// De kop van een inhoudskaart: één stijl.
//
// Er stonden twee kaartkoppen door elkaar op het Overzicht en de kanaaltabbladen: een open kop in
// kleine hoofdletters met `p-5`/`pt-5` (Account Health per kanaal, Pacing & jaaroverzicht, Weken tot
// de beurs, To-do's en Notities) en een kopband `px-5 py-3` met een lijn eronder en de titel in
// `text-title` (Spend per kanaal, Kanaaltotalen, Kerncijfers, Per maand, Wat er gebeurde, Waar komt
// het vandaan, Wat nu). Twee kaarten naast elkaar hadden zo koppen 7 px uit lijn in een andere stijl,
// en onder elkaar wisselde de pagina tussen beide (uitlijningsmeting, 11 december 2026).
//
// De keuze is de kopband: hij is de meest gebruikte, hij scheidt de kop van de inhoud, en de titel
// heeft dezelfde maat en kleur als de andere kaarttitels. Een nieuwe inhoudskaart gebruikt deze
// klassen. Een kaart die bewust anders is (de koptegel van de klant, de voorstelbalk, de
// kerncijfertegels tot aan de rand) draagt `data-padding-eigen="<reden>"`.

/** De band: binnenruimte 20 px opzij en 12 px boven en onder, een lijn eronder. */
export const KAART_KOP_BAND = "flex flex-wrap items-center gap-2 border-b border-border px-5 py-3";

/** De titel in de band. */
export const KAART_KOP_TITEL = "text-title font-semibold text-brand-gray";

/** Het icoon voor de titel. */
export const KAART_KOP_ICOON = "h-4.5 w-4.5 shrink-0 text-brand-blue-ink";
