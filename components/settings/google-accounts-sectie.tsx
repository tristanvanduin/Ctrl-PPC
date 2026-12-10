"use client";

// Google Ads-accounts: het MCC van de bureaukoppeling en welke accounts klanten van het bureau zijn. Sinds
// 8 december 2026 gaat dat automatisch (besluit eigenaar): na het koppelen roept dit scherm zelf
// POST /api/connections/google-ads/automatisch aan (lib/tenancy/google-automatisch.ts) en toont het resultaat
// in gewone taal. Handmatig blijft alles mogelijk: MCC wijzigen, toch toevoegen, niet automatisch toevoegen,
// uitzetten en weer aanzetten. De regels staan in lib/tenancy/google-accountkeuze.ts en google-automatisch.ts;
// dit is alleen het scherm.
//
// De eerste synchronisatie van een nieuwe klant start de SERVER, op één plek (planEersteSync in
// lib/sync/eerste-sync.ts), na automatisch en na handmatig toevoegen; dit scherm toont alleen wat er loopt en
// wat naar de nacht gaat (eersteSyncTekst). Alleen voor klanten die de server niet inplande, staat er nog een
// knop "Nu synchroniseren" (POST /api/sync per klant, na elkaar).
//
// Opmaak voor 390 px: kaartjes in plaats van een tabel, alles flex-wrap/min-w-0/truncate, knoppen
// w-full sm:w-auto, geen vaste breedtes. Een volle-breedte sectie onder het raster, niet in de
// Google-kaart: tientallen accounts in een halve kaart zijn onleesbaar, en een kind met h-full in
// een rastercel duwt alles erna buiten de kaart (AGENTS.md, kaartoverloop).

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, RotateCw, Search, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Uitleg } from "@/components/ui/uitleg";
import { syncKnopUitkomst, quotumStoptReeks, type SyncKnopUitkomst } from "@/lib/sync/sync-knop";
import { vergeetBronnen } from "@/lib/data-access/bron-cache";
import { laadKlanten } from "@/lib/clients";
import { eersteSyncTekst, leesEersteSync, type EersteSyncAntwoord } from "@/lib/sync/eerste-sync-tekst";
import type { AccountRegel, KeuzeResultaat, MccReden } from "@/lib/tenancy/google-accountkeuze";
import type { AutomatischOverzicht, OntdekSamenvatting } from "@/lib/tenancy/google-automatisch";
import type { OntdekStand } from "@/lib/tenancy/google-geheugen";
import {
  automatischFoutTekst, automatischSamenvatting, beperktTekst,
  gemarkeerdReden, googleIdMetStreepjes, googleStatusLabel, inStapTwee, isGeslotenStatus, legeAccountsTekst, mccKeuzeTekst,
  mccRegelTekst, nietActiefReden, opslaanSamenvatting, overgeslagenReden, pastBijZoek, standSamenvatting, zoekveldNodig,
  MAX_SYNC_ALLE, syncBelofte, DAGSYNC_UTC,
} from "@/lib/tenancy/google-accountkeuze-tekst";
import { useAccess } from "@/lib/auth/use-access";

interface MccData {
  mcc: string | null;
  mccInLijst: boolean | null;
  managers: { customerId: string; naam: string }[];
  aantalRechtstreeks: number;
  afgekapt: boolean;
  overgeslagen: number;
  gesloten?: number;
  keuze?: { bron: "automatisch" | "gebruiker"; reden: MccReden | null } | null;
  andereTopMccs?: number;
}

/** Het antwoord van POST automatisch: een samenvatting, of ok false met een reden. */
export type AutomatischOk = { ok: true; droog: boolean } & OntdekSamenvatting;
type AutomatischAntwoord = AutomatischOk | { ok: false; reden: string; error?: string | null };

type Keuze = "overslaan" | "nieuw" | "bestaand";
type SyncStand = { soort: "bezig" } | SyncKnopUitkomst;

const BLOK = 200;

async function leesJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function foutTekst(res: Response, data: Record<string, unknown>): string {
  if (res.status === 401 || res.status === 403) return "Je hebt geen recht om koppelingen te beheren.";
  return typeof data.error === "string" && data.error ? data.error : `Er ging iets mis (HTTP ${res.status}).`;
}

const UITKOMST_TEKST: Record<KeuzeResultaat["uitkomst"], { tekst: string; kleur: string }> = {
  toegevoegd: { tekst: "Toegevoegd als klant", kleur: "text-green-700" },
  gekoppeld: { tekst: "Gekoppeld aan de bestaande klant", kleur: "text-green-700" },
  al_gekoppeld: { tekst: "Stond al als klant", kleur: "text-green-700" },
  overgeslagen: { tekst: "Overgeslagen", kleur: "text-muted-foreground" },
  ander_bureau: { tekst: "Dit account is in Ctrl PPC al aan een ander bureau gekoppeld. Neem contact op met support om het te verplaatsen.", kleur: "text-amber-700" },
  niet_onder_mcc: { tekst: "Dit account staat niet (meer) onder je MCC of login; vernieuw de lijst.", kleur: "text-amber-700" },
  klant_bezet: { tekst: "De klant voor dit account bestaat al met een ander account; neem contact op met support.", kleur: "text-amber-700" },
  gesloten: { tekst: "Dit account is bij Google gesloten; Google geeft er geen cijfers van, dus het kan geen klant worden.", kleur: "text-amber-700" },
  fout: { tekst: "Opslaan mislukt", kleur: "text-red-700" },
  uitgezet: { tekst: "Uitgezet: wordt niet meer gesynchroniseerd", kleur: "text-muted-foreground" },
  aangezet: { tekst: "Weer aangezet", kleur: "text-green-700" },
};

const UITZET_VRAAG = "De klant blijft staan met zijn historie, maar wordt niet meer gesynchroniseerd en niet opnieuw automatisch toegevoegd.";

export function GoogleAccountsSectie({ openMccKeuze, automatischNaKoppelen = false }: { openMccKeuze: boolean; automatischNaKoppelen?: boolean }) {
  const [mccData, setMccData] = useState<MccData | null>(null);
  const [mccFout, setMccFout] = useState<string | null>(null);
  const [laden, setLaden] = useState(false);
  const [keuzeOpen, setKeuzeOpen] = useState(openMccKeuze);
  const [gekozenMcc, setGekozenMcc] = useState<string | null>(null);
  const [mccZoek, setMccZoek] = useState("");
  // Een MCC buiten de eerste 100 die Google teruggaf: intypen (de server toetst het bij Google).
  const [handmatig, setHandmatig] = useState(false);
  const [handId, setHandId] = useState("");
  const [mccBezig, setMccBezig] = useState(false);
  const [nietBereikbaar, setNietBereikbaar] = useState<{ clientId: string; naam: string }[] | null>(null);
  const [mccMelding, setMccMelding] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<AccountRegel[] | null>(null);
  const [accountsFout, setAccountsFout] = useState<string | null>(null);
  const [keuzes, setKeuzes] = useState<Record<string, Keuze>>({});
  const [zoek, setZoek] = useState("");
  const [alleenNieuw, setAlleenNieuw] = useState(false);
  const [opslaanBezig, setOpslaanBezig] = useState(false);
  const [resultaten, setResultaten] = useState<Record<string, KeuzeResultaat>>({});
  const [samenvatting, setSamenvatting] = useState<string | null>(null);
  const [nieuweKlanten, setNieuweKlanten] = useState<{ clientId: string; naam: string }[]>([]);
  // De eerste sync die de server zelf op de achtergrond startte (lib/sync/eerste-sync.ts).
  const [eersteSync, setEersteSync] = useState<EersteSyncAntwoord>({ nu: [], nacht: [], redenen: [] });

  // Handmatig synchroniseren alleen voor een platformbeheerder (besluit eigenaar 10 december 2026; POST /api/sync
  // weigert de rest, lib/sync/sync-recht.ts). Een gebruiker krijgt de eerste sync van de server (planEersteSync)
  // of de nachtsync; de knoppen hieronder staan er voor hem niet.
  const { isPlatform: magSyncen } = useAccess();
  const [syncStand, setSyncStand] = useState<Record<string, SyncStand>>({});
  const [reeks, setReeks] = useState<{ i: number; n: number } | null>(null);
  const aanwezig = useRef(true);

  // Automatisch (8 december 2026): het laatste GESLAAGDE antwoord van POST automatisch, apart de melding van een
  // run die niets deed (te_vroeg, mcc_kiezen, ...): zo wist "Opnieuw zoeken" binnen de rem de vorige uitkomst niet.
  const [automatisch, setAutomatisch] = useState<AutomatischOk | null>(null);
  const [automatischMelding, setAutomatischMelding] = useState<{ reden: string; error?: string | null } | null>(null);
  const [automatischBezig, setAutomatischBezig] = useState(false);
  const [automatischFout, setAutomatischFout] = useState<string | null>(null);
  const [overzicht, setOverzicht] = useState<AutomatischOverzicht | null>(null);
  const [schakelBezig, setSchakelBezig] = useState<string | null>(null);
  // Eén keer per paginalading, en alleen als de pagina na de callback binnenkwam (automatischNaKoppelen).
  const automatischSlot = useRef(false);
  useEffect(() => {
    aanwezig.current = true;
    return () => { aanwezig.current = false; };
  }, []);

  // `behoud`: keuzes die blijven staan (na een gestopt opslaan de keuzes die niet verstuurd zijn).
  const laadAccounts = useCallback(async (behoud: Record<string, Keuze> = {}) => {
    setAccountsFout(null);
    try {
      const res = await fetch("/api/connections/google-ads/accounts");
      const data = await leesJson(res);
      if (!res.ok) throw new Error(foutTekst(res, data));
      setAccounts((data.accounts as AccountRegel[]) ?? []);
      setKeuzes(behoud);
    } catch (e) {
      setAccounts(null);
      setAccountsFout(e instanceof Error ? e.message : "Accounts laden mislukt");
    }
  }, []);

  const laadOverzicht = useCallback(async () => {
    try {
      const res = await fetch("/api/connections/google-ads/automatisch");
      if (!res.ok) return;
      setOverzicht((await leesJson(res)) as unknown as AutomatischOverzicht);
    } catch {
      // Alleen weergave: zonder overzicht staan de lijsten er niet.
    }
  }, []);

  const laad = useCallback(async () => {
    setLaden(true);
    setMccFout(null);
    try {
      const res = await fetch("/api/connections/google-ads/mcc");
      const data = await leesJson(res);
      if (!res.ok) throw new Error(foutTekst(res, data));
      setMccData(data as unknown as MccData);
      await laadAccounts();
      await laadOverzicht();
    } catch (e) {
      setMccData(null);
      // Ook de accountlijst weg: anders blijven verouderde keuzes en een klikbare Opslaan staan.
      setAccounts(null);
      setMccFout(e instanceof Error ? e.message : "MCC laden mislukt");
    } finally {
      setLaden(false);
    }
  }, [laadAccounts, laadOverzicht]);

  useEffect(() => { void laad(); }, [laad]);

  // ── Stap 1: MCC ──────────────────────────────────────────────────────────
  const mccNietInLijst = !!mccData?.mcc && mccData.mccInLijst === false;
  // Afgekapt: een MCC kan buiten de bekeken 100 vallen, dus ook zonder managers valt er te kiezen (intypen).
  const kanKiezen = !!mccData && (mccData.managers.length > 0 || mccData.afgekapt);
  const toonKeuzelijst = !!mccData && (kanKiezen || mccNietInLijst) && (keuzeOpen || mccNietInLijst);
  const voorkeuze = mccData ? (mccData.mcc ?? (mccData.managers.length === 1 ? mccData.managers[0].customerId : "")) : "";
  const gekozen = handmatig ? handId.replace(/\D/g, "") : (gekozenMcc ?? voorkeuze);
  const managersGefilterd = useMemo(
    () => (mccData?.managers ?? []).filter((m) => pastBijZoek(m.naam, m.customerId, mccZoek)),
    [mccData, mccZoek]);
  const mccNaam = (id: string | null) => {
    if (!id) return "geen MCC";
    const m = mccData?.managers.find((x) => x.customerId === id);
    return m ? `${m.naam} (${googleIdMetStreepjes(id)})` : googleIdMetStreepjes(id);
  };

  async function slaMccOp(bevestig: boolean) {
    setMccBezig(true);
    setMccMelding(null);
    try {
      const res = await fetch("/api/connections/google-ads/mcc", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mcc: gekozen || null, bevestig }),
      });
      const data = await leesJson(res);
      if (res.status === 409 && Array.isArray(data.nietBereikbaar)) {
        setNietBereikbaar(data.nietBereikbaar as { clientId: string; naam: string }[]);
        return;
      }
      if (!res.ok) throw new Error(foutTekst(res, data));
      setNietBereikbaar(null);
      setKeuzeOpen(false);
      setGekozenMcc(null);
      setHandmatig(false);
      setHandId("");
      await laad();
      // Na een geslaagde MCC-keuze de actieve accounts onder het nieuwe MCC automatisch toevoegen.
      void voerAutomatischUit("mcc_gewijzigd");
    } catch (e) {
      setMccMelding(e instanceof Error ? e.message : "Opslaan mislukt");
    } finally {
      setMccBezig(false);
    }
  }

  // ── Stap 2: accounts ─────────────────────────────────────────────────────
  // Standaard Overslaan, ook bij klant_zonder_account: bewuste afwijking van de spec
  // (docs/google-accountkeuze.md, afwijkingen punt 7): koppelen gebeurt alleen op een keuze.
  const keuzeVan = (a: AccountRegel): Keuze => keuzes[a.customerId] ?? "overslaan";
  // Wat al in "Niet actief" of "Overgeslagen" staat, staat niet nog eens hier (inStapTwee): anders nam "Alle nieuwe
  // accounts toevoegen" precies de accounts mee die bewust niet zijn toegevoegd.
  const zichtbaar = useMemo(() => (accounts ?? []).filter((a) =>
    inStapTwee(a) && (!alleenNieuw || a.stand === "nieuw") && pastBijZoek(a.naam, a.customerId, zoek)), [accounts, zoek, alleenNieuw]);
  // Een gesloten account kan geen klant worden (verwerkAccountKeuzes: "gesloten"), dus ook niet in bulk.
  const nieuwZichtbaar = zichtbaar.filter((a) => a.stand === "nieuw" && !isGeslotenStatus(a.status));
  const gewijzigd = (accounts ?? []).filter((a) => inStapTwee(a) && keuzeVan(a) !== "overslaan" && !isGeslotenStatus(a.status)
    && (a.stand === "nieuw" || a.stand === "klant_zonder_account"));

  function alleNieuweToevoegen() {
    const n = nieuwZichtbaar.length;
    if (n === 0) return;
    const vraag = `${n} account${n === 1 ? "" : "s"} als klant van je bureau toevoegen?\n\nEen toegevoegd account kan een ander bureau daarna niet meer toevoegen; losmaken gaat alleen via support.`;
    if (typeof window !== "undefined" && !window.confirm(vraag)) return;
    setKeuzes((oud) => ({ ...oud, ...Object.fromEntries(nieuwZichtbaar.map((a) => [a.customerId, "nieuw" as Keuze])) }));
  }

  async function slaAccountsOp() {
    const lijst = gewijzigd.map((a) => ({ customerId: a.customerId, actie: keuzeVan(a) }));
    if (lijst.length === 0) return;
    setOpslaanBezig(true);
    setSamenvatting(null);
    const alle: KeuzeResultaat[] = [];
    const automatisch: EersteSyncAntwoord = { nu: [], nacht: [], redenen: [] };
    let verstuurd = 0;
    let stop: { fout: string; nietVerstuurd: number } | null = null;
    try {
      for (let i = 0; i < lijst.length; i += BLOK) {
        const res = await fetch("/api/connections/google-ads/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keuzes: lijst.slice(i, i + BLOK) }),
        });
        const data = await leesJson(res);
        if (!res.ok) throw new Error(foutTekst(res, data));
        alle.push(...((data.resultaten as KeuzeResultaat[]) ?? []));
        const es = leesEersteSync(data.eersteSync);
        automatisch.nu.push(...es.nu);
        automatisch.nacht.push(...es.nacht);
        automatisch.redenen.push(...es.redenen);
        verstuurd = Math.min(lijst.length, i + BLOK);
      }
    } catch (e) {
      stop = { fout: e instanceof Error ? e.message : "onbekende fout", nietVerstuurd: lijst.length - verstuurd };
    }
    const toegevoegd = alle.filter((r) => r.uitkomst === "toegevoegd").length;
    const gekoppeld = alle.filter((r) => r.uitkomst === "gekoppeld").length;
    const mislukt = alle.filter((r) => !["toegevoegd", "gekoppeld", "al_gekoppeld", "overgeslagen"].includes(r.uitkomst)).length;
    setResultaten((oud) => ({ ...oud, ...Object.fromEntries(alle.map((r) => [r.customerId, r])) }));
    setSamenvatting(opslaanSamenvatting({ toegevoegd, gekoppeld, mislukt }, stop));
    if (automatisch.nu.length > 0 || automatisch.nacht.length > 0) {
      setEersteSync((oud) => ({
        nu: [...new Set([...oud.nu, ...automatisch.nu])],
        nacht: [...new Set([...oud.nacht, ...automatisch.nacht])],
        redenen: [...new Set([...oud.redenen, ...automatisch.redenen])],
      }));
    }
    const nieuw = alle
      .filter((r) => (r.uitkomst === "toegevoegd" || r.uitkomst === "gekoppeld") && r.clientId)
      .map((r) => ({ clientId: r.clientId!, naam: r.naam ?? r.clientId! }));
    if (nieuw.length > 0) {
      setNieuweKlanten((oud) => [...oud.filter((k) => !nieuw.some((x) => x.clientId === k.clientId)), ...nieuw]);
      // De navigatie leest `accounts` (GET /api/klanten): na een geforceerde herlading staan de nieuwe
      // klanten in de zijbalk, de kiezers en onder Klanten. forceer start altijd een nieuw verzoek,
      // dus een lading van vóór de insert wordt niet hergebruikt (lib/clients.ts).
      void laadKlanten({ forceer: true });
    }
    setOpslaanBezig(false);
    // Wat niet verstuurd is, blijft gekozen: de gebruiker hoeft het niet opnieuw aan te vinken.
    await laadAccounts(Object.fromEntries(lijst.slice(verstuurd).map((k) => [k.customerId, k.actie])));
  }

  // De nieuwe klanten waarvoor de server geen eerste sync plande (niet nu, niet in de nacht).
  const gepland = new Set([...eersteSync.nu, ...eersteSync.nacht]);
  const zelfTeSyncenLijst = magSyncen ? nieuweKlanten.filter((k) => !gepland.has(k.clientId)) : [];

  // ── Stap 3: synchroniseren ───────────────────────────────────────────────
  /** Geeft true als het dagquotum van Google op is (429, lib/sync/quotum.ts): dan heeft de rest geen zin. */
  async function synchroniseer(clientId: string): Promise<boolean> {
    setSyncStand((s) => ({ ...s, [clientId]: { soort: "bezig" } }));
    let uitkomst: SyncKnopUitkomst;
    let quotumOp = false;
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId }),
      });
      const body = await leesJson(res);
      // Ook een partial die het quotum halverwege raakte (200 met quotumMelding) stopt de reeks.
      quotumOp = quotumStoptReeks(res.status, body);
      uitkomst = syncKnopUitkomst(res.ok, body);
    } catch (e) {
      uitkomst = { soort: "mislukt", tekst: e instanceof Error ? e.message : "Sync mislukt" };
    }
    if (uitkomst.soort !== "mislukt") vergeetBronnen(`${clientId}|`);
    if (aanwezig.current) setSyncStand((s) => ({ ...s, [clientId]: uitkomst }));
    return quotumOp;
  }

  async function synchroniseerAlle() {
    // Alleen de klanten die de server NIET zelf inplande (een oudere server). Niet die van `nu` (dubbel
    // werk) en ook niet die van `nacht`: die stelde de server juist uit om de Google-quota te sparen, en
    // een reeks van tien handmatige syncs zou die quota alsnog opmaken (review 8 december 2026).
    const lijst = zelfTeSyncenLijst.slice(0, MAX_SYNC_ALLE);
    for (let i = 0; i < lijst.length; i++) {
      // Na elkaar, nooit parallel. Verlaat de gebruiker de pagina, dan stopt de reeks: wat niet liep,
      // gaat mee in de dagelijkse synchronisatie. Is het dagquotum van Google op, dan ook: de volgende
      // zou dezelfde 429 krijgen.
      if (!aanwezig.current) return;
      setReeks({ i: i + 1, n: lijst.length });
      if (await synchroniseer(lijst[i].clientId)) break;
    }
    if (aanwezig.current) setReeks(null);
  }

  const syncBezig = Object.values(syncStand).some((s) => s.soort === "bezig");
  const zelfTeSyncen = zelfTeSyncenLijst.length;
  const eersteSyncMelding = eersteSyncTekst(eersteSync.nu.length, eersteSync.nacht.length, eersteSync.redenen);

  // ── Automatisch ──────────────────────────────────────────────────────────
  async function voerAutomatischUit(aanleiding: "koppelen" | "mcc_gewijzigd" | "handmatig") {
    setAutomatischBezig(true);
    setAutomatischFout(null);
    let antwoord: AutomatischAntwoord | null = null;
    try {
      const res = await fetch("/api/connections/google-ads/automatisch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aanleiding }),
      });
      const data = await leesJson(res);
      if (!res.ok) throw new Error(foutTekst(res, data));
      antwoord = data as unknown as AutomatischAntwoord;
    } catch (e) {
      antwoord = null;
      if (aanwezig.current) setAutomatischFout(e instanceof Error ? e.message : "Automatisch toevoegen mislukt");
    }
    if (!aanwezig.current) return;
    setAutomatischBezig(false);
    if (!antwoord) return;
    // Een geslaagde run vervangt de vorige uitkomst; een run die niets deed (te_vroeg, ...) is alleen een melding.
    if (antwoord.ok) { setAutomatisch(antwoord); setAutomatischMelding(null); }
    else setAutomatischMelding({ reden: antwoord.reden, error: antwoord.error ?? null });
    // De navigatie leest accounts: na een geforceerde herlading staan de nieuwe klanten in de zijbalk.
    if (antwoord.ok && antwoord.toegevoegd.length > 0) void laadKlanten({ forceer: true });
    // Een MCC staat (eventueel net automatisch gekozen): de keuzelijst dicht. Moet er gekozen worden: open.
    if (antwoord.ok && antwoord.mcc) setKeuzeOpen(false);
    if (!antwoord.ok && antwoord.reden === "mcc_kiezen") setKeuzeOpen(true);
    // De eerste sync van de toegevoegde klanten plande de server al (planEersteSync); AutomatischMeldingen zegt wat.
    await laad();
  }

  // Na de callback (google_mcc automatisch/behouden/geen/onbekend) één keer per paginalading, na de eerste lading.
  useEffect(() => {
    if (!automatischNaKoppelen || automatischSlot.current || !mccData) return;
    automatischSlot.current = true;
    void voerAutomatischUit("koppelen");
  }, [automatischNaKoppelen, mccData]);

  /** Eén keuze voor één account (uitzetten, weer aanzetten, niet automatisch toevoegen, toch toevoegen). */
  async function schakel(customerId: string, actie: "uitzetten" | "aanzetten" | "overslaan" | "nieuw") {
    if (actie === "uitzetten" && typeof window !== "undefined" && !window.confirm(UITZET_VRAAG)) return;
    setSchakelBezig(customerId);
    try {
      const res = await fetch("/api/connections/google-ads/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keuzes: [{ customerId, actie }] }),
      });
      const data = await leesJson(res);
      if (!res.ok) throw new Error(foutTekst(res, data));
      const r = ((data.resultaten as KeuzeResultaat[]) ?? [])[0];
      if (r) setResultaten((oud) => ({ ...oud, [customerId]: r }));
      if (r?.uitkomst === "toegevoegd") {
        void laadKlanten({ forceer: true });
        // "Toch toevoegen": de server plande de eerste sync (planEersteSync); stap 3 zegt wat er loopt.
        const es = leesEersteSync(data.eersteSync);
        if (r.clientId) setNieuweKlanten((oud) => [...oud.filter((k) => k.clientId !== r.clientId), { clientId: r.clientId!, naam: r.naam ?? r.clientId! }]);
        if (es.nu.length > 0 || es.nacht.length > 0) {
          setEersteSync((oud) => ({
            nu: [...new Set([...oud.nu, ...es.nu])], nacht: [...new Set([...oud.nacht, ...es.nacht])], redenen: [...new Set([...oud.redenen, ...es.redenen])],
          }));
        }
      }
    } catch (e) {
      setResultaten((oud) => ({ ...oud, [customerId]: { customerId, uitkomst: "fout", melding: e instanceof Error ? e.message : "Opslaan mislukt" } }));
    } finally {
      setSchakelBezig(null);
    }
    await laad();
  }

  const nietActief = (accounts ?? []).filter((a) => a.stand === "nieuw" && a.geheugen?.stand === "niet_actief");
  const overgeslagenLijst = (accounts ?? []).filter((a) => a.stand === "nieuw" && a.geheugen?.stand === "overgeslagen");
  const gemarkeerd = overzicht?.gemarkeerd ?? [];
  const mccRegel = mccData
    ? mccRegelTekst({
      mcc: mccData.mcc, mccNaam: mccNaam(mccData.mcc), keuzeTekst: mccKeuzeTekst(mccData.keuze?.bron, mccData.keuze?.reden),
      managers: mccData.managers.length, keuzelijstOpen: toonKeuzelijst,
    })
    : "";

  return (
    <div id="google-accounts" className="bg-card rounded-xl border border-border p-4 sm:p-6 shadow-sm scroll-mt-4">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-brand-blue-ink text-title">
            Google Ads-accounts
            <Uitleg label="Uitleg bij Google Ads-accounts" className="ml-1.5 align-middle">
              Na het koppelen kiest Ctrl PPC je MCC en voegt het elk actief account (status actief, geen MCC of
              testaccount, kosten in de laatste 90 dagen) toe als klant van je bureau. Van een nieuwe klant haalt Ctrl
              PPC de cijfers de eerste keer meteen op de achtergrond op (een paar accounts per keer, de rest bij de
              dagelijkse synchronisatie), daarna elke dag ({DAGSYNC_UTC}). Elke dag, vlak daarvoor, komen ook nieuwe
              actieve accounts erbij; gesloten of verdwenen accounts worden gemarkeerd en niet meer gesynchroniseerd,
              met behoud van hun historie. Een account dat je uitzet of overslaat, voegen we niet opnieuw toe. Een
              klant in Ctrl PPC is precies één Google Ads-account: het klant-id wordt gads-&lt;klantnummer&gt;.
              Automatische analyses staan voor een nieuwe klant uit; aanzetten doet het platform, omdat het account dan
              meetelt in de prijs.
            </Uitleg>
          </h3>
        </div>
        <Button variant="outline" size="sm" onClick={() => void laad()} disabled={laden} className="w-full sm:w-auto">
          {laden ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Vernieuwen
        </Button>
      </div>

      {mccFout && <p className="mt-2 px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{mccFout}</p>}

      {/* Automatisch: welk MCC, wat er is toegevoegd, en de lijsten met wat niet */}
      {mccData && (
        <div className="mt-3 rounded-lg border border-border p-3 space-y-2 text-sm" data-automatisch>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 font-semibold text-brand-gray">Automatisch</span>
            <Button size="sm" variant="outline" onClick={() => void voerAutomatischUit("handmatig")} disabled={automatischBezig || syncBezig || reeks !== null} className="w-full sm:w-auto">
              {automatischBezig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Opnieuw zoeken
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words">{mccRegel}</span>
            {!toonKeuzelijst && kanKiezen && (
              <Button size="sm" variant="outline" onClick={() => setKeuzeOpen(true)} className="w-full sm:w-auto">{mccData.mcc ? "Wijzig" : "MCC kiezen"}</Button>
            )}
          </div>
          {mccData.keuze?.reden === "meeste_klanten" && (mccData.andereTopMccs ?? 0) > 0 && (
            <p className="text-xs text-muted-foreground">
              Je Google-login ziet nog {mccData.andereTopMccs} {mccData.andereTopMccs === 1 ? "ander MCC" : "andere MCC's"}; de accounts daaronder zijn niet toegevoegd.
            </p>
          )}
          <AutomatischMeldingen
            antwoord={automatisch} melding={automatischMelding} stand={overzicht?.stand ?? null} geheugen={overzicht ? overzicht.geheugen : null}
            mccNaam={mccData.mcc ? mccNaam(mccData.mcc) : null} bezig={automatischBezig}
          />
          {automatischFout && <p className="text-xs text-red-700">{automatischFout}</p>}

          {nietActief.length > 0 && (
            <AutomatischLijst titel={`Niet actief, niet toegevoegd (${nietActief.length})`} open={nietActief.length <= 5}>
              {nietActief.map((a) => (
                <LijstRegel key={a.customerId} naam={a.naam} id={a.customerId} reden={nietActiefReden(a.geheugen?.reden, a.status)}
                  knop={a.geheugen?.reden === "gesloten" || isGeslotenStatus(a.status) ? null : "Toch toevoegen"}
                  bezig={schakelBezig === a.customerId} onKnop={() => void schakel(a.customerId, "nieuw")} resultaat={resultaten[a.customerId] ?? null} />
              ))}
            </AutomatischLijst>
          )}
          {overgeslagenLijst.length > 0 && (
            <AutomatischLijst titel={`Overgeslagen (${overgeslagenLijst.length})`} open={overgeslagenLijst.length <= 5}>
              {overgeslagenLijst.map((a) => (
                <LijstRegel key={a.customerId} naam={a.naam} id={a.customerId} reden={overgeslagenReden(a.geheugen?.bron ?? "automatisch", a.geheugen?.reden)}
                  knop={isGeslotenStatus(a.status) ? null : "Toch toevoegen"}
                  bezig={schakelBezig === a.customerId} onKnop={() => void schakel(a.customerId, "nieuw")} resultaat={resultaten[a.customerId] ?? null} />
              ))}
            </AutomatischLijst>
          )}
          {gemarkeerd.length > 0 && (
            <AutomatischLijst titel={`Gemarkeerd, niet meer gesynchroniseerd (${gemarkeerd.length})`} open={gemarkeerd.length <= 5}>
              {gemarkeerd.map((g) => (
                <LijstRegel key={g.customerId} naam={g.naam} id={g.customerId} reden={gemarkeerdReden(g.stand)}
                  knop={g.stand === "uitgezet" ? "Weer aanzetten" : null}
                  bezig={schakelBezig === g.customerId} onKnop={() => void schakel(g.customerId, "aanzetten")} resultaat={resultaten[g.customerId] ?? null} />
              ))}
            </AutomatischLijst>
          )}
        </div>
      )}

      {/* Stap 1: MCC */}
      {mccData && (
        <div className="mt-3 space-y-2 text-sm">
          {/* Het MCC zelf staat in het blok Automatisch hierboven (mccRegelTekst, met Wijzig / MCC kiezen). */}
          {mccNietInLijst && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>Dit MCC staat niet in de lijst die Google voor deze login teruggeeft; de synchronisatie kan daardoor mislukken. Kies opnieuw, of koppel opnieuw met de Google-login van dit MCC.</span>
            </p>
          )}

          {toonKeuzelijst && (
            <fieldset className="rounded-lg border border-border p-3 space-y-2">
              <legend className="px-1 text-xs font-semibold text-brand-gray">Kies je MCC</legend>
              {zoekveldNodig(mccData.managers.length) && (
                <label className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5">
                  <Search className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                  <input className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Zoek op naam of id" value={mccZoek} onChange={(e) => setMccZoek(e.target.value)} />
                </label>
              )}
              {managersGefilterd.map((m) => (
                <label key={m.customerId} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="google-mcc" className="mt-1 shrink-0" checked={!handmatig && gekozen === m.customerId} onChange={() => { setHandmatig(false); setGekozenMcc(m.customerId); }} />
                  <span className="min-w-0 break-words">{m.naam} <span className="font-mono text-xs text-muted-foreground">({googleIdMetStreepjes(m.customerId)})</span></span>
                </label>
              ))}
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="google-mcc" className="mt-1 shrink-0" checked={!handmatig && gekozen === ""} onChange={() => { setHandmatig(false); setGekozenMcc(""); }} />
                <span className="min-w-0">Geen MCC (alleen rechtstreeks toegankelijke accounts)</span>
              </label>
              {mccData.afgekapt && (
                <div className="space-y-1">
                  <label className="flex items-start gap-2 text-sm">
                    <input type="radio" name="google-mcc" className="mt-1 shrink-0" checked={handmatig} onChange={() => setHandmatig(true)} />
                    <span className="min-w-0">Een ander MCC-id (staat niet in deze lijst van 100)</span>
                  </label>
                  {handmatig && (
                    <input
                      className="block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-mono"
                      inputMode="numeric" placeholder="123-456-7890" aria-label="MCC-id"
                      value={handId} onChange={(e) => setHandId(e.target.value)}
                    />
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" onClick={() => void slaMccOp(false)} disabled={mccBezig || (handmatig && !/^\d{10}$/.test(gekozen))} className="w-full sm:w-auto">
                  {mccBezig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Opslaan
                </Button>
                {keuzeOpen && !mccNietInLijst && (
                  <Button size="sm" variant="outline" onClick={() => { setKeuzeOpen(false); setNietBereikbaar(null); setGekozenMcc(null); }} disabled={mccBezig} className="w-full sm:w-auto">
                    Annuleren
                  </Button>
                )}
              </div>
              {nietBereikbaar && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-2">
                  <p>Deze klanten vallen niet onder {mccNaam(gekozen || null)}; de synchronisatie van deze klanten gaat dan elke nacht mis:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {nietBereikbaar.slice(0, 50).map((k) => <li key={k.clientId} className="break-words">{k.naam} <span className="font-mono">({k.clientId})</span></li>)}
                    {nietBereikbaar.length > 50 && <li>en nog {nietBereikbaar.length - 50}</li>}
                  </ul>
                  <Button size="sm" variant="outline" onClick={() => void slaMccOp(true)} disabled={mccBezig} className="w-full sm:w-auto">Toch opslaan</Button>
                </div>
              )}
              {mccMelding && <p className="text-xs text-red-700">{mccMelding}</p>}
            </fieldset>
          )}

          {(mccData.afgekapt || mccData.overgeslagen > 0 || (mccData.gesloten ?? 0) > 0) && (
            <p className="text-micro text-muted-foreground">
              {mccData.afgekapt ? "Google gaf meer dan 100 accounts; alleen de eerste 100 zijn bekeken. Staat je MCC er niet bij, typ dan het id in bij MCC kiezen. " : ""}
              {mccData.overgeslagen > 0 ? `${mccData.overgeslagen} account${mccData.overgeslagen === 1 ? "" : "s"} kon${mccData.overgeslagen === 1 ? "" : "den"} niet gelezen worden. ` : ""}
              {(mccData.gesloten ?? 0) > 0 ? `${mccData.gesloten} gesloten account${mccData.gesloten === 1 ? "" : "s"} overgeslagen.` : ""}
            </p>
          )}
        </div>
      )}

      {/* Stap 2: accounts */}
      {accountsFout && <p className="mt-3 px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">{accountsFout}</p>}
      {accounts && (
        <div className="mt-4 space-y-3">
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{legeAccountsTekst(mccData?.mcc ?? null, mccData?.managers.length ?? 0)}</p>
          ) : (
            <>
              {zoekveldNodig(accounts.length) && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex min-w-0 flex-1 basis-52 items-center gap-2 rounded-lg border border-border px-2 py-1.5">
                    <Search className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                    <input className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Zoek op naam of id" value={zoek} onChange={(e) => setZoek(e.target.value)} />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={alleenNieuw} onChange={(e) => setAlleenNieuw(e.target.checked)} />
                    Alleen nieuwe
                  </label>
                </div>
              )}
              {nieuwZichtbaar.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={alleNieuweToevoegen} disabled={opslaanBezig} className="w-full sm:w-auto">Alle nieuwe accounts toevoegen</Button>
                  <Button size="sm" variant="outline" onClick={() => setKeuzes({})} disabled={opslaanBezig} className="w-full sm:w-auto">Alles op overslaan</Button>
                </div>
              )}

              <ul className="space-y-2">
                {zichtbaar.map((a) => (
                  <AccountKaartje
                    key={a.customerId}
                    account={a}
                    keuze={keuzeVan(a)}
                    onKeuze={(k) => setKeuzes((oud) => ({ ...oud, [a.customerId]: k }))}
                    resultaat={resultaten[a.customerId] ?? null}
                    sync={a.klant ? syncStand[a.klant.clientId] ?? null : null}
                    onSync={magSyncen ? () => a.klant && void synchroniseer(a.klant.clientId) : undefined}
                    syncUit={syncBezig || reeks !== null}
                    onUitzetten={() => void schakel(a.customerId, "uitzetten")}
                    onNietAutomatisch={() => void schakel(a.customerId, "overslaan")}
                    schakelUit={schakelBezig !== null}
                  />
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => void slaAccountsOp()} disabled={opslaanBezig || gewijzigd.length === 0} className="w-full sm:w-auto">
                  {opslaanBezig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Opslaan ({gewijzigd.length} wijziging{gewijzigd.length === 1 ? "" : "en"})
                </Button>
                {samenvatting && <span className="text-xs text-brand-gray">{samenvatting}</span>}
              </div>
            </>
          )}
          <p className="text-micro text-muted-foreground">
            Eén klant is één Google Ads-account. Wil je twee accounts als één klant zien, maak dan na het toevoegen een
            groep (Instellingen, Klantgroepen).
          </p>
        </div>
      )}

      {/* Stap 3: eerste synchronisatie */}
      {nieuweKlanten.length > 0 && (
        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-brand-blue-ink space-y-2">
          {eersteSyncMelding && <p data-eerste-sync>{eersteSyncMelding}</p>}
          {zelfTeSyncen > 0 && <p>{syncBelofte(zelfTeSyncen, zelfTeSyncen <= MAX_SYNC_ALLE)}</p>}
          <p>
            Nieuwe klanten staan nu in de zijbalk en onder Klanten.
            <Uitleg label="Uitleg bij de zijbalk" className="ml-1 align-middle">
              Ze verschijnen bij iedereen van je bureau die alle klanten ziet. Een meekijker ziet een klant pas als een
              beheerder hem eraan koppelt.
            </Uitleg>
          </p>
          {zelfTeSyncen > 0 && zelfTeSyncen <= MAX_SYNC_ALLE && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void synchroniseerAlle()} disabled={syncBezig || reeks !== null} className="w-full sm:w-auto">
                {reeks ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
                Nu synchroniseren ({zelfTeSyncen === nieuweKlanten.length ? `alle ${zelfTeSyncen}` : `de andere ${zelfTeSyncen}`})
              </Button>
              {reeks && <span>{reeks.i} van {reeks.n}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AutomatischLijst({ titel, open, children }: { titel: string; open: boolean; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-border p-2" open={open}>
      <summary className="cursor-pointer text-xs font-semibold text-brand-gray">{titel}</summary>
      <ul className="mt-2 space-y-2">{children}</ul>
    </details>
  );
}

/**
 * De meldingen van het blok Automatisch. Puur (alleen props), zodat de weergave zonder browser te toetsen is
 * (lib/__google_accounts_sectie_weergave_test.ts). Zonder vers antwoord komt de samenvatting uit de opgeslagen
 * stand (na een herlading, of na een nachtrun).
 */
export function AutomatischMeldingen({ antwoord, melding, stand, geheugen, mccNaam, bezig }: {
  antwoord: AutomatischOk | null;
  melding: { reden: string; error?: string | null } | null;
  stand: OntdekStand | null;
  /** overzicht.geheugen; null zonder overzicht. */
  geheugen: boolean | null;
  mccNaam: string | null;
  bezig: boolean;
}) {
  const samenvatting = antwoord
    ? automatischSamenvatting({ ...antwoord, toegevoegd: antwoord.toegevoegd.length }, mccNaam)
    : standSamenvatting(stand, mccNaam);
  const verdacht = antwoord ? antwoord.verdachtVerdwenen : stand?.verdachtVerdwenen ?? 0;
  // geen_geheugen staat al hieronder als geheugen false is: niet twee keer.
  const fout = melding && !(melding.reden === "geen_geheugen" && geheugen === false) ? automatischFoutTekst(melding.reden, melding.error) : null;
  // De eerste sync die de server voor de toegevoegde klanten plande (planEersteSync); een oudere server zonder veld: niets.
  const es = antwoord ? leesEersteSync((antwoord as { eersteSync?: unknown }).eersteSync) : null;
  const eersteSync = es ? eersteSyncTekst(es.nu.length, es.nacht.length, es.redenen) : null;
  return (
    <>
      {bezig && <p className="text-xs text-muted-foreground">Bezig met zoeken naar actieve accounts…</p>}
      {samenvatting && <p className="text-xs text-brand-blue-ink" data-automatisch-samenvatting>{samenvatting}</p>}
      {verdacht > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700" data-verdacht-verdwenen>
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>
            {verdacht} van je klanten {verdacht === 1 ? "staat" : "staan"} niet in de lijst die Google nu geeft. Dat is te veel om
            zomaar te markeren; ze blijven gesynchroniseerd. Klopt het (bijvoorbeeld na een ander MCC), zet ze dan hieronder uit.
          </span>
        </p>
      )}
      {antwoord?.beperkt && <p className="text-xs text-amber-700" data-beperkt>{beperktTekst(antwoord.beperkt, antwoord.toegevoegd.length)}</p>}
      {eersteSync && <p className="text-xs text-brand-blue-ink" data-eerste-sync>{eersteSync}</p>}
      {fout && <p className={`text-xs ${fout.let_op ? "text-amber-700" : "text-muted-foreground"}`} data-automatisch-melding>{fout.tekst}</p>}
      {geheugen === false && !antwoord?.beperkt && (
        <p className="text-xs text-amber-700">{automatischFoutTekst("geen_geheugen").tekst}</p>
      )}
    </>
  );
}

export function LijstRegel({ naam, id, reden, knop, bezig, onKnop, resultaat }: {
  naam: string; id: string; reden: string; knop: string | null; bezig: boolean; onKnop: () => void; resultaat: KeuzeResultaat | null;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="min-w-0 flex-1 basis-40 break-words">
        <span className="font-semibold text-brand-blue-ink">{naam}</span>{" "}
        <span className="font-mono text-muted-foreground">({googleIdMetStreepjes(id)})</span>
        <span className="text-muted-foreground">: {reden}</span>
      </span>
      {knop && (
        <Button size="sm" variant="outline" onClick={onKnop} disabled={bezig} className="w-full sm:w-auto">
          {bezig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          {knop}
        </Button>
      )}
      {resultaat && <span className={`basis-full ${UITKOMST_TEKST[resultaat.uitkomst].kleur}`}>{UITKOMST_TEKST[resultaat.uitkomst].tekst}{resultaat.melding && resultaat.uitkomst === "fout" ? `: ${resultaat.melding}` : ""}</span>}
    </li>
  );
}

export function AccountKaartje({ account: a, keuze, onKeuze, resultaat, sync, onSync, syncUit, onUitzetten, onNietAutomatisch, schakelUit = false }: {
  account: AccountRegel;
  keuze: Keuze;
  onKeuze: (k: Keuze) => void;
  resultaat: KeuzeResultaat | null;
  sync: SyncStand | null;
  /** Zonder: geen knop "Nu synchroniseren" (alleen een platformbeheerder synchroniseert met de hand). */
  onSync?: () => void;
  syncUit: boolean;
  /** Een eigen klant uitzetten (met bevestiging in de sectie). */
  onUitzetten?: () => void;
  /** Een nieuw account niet automatisch toevoegen. */
  onNietAutomatisch?: () => void;
  schakelUit?: boolean;
}) {
  const statusKleur = a.status === "ENABLED" ? "text-green-700 bg-green-50" : "text-muted-foreground bg-muted";
  const gesloten = isGeslotenStatus(a.status);
  return (
    <li className="rounded-lg border border-border p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-brand-blue-ink">{a.naam}</span>
        <span className={`rounded px-1.5 py-0.5 text-micro font-semibold ${statusKleur}`}>{googleStatusLabel(a.status)}</span>
        {a.isTestaccount && <span className="rounded px-1.5 py-0.5 text-micro font-semibold text-amber-700 bg-amber-50">test</span>}
      </div>
      <p className="text-xs text-muted-foreground break-words">
        <span className="font-mono">{googleIdMetStreepjes(a.customerId)}</span>
        {a.valuta ? ` · ${a.valuta}` : ""}
        {a.tijdzone ? ` · ${a.tijdzone}` : ""}
      </p>

      {a.stand === "gekoppeld" && a.klant && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex min-w-0 items-center gap-1 text-green-700">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span className="min-w-0 break-words">Klant: <Link href={`/client/${encodeURIComponent(a.klant.clientId)}`} className="underline">{a.klant.naam}</Link></span>
          </span>
          {onSync && (
            <Button size="sm" variant="outline" onClick={onSync} disabled={syncUit} className="w-full sm:w-auto">
              {sync?.soort === "bezig" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
              Nu synchroniseren
            </Button>
          )}
          {sync && sync.soort !== "bezig" && (
            <span className={sync.soort === "gelukt" ? "text-green-700" : sync.soort === "deels" ? "text-amber-700" : "text-red-700"}>
              {sync.soort === "gelukt" ? "Gesynchroniseerd: " : sync.soort === "deels" ? "Deels gesynchroniseerd: " : "Mislukt: "}{sync.tekst}
            </span>
          )}
          {a.geheugen?.stand === "uitgezet"
            ? <span className="text-muted-foreground" data-uitgezet>Uitgezet: niet in de synchronisatie</span>
            : onUitzetten && (
              <Button size="sm" variant="outline" onClick={onUitzetten} disabled={schakelUit} className="w-full sm:w-auto">Uitzetten</Button>
            )}
        </div>
      )}
      {a.stand === "ander_bureau" && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>Dit account is in Ctrl PPC al aan een ander bureau gekoppeld. Neem contact op met support om het te verplaatsen.</span>
        </p>
      )}
      {a.stand === "conflict" && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>De klant voor dit account bestaat al met een ander account; neem contact op met support.</span>
        </p>
      )}
      {(a.stand === "nieuw" || a.stand === "klant_zonder_account") && gesloten && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-gesloten>
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>{UITKOMST_TEKST.gesloten.tekst}</span>
        </p>
      )}
      {(a.stand === "nieuw" || a.stand === "klant_zonder_account") && !gesloten && (
        <select
          className="block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
          value={keuze}
          onChange={(e) => onKeuze(e.target.value as Keuze)}
          aria-label={`Keuze voor ${a.naam}`}
        >
          <option value="overslaan">Overslaan</option>
          {a.stand === "nieuw"
            ? <option value="nieuw">Toevoegen als nieuwe klant</option>
            : <option value="bestaand">Koppelen aan bestaande klant {a.klant?.naam ?? ""}</option>}
        </select>
      )}
      {a.stand === "nieuw" && !gesloten && onNietAutomatisch && a.geheugen?.stand !== "overgeslagen" && (
        <Button size="sm" variant="outline" onClick={onNietAutomatisch} disabled={schakelUit} className="w-full sm:w-auto">Niet automatisch toevoegen</Button>
      )}
      {resultaat && resultaat.uitkomst !== "overgeslagen" && (
        <p className={`flex items-start gap-1.5 text-xs ${UITKOMST_TEKST[resultaat.uitkomst].kleur}`}>
          {resultaat.uitkomst === "fout" ? <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : null}
          <span>{UITKOMST_TEKST[resultaat.uitkomst].tekst}{resultaat.naam && resultaat.uitkomst !== "fout" ? `: ${resultaat.naam}` : ""}</span>
        </p>
      )}
    </li>
  );
}
