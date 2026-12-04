// Een vaste klok voor tests die tegen de demo-data rekenen. Importeer hem als EERSTE import:
//
//   import "../__vaste_klok";
//
// WAAROM. De demo is klokrelatief: lib/demo/demo-rows.ts en de generators eromheen rekenen hun
// maanden terug vanaf vandaag (24 maanden Google per dag, de lopende maand als maand-tot-nu), en een
// deel daarvan staat op moduleniveau (TODAY in microsoft-demo.ts, HUIDIGE_WEEK in demo-rows.ts). Een
// test met vaste datums (Black Friday 2024, oktober 2026) of met een verwachting over de lopende maand
// viel daardoor om zodra de kalender doorschoof: op 4 december 2026 begon Google per dag op 1 december
// 2024 in plaats van 1 november, en was de lopende maand vier dagen lang. Zes tests die op 14 november
// groen waren, waren op 4 december rood zonder dat er één regel code veranderd was.
//
// HOE. Bij het importeren zet dit bestand `Date` (`new Date()`, `Date()` en `Date.now()`) op VASTE_KLOK.
// Daarom moet het de eerste import zijn: ES-imports worden in volgorde uitgevoerd, en de modules
// die op moduleniveau "vandaag" uitrekenen, moeten de vaste klok al zien. `new Date(x)` met een
// argument blijft gewoon rekenen. today() in lib/reporting-date.ts leest `new Date()`, dus die volgt
// vanzelf; opDag(...) gaat daar nog steeds boven.
//
// Alleen voor tests: geen productiecode importeert dit (de naam begint met __, zoals
// lib/decision/__fake_supabase.ts).

/** 14 november 2026, midden op de dag: in UTC en in Amsterdam dezelfde datum. */
export const VASTE_KLOK = "2026-11-14T12:00:00Z";

const EchteDate = Date;
const t = new EchteDate(VASTE_KLOK).getTime();

// Een functie en geen `class ... extends Date`: een klasse gooit een TypeError bij `Date()` zonder
// `new`, terwijl de echte `Date()` dan de huidige tijd als tekst teruggeeft. Hier volgt die de vaste
// klok. Met `new` gedraagt hij zich als de echte Date (instanceof, prototype, statische methoden).
function VasteDate(this: unknown, ...a: unknown[]): Date | string {
  if (!new.target) return new EchteDate(t).toString();
  return a.length === 0 ? new EchteDate(t) : Reflect.construct(EchteDate, a, new.target);
}
Object.setPrototypeOf(VasteDate, EchteDate);
VasteDate.prototype = EchteDate.prototype;
(VasteDate as unknown as { now: () => number }).now = () => t;

globalThis.Date = VasteDate as unknown as DateConstructor;
