// De wachtrij in het geheugen, voor de simulatie en de werkertest. Zelfde contract als de Supabase-uitvoering
// (WachtrijDb in lib/scheduler/wachtrij-db.ts) en dezelfde regels (lib/scheduler/wachtrij-kern.ts). Eén claim is
// ondeelbaar zoals claim_analyse onder zijn rijlock; met `zonderLock` leest hij eerst, wacht hij een tik en schrijft
// hij dan pas (de fout die de lock voorkomt), zodat de simulatie laat zien dat zijn eis die fout ook vangt.

import { randomUUID } from "node:crypto";
import {
  LEASE_S, MAX_PLAFOND, VUL_INTERVAL_MS, bureauSleutel, halveer, kiesKandidaat, naVerlopenLease, nieuweCapaciteit, verhoogNaAfronding,
  type BudgetMomentopname, type Capaciteit, type VulActie, type WachtrijItem,
} from "./wachtrij-kern";
import type { Afronding, Beschikbaarheid, WachtrijDb } from "./wachtrij-db";

export interface GeheugenOpties {
  plafond?: number;
  /** Staat het afrondingsteken (section full) er voor deze rij, geschreven na de claim? */
  heeftAfronding?: (item: WachtrijItem) => boolean;
  /** Gooit de claim zonder lock (alleen om te laten zien dat de eis de fout vangt). */
  zonderLock?: boolean;
  /** Bij elke claim: lopend na de claim, plafond en effectief (voor de eis "nooit boven het plafond"). */
  bijClaim?: (lopend: number, grens: number, item: WachtrijItem) => void;
}

export class GeheugenWachtrij implements WachtrijDb {
  rijenLijst: WachtrijItem[] = [];
  cap: Capaciteit;
  handmatig = 0;
  /** Klanten met een run buiten de wachtrij (de knop, het oude pad): geen claim voor die klant. */
  handmatigKlanten = new Set<string>();
  stand: Beschikbaarheid = "ja";
  private afgerondTokens = new Map<string, string>();
  claims = 0;
  dubbeleAfrondingen = 0;
  private teller = 0;
  constructor(private opties: GeheugenOpties = {}) {
    this.cap = nieuweCapaciteit(opties.plafond ?? 8);
  }

  async beschikbaarheid() { return this.stand; }

  private sluitVerlopenAf(nuMs: number): void {
    for (const r of this.rijenLijst) {
      if (r.status !== "loopt" || r.lease_tot === null || r.lease_tot >= nuMs) continue;
      const u = naVerlopenLease(r, this.opties.heeftAfronding?.(r) ?? false, nuMs);
      Object.assign(r, {
        status: u.status, niet_voor: u.niet_voor, pogingen_nacht: u.pogingen_nacht, storingen_nacht: u.storingen_nacht,
        nachten_mislukt: u.nachten_mislukt, laatste_code: u.code, laatste_fout: u.fout, reden: u.reden, claim_token: null, lease_tot: null, updated_at: nuMs,
      });
    }
  }

  private neem(item: WachtrijItem, lopend: number, nuMs: number): WachtrijItem {
    item.status = "loopt";
    item.claim_token = randomUUID();
    item.job_id = randomUUID();
    item.geclaimd_op = nuMs;
    item.lease_tot = nuMs + LEASE_S * 1000;
    item.meting = { ...(item.meting ?? {}), gelijktijdig_bij_start: lopend + 1 };
    item.updated_at = nuMs;
    this.claims += 1;
    const naClaim = this.rijenLijst.filter((r) => r.status === "loopt").length + this.handmatig;
    this.opties.bijClaim?.(naClaim, Math.min(this.cap.plafond, this.cap.effectief), item);
    return { ...item, meting: item.meting ? { ...item.meting } : null };
  }

  async claim(_werker: string, nuMs: number): Promise<WachtrijItem | null> {
    this.sluitVerlopenAf(nuMs);
    const keuze = kiesKandidaat(this.rijenLijst, this.cap, this.handmatig, nuMs, this.handmatigKlanten);
    if (!("item" in keuze)) return null;
    if (this.opties.zonderLock) {
      // Het plafond lezen, een tik wachten (een tweede claim leest intussen hetzelfde aantal lopend), dan een rij nemen
      // zonder het plafond opnieuw te tellen: precies wat de rijlock op analyse_capaciteit voorkomt. Een rij die
      // intussen weg is, wordt overgeslagen (zoals `for update skip locked`).
      await new Promise((r) => setImmediate(r));
      const zonderPlafond = kiesKandidaat(this.rijenLijst, { ...this.cap, plafond: MAX_PLAFOND, effectief: MAX_PLAFOND }, this.handmatig, nuMs, this.handmatigKlanten);
      return "item" in zonderPlafond ? this.neem(zonderPlafond.item, keuze.lopend, nuMs) : null;
    }
    return this.neem(keuze.item, keuze.lopend, nuMs);
  }

  async rondAf(id: string, token: string, a: Afronding, nuMs: number): Promise<boolean> {
    const r = this.rijenLijst.find((x) => x.id === id);
    if (!r || r.status !== "loopt" || r.claim_token !== token) {
      // Idempotent zoals rond_analyse_af: dezelfde afronding nog eens (verloren antwoord) geeft true en verandert niets.
      if (r && r.status !== "loopt" && this.afgerondTokens.get(id) === token) return true;
      if (r && r.status === "afgerond" && a.status === "afgerond") this.dubbeleAfrondingen += 1;
      return false;
    }
    this.afgerondTokens.set(id, token);
    Object.assign(r, {
      status: a.status, niet_voor: a.niet_voor, pogingen_nacht: a.pogingen_nacht, storingen_nacht: a.storingen_nacht,
      nachten_mislukt: a.nachten_mislukt, laatste_code: a.code, laatste_fout: a.fout, reden: a.reden,
      meting: { ...(r.meting ?? {}), ...(a.meting ?? {}) }, claim_token: null, lease_tot: null, updated_at: nuMs,
    });
    if (a.status === "afgerond" && a.code !== "niet_meer_due") this.cap = verhoogNaAfronding(this.cap, nuMs);
    return true;
  }

  async meldOverbelasting(bron: string, nuMs: number) { this.cap = halveer(this.cap, bron, nuMs); }

  async meldBudget(totMs: number, reden: string, bureau: string | null) {
    if (bureau !== null) {
      if (this.cap.budget) this.cap = { ...this.cap, budget: { ...this.cap.budget, bureaus: { ...this.cap.budget.bureaus, [bureauSleutel(bureau)]: 0 } } };
    } else {
      // Nooit korter dan een stop die er al staat (meld_budget: greatest).
      this.cap = { ...this.cap, budget_dicht_tot: Math.max(this.cap.budget_dicht_tot ?? totMs, totMs), budget_reden: reden };
    }
  }

  async zetBudget(b: BudgetMomentopname) { this.cap = { ...this.cap, budget: { ...b, bureaus: { ...b.bureaus } } }; }
  async capaciteit() { return { ...this.cap }; }
  async rijen() { return this.rijenLijst.map((r) => ({ ...r })); }

  async schrijf(acties: readonly VulActie[]): Promise<number> {
    let n = 0;
    for (const a of acties) {
      if (a.soort === "nieuw") {
        const dubbel = this.rijenLijst.some((r) => r.client_id === a.rij.client_id && r.channel === a.rij.channel && r.soort === a.rij.soort && r.cyclus === a.rij.cyclus);
        if (dubbel) continue;
        this.teller += 1;
        this.rijenLijst.push({ ...a.rij, id: `rij-${String(this.teller).padStart(5, "0")}`, created_at: this.teller, updated_at: this.teller });
        n += 1;
      } else {
        const r = this.rijenLijst.find((x) => x.id === a.id);
        if (!r || r.status !== a.van_status || r.geclaimd_op !== a.van_geclaimd_op) continue;
        Object.assign(r, a.velden);
        n += 1;
      }
    }
    return n;
  }

  async neemVulmoment(nuMs: number) {
    if (this.cap.laatst_gevuld_op !== null && nuMs - this.cap.laatst_gevuld_op < VUL_INTERVAL_MS) return false;
    this.cap = { ...this.cap, laatst_gevuld_op: nuMs };
    return true;
  }

  async handmatigLopend() { return this.handmatig; }

  lopend(): number {
    return this.rijenLijst.filter((r) => r.status === "loopt").length + this.handmatig;
  }
}
