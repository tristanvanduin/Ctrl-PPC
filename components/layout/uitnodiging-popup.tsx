"use client";

// De popup met open uitnodigingen na het inloggen (besluit eigenaar 11 december 2026: "Als je inlogt een popup met
// de uitnodiging om te accepteren"). Voor wie al lid is van een bureau: die landt gewoon in de app in plaats van op
// /auth/uitnodiging. Wie nog geen bureau heeft, gaat daar nog wel heen (lib/tenancy/aanmelden-browser.ts).
//
// Wanneer: alleen als het adres het merkteken ?uitnodigingen=1 draagt, dat naSessie na het inloggen of bevestigen
// zet als de route open uitnodigingen telde. Dus niet per pagina (geen extra lezing bij elke paginaweergave). Het
// merkteken gaat meteen uit het adres (history.replaceState), zodat verversen of een gedeelde link de popup niet
// opnieuw opent.
//
// "Later" (of Escape; buiten de popup tikken sluit hem NIET, disablePointerDismissal) sluit hem voor deze sessie: bij de volgende login komt hij terug
// zolang de uitnodiging open is. Er wordt NIETS bewaard, ook niet in sessionStorage (privacy 10, browseropslag;
// lib/juridisch/__juridisch_test.ts G1d): het merkteken is weg, dus er is niets om te onthouden. De uitnodigingen
// blijven ook bereikbaar op /auth/uitnodiging.
//
// Per uitnodiging: bureau, rol, geldig tot, wie uitnodigde (adres) en dezelfde waarschuwing als op /auth/uitnodiging.
// Accepteren via POST /api/uitnodiging { id }. Het actieve bureau verandert NIET (zoals op de pagina): de melding
// zegt dat hij nu lid is en bovenin kan wisselen. Sluiten na een acceptatie laadt de pagina opnieuw, zodat de
// bureauwissel in het gebruikersmenu het nieuwe bureau kent (/api/me). Een weigering (403 bureau niet vrijgegeven,
// 409, verlopen) staat rustig onder die uitnodiging, met de tekst van de server.
//
// Toegankelijk: de Dialog van Base UI (focus in de popup en terug, Escape, titel en beschrijving gekoppeld). De focus
// begint op de titel, niet op Accepteren: een Enter of tik direct na het inloggen mag niemand lid maken van een bureau
// dat hij niet kent. De uitkomst staat in een live region die er vanaf het begin is, en de focus gaat naar de tekst
// van de uitkomst (de knop die hem had, verdwijnt).
//
// Review 11 december 2026: het merkteken wordt een keer genomen en het antwoord niet weggegooid bij het opruimen van
// het effect (in `next dev` draait het effect twee keer en verscheen de popup nooit); sluiten terwijl Accepteren
// loopt kan niet; een netwerkfout of 5xx laat de knop staan; een renderfout blijft binnen de popup (OnderdeelGrens,
// en geldigTot gooit niet). De beslissingen staan in lib/tenancy/uitnodiging-popup.ts en worden daar getoetst.
//
// Bekend: een vervolg buiten de app-groep (zeldzaam, bijvoorbeeld /login?next=/privacy) krijgt het merkteken wel,
// maar daar staat geen popup; de uitnodiging staat dan op /auth/uitnodiging en de popup komt bij de volgende login.
// Faalt GET /api/uitnodiging, dan verschijnt er niets (de uitnodiging blijft op /auth/uitnodiging).
// Mobiel: volle breedte min 16 px marge en scrollt binnen het scherm; op een laptop compact (max 28rem).

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "@/components/ui/button";
import { OnderdeelGrens } from "@/app/(app)/foutgrens";
import { vergeetToegang } from "@/lib/auth/use-access";
import { POPUP_MERKTEKEN } from "@/lib/tenancy/aanmelden-browser";
import {
  beslisSluiten, geldigTot, laadOpenUitnodigingen, uitkomstVanAccepteren,
  type OpenUitnodiging, type PopupUitkomst,
} from "@/lib/tenancy/uitnodiging-popup";

/** Haalt het merkteken uit het adres; true als het er stond. */
function neemMerkteken(): boolean {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  if (url.searchParams.get(POPUP_MERKTEKEN) !== "1") return false;
  url.searchParams.delete(POPUP_MERKTEKEN);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

export function UitnodigingPopup() {
  const [open, setOpen] = useState(false);
  const [lijst, setLijst] = useState<OpenUitnodiging[]>([]);
  const [uitkomst, setUitkomst] = useState<Record<string, PopupUitkomst>>({});
  const [bezig, setBezig] = useState<string | null>(null);
  const [melding, setMelding] = useState("");
  const [focusOp, setFocusOp] = useState<string | null>(null);
  const titelRef = useRef<HTMLHeadingElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Geen opruimfunctie die het antwoord weggooit: zie lib/tenancy/uitnodiging-popup.ts (StrictMode).
    void laadOpenUitnodigingen(neemMerkteken, (url, init) => fetch(url, init)).then((l) => {
      if (l.length === 0) return;
      setLijst(l);
      setOpen(true);
    });
  }, []);

  useEffect(() => {
    if (!focusOp) return;
    popupRef.current?.querySelector<HTMLElement>(`[data-uitnodiging-uitkomst-id="${CSS.escape(focusOp)}"]`)?.focus();
  }, [focusOp, uitkomst]);

  const iemandAangenomen = Object.values(uitkomst).some((u) => u.soort === "lid");

  function sluit() {
    const stap = beslisSluiten({ bezig: bezig !== null, iemandAangenomen });
    if (stap === "negeer") return;
    setOpen(false);
    if (stap === "sluit_en_herlaad") {
      vergeetToegang();
      window.location.reload();
    }
  }

  async function accepteer(u: OpenUitnodiging) {
    setBezig(u.id);
    const res = await fetch("/api/uitnodiging", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: u.id }),
    }).catch(() => null);
    const b = (await res?.json().catch(() => null)) ?? null;
    const uit = uitkomstVanAccepteren(res ? res.status : null, b, u);
    setBezig(null);
    setUitkomst((oud) => ({ ...oud, [u.id]: uit }));
    setMelding(`${u.bureau || "Bureau"}: ${uit.tekst}`);
    setFocusOp(u.id);
  }

  if (lijst.length === 0) return null;
  const alles = lijst.every((u) => uitkomst[u.id]?.soort === "lid");

  const enkel = lijst.length === 1;
  const enkelUit = enkel ? uitkomst[lijst[0].id] : undefined;
  const enkelOpen = enkel && !(enkelUit && enkelUit.soort !== "opnieuw");

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) sluit(); }} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[100] bg-black/40" />
        <Dialog.Popup
          ref={popupRef}
          initialFocus={titelRef}
          data-uitnodiging-popup
          className="fixed left-1/2 top-1/2 z-[101] flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-card shadow-2xl outline-none"
        >
          <div className="border-b border-border px-4 py-3">
            <Dialog.Title ref={titelRef} tabIndex={-1} className="text-lg font-semibold text-brand-gray outline-none">
              {lijst.length === 1 ? "Je bent uitgenodigd" : `Je bent uitgenodigd door ${lijst.length} bureaus`}
            </Dialog.Title>
            <Dialog.Description className="mt-0.5 text-meta text-muted-foreground">
              Accepteren maakt je lid; je blijft werken in het bureau waar je nu bent.
            </Dialog.Description>
          </div>
          <p role="status" aria-live="polite" className="sr-only" data-uitnodiging-melding>{melding}</p>
          <OnderdeelGrens onderdeel="uitnodigingen">
            <ul className="space-y-3 overflow-y-auto px-4 py-3">
              {lijst.map((u) => {
                const uit = uitkomst[u.id];
                const definitief = uit && uit.soort !== "opnieuw";
                return (
                  <li key={u.id} className="rounded-lg border border-border p-3" data-uitnodiging-item={u.id}>
                    <p className="text-sm font-medium text-brand-gray">{u.bureau || "Een bureau"}</p>
                    <p className="text-xs text-muted-foreground">als {u.rol}{geldigTot(u.verlooptOp)}</p>
                    <p className="mt-1 text-xs text-muted-foreground" data-uitnodiger>Uitgenodigd door {u.uitgenodigdDoor ?? "een onbekend adres"}</p>
                    <p className="mt-1 text-xs text-amber-700" data-uitnodiging-waarschuwing>
                      Accepteer alleen als je dit bureau en deze persoon kent. Wat je in dit bureau koppelt (zoals Google Ads), zien de
                      beheerders van dit bureau.
                    </p>
                    {uit && (
                      <p
                        tabIndex={-1}
                        data-uitnodiging-uitkomst={uit.soort}
                        data-uitnodiging-uitkomst-id={u.id}
                        className={`mt-2 text-sm outline-none ${uit.soort === "lid" ? "text-brand-gray" : "text-muted-foreground"}`}
                      >
                        {uit.tekst}
                      </p>
                    )}
                    {/* #93: bij één uitnodiging staat Accepteren in de voet, naast Later; bij meer per uitnodiging. */}
                    {!definitief && !enkel && (
                      <Button className="mt-2 w-full sm:w-auto" disabled={bezig !== null} onClick={() => accepteer(u)}>
                        {bezig === u.id ? "Bezig..." : "Accepteren"}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </OnderdeelGrens>
          <div className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
            <Dialog.Close render={<Button variant="outline" />} disabled={bezig !== null}>{alles ? "Sluiten" : "Later"}</Dialog.Close>
            {enkel && enkelOpen && (
              <Button disabled={bezig !== null} onClick={() => accepteer(lijst[0])}>
                {bezig === lijst[0].id ? "Bezig..." : "Accepteren"}
              </Button>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
