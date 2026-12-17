// #7: zijn de USP's van de klant differentiërend tegenover zijn concurrenten?
//
// De USP's van de klant (homepage en product- of landingspagina) en van 2-3 concurrent-homepages (dezelfde extractie)
// in categorieën (signalen.ts, USP_CATEGORIEEN), per categorie met een waarde waar die er is (dagen retour, jaren
// garantie). Concurrenten komen alleen van het bureau (klantfeit `concurrent`, migratie 144); zonder minstens twee
// gerenderde concurrenten is #7 "Niet beoordeeld" met de reden.

import { uspsOp } from "./controles";
import { USP_CATEGORIEEN, type UspCategorie } from "./signalen";
import { EEN_CONCURRENT, GEEN_CONCURRENTEN, NIET_LEESBAAR_TEKST, type Bewijs, type NietLeesbaarReden, type PaginaFeiten, type WebsiteOordeel } from "./types";

export const MIN_CONCURRENTEN = 2;
export const MAX_CONCURRENTEN = 3;

export interface CategorieStand {
  sleutel: string;
  label: string;
  concreet: boolean;
  waarde: number | null;
  citaat: string;
  feiten: PaginaFeiten;
}

function waardeUit(c: UspCategorie, tekst: string): number | null {
  if (!c.waarde) return null;
  const m = tekst.match(c.waarde.patroon);
  if (!m) return null;
  const getal = Number((m[1] ?? m[2] ?? "").replace(/\./g, ""));
  return Number.isFinite(getal) && getal > 0 ? getal : null;
}

/** De categorieën die een site noemt: uit de USP-elementen en uit de zichtbare tekst. */
export function categorieenVan(feiten: readonly PaginaFeiten[]): Map<string, CategorieStand> {
  const uit = new Map<string, CategorieStand>();
  const zet = (c: UspCategorie, citaat: string, f: PaginaFeiten) => {
    const waarde = waardeUit(c, citaat);
    const concreet = /\d/.test(citaat);
    const oud = uit.get(c.sleutel);
    if (!oud || (concreet && !oud.concreet) || (waarde !== null && oud.waarde === null)) {
      uit.set(c.sleutel, { sleutel: c.sleutel, label: c.label, concreet, waarde, citaat: citaat.slice(0, 100), feiten: f });
    }
  };
  for (const f of feiten) {
    for (const u of uspsOp(f)) for (const c of USP_CATEGORIEEN.filter((x) => u.categorieen.includes(x.sleutel))) zet(c, u.tekst, f);
    for (const c of USP_CATEGORIEEN) {
      const m = f.tekst.match(c.patroon);
      if (m) zet(c, m[0], f);
    }
  }
  return uit;
}

function beter(c: UspCategorie | undefined, klant: number | null, ander: number | null): boolean {
  if (!c?.waarde || klant === null || ander === null) return false;
  return c.waarde.beter === "hoger" ? klant > ander : klant < ander;
}

function bewijsVan(s: CategorieStand, signaal: string): Bewijs {
  return { signaal, url: s.feiten.eindUrl || s.feiten.url, viewport: s.feiten.viewport, citaat: s.citaat };
}

export interface ConcurrentMeting {
  url: string;
  feiten: PaginaFeiten | null;
  reden: NietLeesbaarReden | null;
}

export function vergelijkUsps(invoer: {
  klant: readonly PaginaFeiten[];
  concurrenten: readonly ConcurrentMeting[];
  /** Het oordeel van #8: is dat niet beoordeeld, dan #7 ook niet. */
  usps: WebsiteOordeel;
}): WebsiteOordeel {
  const nb = (t: string): WebsiteOordeel => ({ punt: 7, score: "niet_beoordeeld", toelichting: t, bewijs: [] });
  if (invoer.concurrenten.length < MIN_CONCURRENTEN) {
    return nb(`Niet beoordeeld: ${invoer.concurrenten.length === 0 ? GEEN_CONCURRENTEN : EEN_CONCURRENT}; vul 2-3 concurrent-URL's in bij de klant.`);
  }
  if (invoer.usps.score === "niet_beoordeeld") return nb("Niet beoordeeld: de USP's van de klant zelf konden niet worden gemeten (zie #8).");
  const gemeten = invoer.concurrenten.filter((c) => c.feiten);
  if (gemeten.length < MIN_CONCURRENTEN) {
    const redenen = [...new Set(invoer.concurrenten.filter((c) => !c.feiten && c.reden).map((c) => NIET_LEESBAAR_TEKST[c.reden!]))];
    return nb(`Niet beoordeeld: van de ${invoer.concurrenten.length} concurrenten ${gemeten.length === 1 ? "kon er maar één" : "kon er geen"} worden geladen${redenen.length ? ` (${redenen.join("; ")})` : ""}.`);
  }
  const klant = categorieenVan(invoer.klant);
  if (klant.size === 0) {
    return { punt: 7, score: "onvoldoende", toelichting: "De klant noemt geen herkenbare USP, dus er is niets om zich mee te onderscheiden.", bewijs: [] };
  }
  const anderen = gemeten.map((c) => ({ url: c.url, cats: categorieenVan([c.feiten!]) }));
  const uniek: CategorieStand[] = [];
  const beterDan: CategorieStand[] = [];
  const gedeeldDoorTwee: CategorieStand[] = [];
  for (const s of klant.values()) {
    const cat = USP_CATEGORIEEN.find((c) => c.sleutel === s.sleutel);
    const bij = anderen.filter((a) => a.cats.has(s.sleutel));
    if (bij.length === 0 && s.concreet) uniek.push(s);
    else if (bij.length > 0 && bij.every((a) => beter(cat, s.waarde, a.cats.get(s.sleutel)!.waarde))) beterDan.push(s);
    if (bij.length >= 2 && !beterDan.includes(s) && !uniek.includes(s)) gedeeldDoorTwee.push(s);
  }
  const namen = (xs: CategorieStand[]) => xs.map((x) => `${x.label} ("${x.citaat}")`).join(", ");
  // "Goed" alleen op POSITIEF bewijs: de concurrent noemt dezelfde categorie met een waarde en de klant biedt meer. Een
  // categorie die op de concurrent-homepage ontbreekt, bewijst niet dat de concurrent hem niet biedt (van de klant
  // tellen homepage, LP en PDP, van de concurrent alleen de homepage): dat is hoogstens Voldoende (review 17 december 2026).
  if (beterDan.length > 0) {
    const delen = [`de klant biedt meer dan elke concurrent bij ${namen(beterDan)}`, uniek.length ? `en noemt als enige ${namen(uniek)} (niet gevonden op de homepages van de concurrenten)` : null].filter(Boolean);
    return { punt: 7, score: "goed", toelichting: `Onderscheidend tegenover ${anderen.length} concurrenten: ${delen.join(" ")}.`, bewijs: beterDan.map((s) => bewijsVan(s, "onderscheidende_usp")), vereist: ["onderscheidende_usp"] };
  }
  if (uniek.length > 0) {
    return {
      punt: 7, score: "voldoende",
      toelichting: `Mogelijk onderscheidend: alleen de klant noemt ${namen(uniek)}. Op de homepages van de ${anderen.length} concurrenten staat dat niet, maar dat bewijst niet dat zij het niet bieden; daarom niet Goed.`,
      bewijs: uniek.slice(0, 3).map((s) => bewijsVan(s, "mogelijk_onderscheidende_usp")),
    };
  }
  if (gedeeldDoorTwee.length === klant.size) {
    return { punt: 7, score: "onvoldoende", toelichting: `Elke USP van de klant noemen ook minstens twee concurrenten, met een gelijke of betere waarde: ${namen(gedeeldDoorTwee)}.`, bewijs: gedeeldDoorTwee.slice(0, 3).map((s) => bewijsVan(s, "gedeelde_usp")) };
  }
  const concreet = [...klant.values()].some((s) => s.concreet);
  return {
    punt: 7, score: "voldoende",
    toelichting: `De USP's van de klant komen ook bij concurrenten voor${concreet ? ", maar de klant formuleert ze concreet" : ""}: ${namen([...klant.values()].slice(0, 4))}.`,
    bewijs: [...klant.values()].slice(0, 3).map((s) => bewijsVan(s, "usp")),
  };
}
