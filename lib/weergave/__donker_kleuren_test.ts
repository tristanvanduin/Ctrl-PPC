// Kleuren in donker (visuele ronde 11 december 2026, C8 #67 en C9 #23/#53/#84).
//
// C8: de getinte trappen draaien in donker zelf om (app/globals.css: amber-200 wordt een donker
// vlak, amber-700 lichte tekst). Een losse `dark:text-amber-200` zet dan donkere tekst op een donker
// vlak: de waarschuwing in de uitnodigingspopup was onleesbaar. Deze test weigert een `dark:text-`
// met een lage trap (50-300) van een omgedraaide kleur.
//
// C9: een gevulde knop op `bg-brand-blue-ink` is in donker bleke lavendel met witte tekst (de ink
// is de merkkleur als TEKST, opgelicht). Gevulde knoppen staan op `bg-primary`; een getinte vulling
// (`bg-brand-blue-ink/10`) mag wel.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else { failed++; console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`); }
}

function bestanden(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e.startsWith(".")) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) bestanden(p, out);
    else if (/\.tsx$/.test(e)) out.push(p);
  }
  return out;
}

const css = readFileSync("app/globals.css", "utf8");
const omgedraaid = new Set([...css.matchAll(/--color-([a-z]+)-200:/g)].map((m) => m[1]));
check("de css kent omgedraaide trappen", omgedraaid.has("amber"), [...omgedraaid].join(","));

const C8 = new RegExp(`dark:text-(${[...omgedraaid].join("|")})-(50|100|200|300)\\b`);
const C9 = /(?<![\w:-])bg-brand-blue-ink(?![\/\w-])/;
for (const f of [...bestanden("components"), ...bestanden("app")]) {
  const regels = readFileSync(f, "utf8").split("\n");
  regels.forEach((r, i) => {
    if (/^\s*(\/\/|\*|\{\/\*)/.test(r)) return;
    // Op een volle vulling (bg-*-400/500/600, in donker licht) is een lage trap juist bedoeld:
    // donkere tekst op een licht vlak (de taakbadge, de knop Accepteer).
    const m8 = /\bbg-[a-z]+-(400|500|600)\b/.test(r) ? null : r.match(C8);
    if (m8) check(`C8 ${f}:${i + 1}`, false, `${m8[0]}: de trap draait in donker al om`);
    const m9 = r.match(C9);
    if (m9) check(`C9 ${f}:${i + 1}`, false, "gevulde knop op bg-brand-blue-ink: gebruik bg-primary");
  });
}
// De detector zelf.
check("C8-detector vindt de oude fout", C8.test(`className="text-amber-700 dark:text-amber-200"`));
check("C9-detector vindt de oude fout", C9.test(`className="rounded-lg bg-brand-blue-ink px-3 text-white"`));
check("C9-detector laat een tint staan", !C9.test(`className="bg-brand-blue-ink/10 text-brand-blue-ink"`));
// Review visueel #14: primair is in donker #4f46e5, als vulling. Als tekst of ring op een kaart
// (#171a21) haalt die ~2,8:1; de focusring leest daarom zijn eigen --ring (#5b7cff, ~4,8:1), en
// primair staat nergens als tekst-, rand- of ringkleur.
{
  const donker = css.match(/\.dark\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
  check("donker: de focusring is niet primair", /--ring:\s*#5b7cff/.test(donker) && !/--ring:\s*var\(--primary/.test(donker), donker.match(/--ring:[^;]*/)?.[0] ?? "geen --ring");
  for (const f of [...bestanden("components"), ...bestanden("app")]) {
    const m = readFileSync(f, "utf8").match(/\b(?:text|ring|outline|border)-primary(?![-\w])/);
    if (m) check(`#14 ${f}`, false, `${m[0]}: primair is in donker alleen een vulling`);
  }
}
check("donker: primair is geen tweede kleur", !/\.dark\s*\{[^}]*--primary:\s*var\(--brand-primary,\s*#5b7cff\)/.test(css));

console.log(`donker-kleuren: ${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
