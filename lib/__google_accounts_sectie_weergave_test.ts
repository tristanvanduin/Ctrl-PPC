// Wat de Google Ads-accountkeuze (components/settings/google-accounts-sectie.tsx) op het scherm zet.
// Draaien: tsx --tsconfig ./tsconfig.json lib/__google_accounts_sectie_weergave_test.ts
//
// Het kaartje per account wordt echt gerenderd (react-dom/server, geen browser), per stand: nieuw,
// nieuw maar gesloten, gekoppeld, ander_bureau, klant_zonder_account. De sectie zelf haalt bij het
// mounten data op (fetch in een effect) en rendert zonder browser dus leeg; wat er van de sectie
// vastligt, staat in pure hulpjes (lib/tenancy/google-accountkeuze-tekst.ts, getoetst in
// lib/tenancy/__google_accountkeuze_test.ts T-X) en hieronder als bronregel:
//   - een gesloten account kan niet via "Alle nieuwe accounts toevoegen" mee en telt niet als wijziging;
//   - mislukt Vernieuwen, dan verdwijnt de oude accountlijst (geen verouderde keuzes, geen Opslaan);
//   - een gestopt opslaan houdt de niet verstuurde keuzes vast;
//   - de blokken van 200 gaan na elkaar, de sync na elkaar (nooit Promise.all);
//   - de lege tekst, het zoeken en het zoekveld komen uit de hulpjes (geen eigen kopie in het scherm);
//   - 390 px: geen vaste breedtes in px, knoppen w-full sm:w-auto.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountKaartje } from "../components/settings/google-accounts-sectie";
import type { AccountRegel } from "./tenancy/google-accountkeuze";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

function regel(extra: Partial<AccountRegel>): AccountRegel {
  return {
    customerId: "1234567890", naam: "Groen-Tech BV", valuta: "EUR", tijdzone: "Europe/Amsterdam", status: "ENABLED",
    isManager: false, isTestaccount: false, stand: "nieuw", klant: null, ...extra,
  };
}
const nop = () => {};
function render(a: AccountRegel, keuze: "overslaan" | "nieuw" | "bestaand" = "overslaan"): string {
  return renderToStaticMarkup(createElement(AccountKaartje, {
    account: a, keuze, onKeuze: nop, resultaat: null, sync: null, onSync: nop, syncUit: false,
  }));
}

console.log("kaartjes per stand");
{
  const h = render(regel({}));
  check("nieuw: een keuzelijst met Overslaan en Toevoegen", h.includes("<select") && h.includes("Overslaan") && h.includes("Toevoegen als nieuwe klant"), h);
  check("nieuw: id met streepjes, valuta en status", h.includes("123-456-7890") && h.includes("EUR") && h.includes("Actief"));
}
for (const status of ["CANCELED", "CLOSED"] as const) {
  const h = render(regel({ status }));
  check(`nieuw maar ${status}: GEEN keuzelijst, wel de reden`, !h.includes("<select") && h.includes("data-gesloten") && h.includes("bij Google gesloten"), h);
}
{
  const h = render(regel({ status: "SUSPENDED" }));
  check("nieuw en SUSPENDED: wel kiezen (lezen werkt daar)", h.includes("<select") && h.includes("Opgeschort"));
}
{
  const h = render(regel({ stand: "gekoppeld", klant: { clientId: "gads-1234567890", naam: "Groen-Tech" } }));
  check("gekoppeld: link naar de klant en Nu synchroniseren, geen keuzelijst",
    h.includes('href="/client/gads-1234567890"') && h.includes("Nu synchroniseren") && !h.includes("<select"), h);
}
{
  const h = render(regel({ stand: "ander_bureau" }));
  check("ander_bureau: de melding, geen keuzelijst, geen bureaunaam", h.includes("al aan een ander bureau gekoppeld") && !h.includes("<select"), h);
}
{
  const h = render(regel({ stand: "klant_zonder_account", klant: { clientId: "gads-1234567890", naam: "Oude klant" } }), "bestaand");
  check("klant_zonder_account: koppelen aan de bestaande klant", h.includes("Koppelen aan bestaande klant Oude klant"), h);
}
{
  const alle = ["nieuw", "gekoppeld", "ander_bureau"].map((stand) => render(regel({ stand: stand as AccountRegel["stand"], klant: stand === "gekoppeld" ? { clientId: "gads-1", naam: "k" } : null }))).join("");
  check("390 px: geen vaste breedte in px in de kaartjes", !/\b(?:min-)?w-\[\d+px\]/.test(alle), alle.match(/w-\[\d+px\]/)?.[0] ?? "");
  check("390 px: de knop is w-full sm:w-auto", alle.includes("w-full sm:w-auto"));
}

console.log("\nautomatisch (8 december 2026)");
{
  const metKnoppen = (a: AccountRegel) => renderToStaticMarkup(createElement(AccountKaartje, {
    account: a, keuze: "overslaan", onKeuze: nop, resultaat: null, sync: null, onSync: nop, syncUit: false, onUitzetten: nop, onNietAutomatisch: nop,
  }));
  const gekoppeld = metKnoppen(regel({ stand: "gekoppeld", klant: { clientId: "gads-1234567890", naam: "Groen-Tech" } }));
  check("gekoppeld met onUitzetten: knop Uitzetten", gekoppeld.includes("Uitzetten"), gekoppeld);
  const uit = metKnoppen(regel({ stand: "gekoppeld", klant: { clientId: "gads-1234567890", naam: "Groen-Tech" }, geheugen: { stand: "uitgezet", bron: "gebruiker", reden: null, kosten90dMicros: null } }));
  check("uitgezet: geen knop, wel de melding", !uit.includes(">Uitzetten<") && uit.includes("data-uitgezet"), uit);
  const nieuw = metKnoppen(regel({}));
  check("nieuw met onNietAutomatisch: knop Niet automatisch toevoegen", nieuw.includes("Niet automatisch toevoegen"), nieuw);
  const overgeslagen = metKnoppen(regel({ geheugen: { stand: "overgeslagen", bron: "gebruiker", reden: null, kosten90dMicros: null } }));
  check("al overgeslagen: die knop niet nog eens", !overgeslagen.includes("Niet automatisch toevoegen"));
  check("zonder de nieuwe props: geen nieuwe knoppen (de oude weergave blijft)", !render(regel({ stand: "gekoppeld", klant: { clientId: "gads-1", naam: "k" } })).includes("Uitzetten") && !render(regel({})).includes("Niet automatisch"));
}

console.log("\nbron van de sectie");
{
  const bron = readFileSync(join(import.meta.dirname, "..", "components", "settings", "google-accounts-sectie.tsx"), "utf8");
  check("390 px: nergens een vaste breedte in px", !/\b(?:min-|max-)?w-\[\d+px\]/.test(bron));
  check("alle nieuwe toevoegen slaat gesloten accounts over",
    /const nieuwZichtbaar = zichtbaar\.filter\(\(a\) => a\.stand === "nieuw" && !isGeslotenStatus\(a\.status\)\)/.test(bron));
  check("een gesloten account telt niet als wijziging", /const gewijzigd = [^;]*!isGeslotenStatus\(a\.status\)/.test(bron));
  const laad = bron.slice(bron.indexOf("const laad = useCallback"), bron.indexOf("useEffect(() => { void laad(); }"));
  const vang = laad.slice(laad.indexOf("} catch (e) {"));
  check("mislukt Vernieuwen: de oude accountlijst gaat weg", vang.includes("setAccounts(null)"), vang);
  check("gestopt opslaan: de niet verstuurde keuzes blijven staan", /await laadAccounts\(Object\.fromEntries\(lijst\.slice\(verstuurd\)/.test(bron));
  check("de samenvatting komt uit opslaanSamenvatting", bron.includes("setSamenvatting(opslaanSamenvatting("));
  check("blokken en syncs na elkaar, nooit Promise.all", !bron.includes("Promise.all") && /for \(let i = 0; i < lijst\.length; i \+= BLOK\)/.test(bron));
  check("de lege tekst komt uit legeAccountsTekst", bron.includes("legeAccountsTekst(") && !bron.includes("ontkoppel Google Ads hierboven"));
  check("zoeken via pastBijZoek (geen eigen replace op de naam)", (bron.match(/pastBijZoek\(/g) ?? []).length === 2 && !/\.replace\(\/-\/g, ""\)/.test(bron));
  check("zoekveld via zoekveldNodig", (bron.match(/zoekveldNodig\(/g) ?? []).length === 2 && !/\.length > 10/.test(bron));
  check("een MCC buiten de 100 is in te typen (alleen als de lijst afgekapt is)", bron.includes('aria-label="MCC-id"') && /mccData\.afgekapt && \(/.test(bron));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
