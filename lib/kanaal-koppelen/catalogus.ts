// ============================================================================
// DE ACCOUNTCATALOGUS VULLEN: per platform alle advertentieaccounts die het bureau met ZIJN koppeling kan zien,
// met de signalen voor de matcher (besluit eigenaar 10 december 2026). Eén koppeling per platform op
// bureauniveau (Meta Business, LinkedIn, het Microsoft-manageraccount), zoals Google via het MCC.
// ============================================================================
//
// STATUS: LIVE-ONGETEST. Er is op 10 december 2026 geen bureau met een Meta-, LinkedIn- of Microsoft-koppeling;
// de vormen van verzoek en antwoord volgen de documentatie van de platforms en de bestaande clients
// (lib/api/meta-ads.ts listAdAccounts, lib/linkedin/entities.ts fetchAdAccounts, lib/microsoft/api.ts). De tests
// (lib/kanaal-koppelen/__catalogus_test.ts) draaien tegen een nep-API: ze bewijzen de verwerking, niet dat de
// platforms zo antwoorden. Wat per platform pas met een echt account te toetsen is, staat in
// docs/kanalen-koppelen.md ("Open").
//
// WAT ER GELEZEN WORDT (alleen lezen; privacy: paragraaf 2.2 van docs/juridisch/privacy-statement(.en).md, en
// CATALOGUS_GELEZEN hieronder, getoetst in lib/juridisch/__juridisch_test.ts G16):
//   Meta       de advertentieaccounts (/me/adaccounts: id, naam, valuta, tijdzone, status), per account de
//              eindadressen en de pagina van de advertentiecreaties (/act_x/adcreatives), de naam van die pagina,
//              en of het account de laatste 30 dagen kosten had (/act_x/insights, alleen het totaal).
//   LinkedIn   de advertentieaccounts (/adAccounts: id, naam, valuta, status), per account de eindadressen van de
//              creaties (/adAccounts/{id}/creatives).
//   Microsoft  de accounts onder het manageraccount (AccountsInfo), per account valuta en tijdzone (Account), en de
//              eindadressen van een paar advertenties (campagnes, advertentiegroepen, advertenties; hoogstens drie
//              campagnes per account).
// NIET: telefoonnummers, pixel- of tagdomeinen (Meta en LinkedIn geven die niet onder de huidige alleen-lezen-
// toegang; de matcher kent het signaal, de catalogus vult het nu leeg), leads, doelgroepen of persoonsgegevens.
//
// GEEN TERUGVAL OP DE OMGEVING. De sleutels komen van de bureaukoppeling (lib/tenancy/kanaal-credentials.ts,
// *CredentialsVoorBureau); de sleutels van het platform zouden het bureau de accounts van het platform tonen.
//
// BEGRENSD. Hoogstens MAX_ACCOUNTS accounts per platform, en de signalen (de duurdere aanvragen per account) voor
// hoogstens MAX_SIGNAAL_ACCOUNTS, binnen een deadline. Wat er niet in past, staat in de catalogus zonder signalen
// (en is dan alleen handmatig te kiezen) en `afgekapt` zegt dat.

import { META_GRAPH_BASE } from "@/lib/meta/api-version";
import { LINKEDIN_API_VERSION } from "@/lib/linkedin/sync";
import { domeinProfiel, urlsUitJson } from "./domein";
import type { Platform } from "./matcher";

/** Wat een catalogusrij draagt (kanaal_accountcatalogus, migratie 137). */
export interface CatalogusRij {
  platform: Platform;
  /** In de vorm van de koppeltabellen: act_<cijfers>, urn:li:sponsoredAccount:<cijfers>, of cijfers. */
  accountId: string;
  naam: string | null;
  valuta: string | null;
  tijdzone: string | null;
  status: string | null;
  /** Alleen Microsoft: het customer-id boven het account. */
  customerId: string | null;
  domeinen: string[];
  /** Het domein van minstens de helft van de eindadressen (domeinProfiel), of null. */
  hoofddomein: string | null;
  merknamen: string[];
  tagdomeinen: string[];
  telefoons: string[];
  actief: boolean | null;
  /** Zijn de signalen (domeinen, merknamen, activiteit) in deze ronde gelezen? Zo niet, dan blijven de oude staan. */
  signalenGelezen: boolean;
  /**
   * Is er deze ronde een poging gedaan om de signalen te lezen (gelukt of niet)? Een account waarvan het lezen altijd
   * faalt (geen rechten op de creaties) kreeg anders nooit een tijdstip en stond elke ronde vooraan, en met veel van
   * zulke accounts kwamen de andere nooit aan de beurt (tweede controle, 10 december 2026, punt 5).
   */
  signalenPoging?: boolean;
}

/** Wat de catalogus leest, per platform; de privacytekst noemt precies dit (juridisch G16). */
export const CATALOGUS_GELEZEN: Record<Platform, readonly string[]> = {
  meta: ["adaccounts", "adcreatives", "pagina-naam", "insights-30d-kosten"],
  linkedin: ["adAccounts", "creatives"],
  microsoft: ["AccountsInfo", "Account", "Campaigns", "AdGroups", "Ads"],
};

export const MAX_ACCOUNTS = 500;
export const MAX_SIGNAAL_ACCOUNTS = 80;
const MAX_CAMPAGNES_MICROSOFT = 3;

export type Haal = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Welke accounts deze ronde hun signalen krijgen (review 10 december 2026: het waren altijd dezelfde eerste 80).
 *   matchen   accounts die al vastliggen (gekoppeld in het grootboek of in een koppeltabel) slaan we over; van de rest
 *             eerst de accounts zonder signalen, dan die met de oudste signalen.
 *   controle  de wekelijkse domeincontrole: eerst de vastliggende accounts (die worden gecontroleerd), oudste eerst,
 *             daarna de rest zoals bij matchen. Zonder verse signalen zou de controle niets meer zien.
 */
export interface SignaalVoorrang {
  doel: "matchen" | "controle";
  /**
   * account-id -> wanneer de signalen het laatst gelezen zijn, of het lezen het laatst GEPROBEERD is (ISO; de laatste
   * van de twee), of null/ontbrekend = nooit. Zo schuift een account waarvan het lezen faalt achteraan, net als een
   * account dat net gelezen is.
   */
  signalenAt: ReadonlyMap<string, string | null>;
  /** account-id's die al bij een klant horen. */
  vastliggend: ReadonlySet<string>;
}

/** Puur: de volgorde waarin de accounts hun signalen krijgen (zie SignaalVoorrang). */
export function signaalVolgorde<T extends Pick<CatalogusRij, "accountId">>(rijen: readonly T[], v: SignaalVoorrang | undefined): T[] {
  if (!v) return [...rijen];
  const leeftijd = (r: T) => { const at = v.signalenAt.get(r.accountId); const t = at ? Date.parse(at) : NaN; return Number.isFinite(t) ? t : -Infinity; };
  const opLeeftijd = (xs: T[]) => xs.map((r, i) => ({ r, i })).sort((a, b) => leeftijd(a.r) - leeftijd(b.r) || a.i - b.i).map((x) => x.r);
  const vast = rijen.filter((r) => v.vastliggend.has(r.accountId));
  const vrij = rijen.filter((r) => !v.vastliggend.has(r.accountId));
  return v.doel === "controle" ? [...opLeeftijd(vast), ...opLeeftijd(vrij)] : opLeeftijd(vrij);
}

export interface VulOpties {
  haal?: Haal;
  /** Welke accounts eerst hun signalen krijgen (zonder: in de volgorde van het platform). */
  voorrang?: SignaalVoorrang;
  maxAccounts?: number;
  maxSignaalAccounts?: number;
  /** Absolute tijd (ms) waarna geen nieuwe signaalaanvraag meer start. */
  deadlineMs?: number;
  nu?: () => number;
}

export type CatalogusUitkomst =
  | { ok: true; rijen: CatalogusRij[]; metSignalen: number; lijstAfgekapt: boolean; signalenAfgekapt: boolean }
  | { ok: false; fout: string };

/** Closed of uitgezet: zo'n account wordt niet voorgesteld en niet automatisch gekoppeld. */
export function isBruikbaarAccount(r: Pick<CatalogusRij, "platform" | "status">): boolean {
  const s = (r.status ?? "").toUpperCase();
  if (r.platform === "meta") return !["DISABLED", "CLOSED", "PENDING_CLOSURE", "ANY_CLOSED"].includes(s);
  if (r.platform === "linkedin") return !["CANCELED", "CANCELLED", "REMOVED"].includes(s);
  return !["INACTIVE", "CLOSED", "DRAFT"].includes(s);
}

const META_STATUS: Record<number, string> = {
  1: "ACTIVE", 2: "DISABLED", 3: "UNSETTLED", 7: "PENDING_RISK_REVIEW", 8: "PENDING_SETTLEMENT",
  9: "IN_GRACE_PERIOD", 100: "PENDING_CLOSURE", 101: "CLOSED", 201: "ANY_ACTIVE", 202: "ANY_CLOSED",
};

function tekst(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function valutaCode(v: unknown): string | null {
  const s = tekst(v)?.toUpperCase() ?? null;
  return s && /^[A-Z]{3}$/.test(s) ? s : null;
}

async function json(haal: Haal, url: string, init: RequestInit, bron: string): Promise<Record<string, unknown>> {
  const res = await haal(url, init);
  const body = await res.text();
  if (!res.ok) throw new Error(`${bron} ${res.status}: ${body.slice(0, 200)}`);
  try {
    const data = JSON.parse(body) as unknown;
    return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  } catch {
    throw new Error(`${bron}: geen JSON`);
  }
}

function lijst(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
}

/** Loopt de accounts af voor de signalen, sequentieel, tot de grens of de deadline. */
async function metSignalen(
  rijen: CatalogusRij[],
  opties: VulOpties,
  vul: (r: CatalogusRij) => Promise<void>,
): Promise<{ metSignalen: number; afgekapt: boolean }> {
  const max = opties.maxSignaalAccounts ?? MAX_SIGNAAL_ACCOUNTS;
  const nu = opties.nu ?? Date.now;
  let n = 0;
  let afgekapt = false;
  for (const r of signaalVolgorde(rijen, opties.voorrang)) {
    if (!isBruikbaarAccount(r)) continue;
    if (n >= max || (opties.deadlineMs !== undefined && nu() >= opties.deadlineMs)) { afgekapt = true; break; }
    n += 1;
    // Eén account dat faalt (geen rechten op de creaties) maakt de catalogus niet kapot: dat account heeft dan
    // geen (nieuwe) signalen en is alleen handmatig te kiezen. De poging telt wel: zie signalenPoging.
    r.signalenPoging = true;
    try { await vul(r); r.signalenGelezen = true; } catch { /* bewust: de oude signalen blijven staan */ }
  }
  return { metSignalen: n, afgekapt };
}

// ── Meta ────────────────────────────────────────────────────────────────────

/**
 * De velden van een advertentiecreatie die we vragen: alleen de pagina en de webadressen (veldselectie van de Graph
 * API), niet de hele creatie met teksten, belknoppen of leadformulieren (review 10 december 2026). Wat er toch in het
 * antwoord staat, gebruikt alleen urlsUitJson: http(s)-adressen, waarvan alleen het domein blijft.
 */
export const META_CREATIE_VELDEN =
  "object_story_spec{page_id,link_data{link},video_data{call_to_action{value{link}}},template_data{link}},asset_feed_spec{link_urls{website_url}},link_url";

export async function metaCatalogus(accessToken: string, opties: VulOpties = {}): Promise<CatalogusUitkomst> {
  const haal = opties.haal ?? fetch;
  const init: RequestInit = { headers: { Authorization: `Bearer ${accessToken}` } };
  const maxAccounts = opties.maxAccounts ?? MAX_ACCOUNTS;
  const rijen: CatalogusRij[] = [];
  let afgekapt = false;
  try {
    let url: string | null = `${META_GRAPH_BASE}/me/adaccounts?fields=id,name,currency,timezone_name,account_status&limit=100`;
    for (let pagina = 0; url && pagina < 20; pagina++) {
      const data = await json(haal, url, init, "Meta adaccounts");
      for (const a of lijst(data.data)) {
        const m = /^(?:act_)?(\d{3,})$/.exec(String(a.id ?? ""));
        if (!m) continue;
        if (rijen.length >= maxAccounts) { afgekapt = true; break; }
        rijen.push({
          platform: "meta", accountId: `act_${m[1]}`, naam: tekst(a.name), valuta: valutaCode(a.currency),
          tijdzone: tekst(a.timezone_name), status: typeof a.account_status === "number" ? META_STATUS[a.account_status] ?? String(a.account_status) : null,
          customerId: null, domeinen: [], hoofddomein: null, merknamen: [], tagdomeinen: [], telefoons: [], actief: null, signalenGelezen: false,
        });
      }
      const paging = data.paging as { next?: unknown } | undefined;
      url = !afgekapt && typeof paging?.next === "string" && paging.next.startsWith(META_GRAPH_BASE) ? paging.next : null;
    }
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }

  const s = await metSignalen(rijen, opties, async (r) => {
    const creaties = await json(haal,
      `${META_GRAPH_BASE}/${r.accountId}/adcreatives?fields=${META_CREATIE_VELDEN}&limit=50`, init, "Meta adcreatives");
    const items = lijst(creaties.data);
    Object.assign(r, domeinProfiel(items.flatMap((c) => urlsUitJson(c))));
    const paginaIds = [...new Set(items.map((c) => tekst((c.object_story_spec as Record<string, unknown> | undefined)?.page_id)).filter((x): x is string => !!x && /^\d+$/.test(x)))].slice(0, 5);
    if (paginaIds.length > 0) {
      try {
        const paginas = await json(haal, `${META_GRAPH_BASE}/?ids=${paginaIds.join(",")}&fields=name`, init, "Meta pagina's");
        r.merknamen = Object.values(paginas).map((p) => tekst((p as Record<string, unknown>)?.name)).filter((x): x is string => !!x);
      } catch { /* de paginanaam is een extra signaal; zonder blijft de rest staan */ }
    }
    try {
      const inzicht = await json(haal, `${META_GRAPH_BASE}/${r.accountId}/insights?date_preset=last_30d&fields=spend&level=account`, init, "Meta insights");
      const spend = Number(lijst(inzicht.data)[0]?.spend ?? 0);
      r.actief = Number.isFinite(spend) ? spend > 0 : null;
    } catch { /* activiteit is zwak; onbekend is goed genoeg */ }
  });
  return { ok: true, rijen, metSignalen: s.metSignalen, lijstAfgekapt: afgekapt, signalenAfgekapt: s.afgekapt };
}

// ── LinkedIn ────────────────────────────────────────────────────────────────

const LINKEDIN_REST = "https://api.linkedin.com/rest";

export async function linkedinCatalogus(accessToken: string, opties: VulOpties = {}): Promise<CatalogusUitkomst> {
  const haal = opties.haal ?? fetch;
  const init: RequestInit = {
    headers: { Authorization: `Bearer ${accessToken}`, "LinkedIn-Version": LINKEDIN_API_VERSION, "X-Restli-Protocol-Version": "2.0.0" },
  };
  const maxAccounts = opties.maxAccounts ?? MAX_ACCOUNTS;
  const rijen: CatalogusRij[] = [];
  let afgekapt = false;
  try {
    for (let start = 0, pagina = 0; pagina < 20; pagina++, start += 100) {
      const data = await json(haal, `${LINKEDIN_REST}/adAccounts?q=search&pageSize=100&start=${start}`, init, "LinkedIn adAccounts");
      const items = lijst(data.elements);
      for (const a of items) {
        const id = a.id == null ? "" : String(a.id);
        if (!/^\d{3,}$/.test(id)) continue;
        if (rijen.length >= maxAccounts) { afgekapt = true; break; }
        rijen.push({
          platform: "linkedin", accountId: `urn:li:sponsoredAccount:${id}`, naam: tekst(a.name), valuta: valutaCode(a.currency),
          tijdzone: null, status: tekst(a.status), customerId: null,
          domeinen: [], hoofddomein: null, merknamen: [], tagdomeinen: [], telefoons: [], actief: tekst(a.status) === "ACTIVE" ? null : false, signalenGelezen: false,
        });
      }
      if (afgekapt || items.length < 100) break;
    }
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }

  const s = await metSignalen(rijen, opties, async (r) => {
    const id = r.accountId.slice("urn:li:sponsoredAccount:".length);
    const creaties = await json(haal, `${LINKEDIN_REST}/adAccounts/${id}/creatives?q=criteria&pageSize=50`, init, "LinkedIn creatives");
    Object.assign(r, domeinProfiel(lijst(creaties.elements).flatMap((c) => urlsUitJson(c))));
  });
  return { ok: true, rijen, metSignalen: s.metSignalen, lijstAfgekapt: afgekapt, signalenAfgekapt: s.afgekapt };
}

// ── Microsoft Advertising ───────────────────────────────────────────────────

const MS_CUSTOMER = "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13";
const MS_CAMPAIGN = "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13";

export interface MicrosoftCatalogusConfig {
  accessToken: string;
  developerToken: string;
  /** Het customer-id van het manageraccount van het bureau. */
  customerId: string;
}

export async function microsoftCatalogus(cfg: MicrosoftCatalogusConfig, opties: VulOpties = {}): Promise<CatalogusUitkomst> {
  const haal = opties.haal ?? fetch;
  const kop = (accountId?: string): RequestInit["headers"] => ({
    Authorization: `Bearer ${cfg.accessToken}`, DeveloperToken: cfg.developerToken, CustomerId: cfg.customerId,
    ...(accountId ? { CustomerAccountId: accountId } : {}), "Content-Type": "application/json",
  });
  const post = (url: string, body: unknown, accountId: string | undefined, bron: string) =>
    json(haal, url, { method: "POST", headers: kop(accountId), body: JSON.stringify(body) }, bron);

  const maxAccounts = opties.maxAccounts ?? MAX_ACCOUNTS;
  const rijen: CatalogusRij[] = [];
  let afgekapt = false;
  try {
    const data = await post(`${MS_CUSTOMER}/AccountsInfo/Query`, { CustomerId: Number(cfg.customerId), OnlyParentAccounts: false }, undefined, "Microsoft AccountsInfo");
    for (const a of lijst(data.AccountsInfo)) {
      const id = a.Id == null ? "" : String(a.Id);
      if (!/^\d{3,}$/.test(id)) continue;
      if (rijen.length >= maxAccounts) { afgekapt = true; break; }
      rijen.push({
        platform: "microsoft", accountId: id, naam: tekst(a.Name), valuta: null, tijdzone: null,
        status: tekst(a.AccountLifeCycleStatus), customerId: cfg.customerId,
        domeinen: [], hoofddomein: null, merknamen: [], tagdomeinen: [], telefoons: [], actief: null, signalenGelezen: false,
      });
    }
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }

  const s = await metSignalen(rijen, opties, async (r) => {
    try {
      const acc = await post(`${MS_CUSTOMER}/Account/Query`, { AccountId: Number(r.accountId) }, undefined, "Microsoft Account");
      const account = (acc.Account ?? {}) as Record<string, unknown>;
      r.valuta = valutaCode(account.CurrencyCode);
      r.tijdzone = tekst(account.TimeZone);
    } catch { /* valuta en tijdzone zijn zwak voor; zonder blijft de rest staan */ }
    const camp = await post(`${MS_CAMPAIGN}/Campaigns/QueryByAccountId`,
      { AccountId: Number(r.accountId), CampaignType: "Search Shopping DynamicSearchAds Audience PerformanceMax" }, r.accountId, "Microsoft Campaigns");
    const urls: string[] = [];
    for (const c of lijst(camp.Campaigns).slice(0, MAX_CAMPAGNES_MICROSOFT)) {
      if (c.Id == null) continue;
      const groepen = await post(`${MS_CAMPAIGN}/AdGroups/QueryByCampaignId`, { CampaignId: Number(c.Id) }, r.accountId, "Microsoft AdGroups");
      const groep = lijst(groepen.AdGroups)[0];
      if (!groep || groep.Id == null) continue;
      const ads = await post(`${MS_CAMPAIGN}/Ads/QueryByAdGroupId`,
        { AdGroupId: Number(groep.Id), AdTypes: ["ResponsiveSearch", "ExpandedText", "ResponsiveAd"] }, r.accountId, "Microsoft Ads");
      urls.push(...lijst(ads.Ads).flatMap((a) => urlsUitJson(a.FinalUrls ?? a)));
    }
    Object.assign(r, domeinProfiel(urls));
    r.actief = lijst(camp.Campaigns).some((c) => tekst(c.Status) === "Active") ? true : null;
  });
  return { ok: true, rijen, metSignalen: s.metSignalen, lijstAfgekapt: afgekapt, signalenAfgekapt: s.afgekapt };
}
