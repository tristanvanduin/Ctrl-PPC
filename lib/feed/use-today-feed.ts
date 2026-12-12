"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { dbSelect } from "@/lib/data-access/client-read";
import { dbUpsert } from "@/lib/data-access/client-write";
import { useKlanten } from "@/lib/clients";
import {
  insightToFeedItem, recommendationToFeedItem, hypothesisToFeedItem, taskToFeedItem, overviewToFeedItems,
  type InsightRow, type RecommendationRow, type HypothesisRow, type TaskRow, type OverviewLike,
} from "./adapters";
import {
  reconcileFeed, sortBand, measuredRiskOpen, isNewSince, isOverdue,
  type FeedItem, type FeedSeverity, type FeedStateRow,
} from "./feed-item";
import { ga4SignalToFeedItem } from "./adapters-ga4";
import type { SignalStory } from "@/lib/signals/types";
import { demoFeedItems, DEMO_AUTO_RESOLVED } from "./owners-mock";
import { wachtendVoorVandaag, type WachtendPerKlant } from "@/lib/overzicht/wachtende-voorstellen";
import type { HypotheseRij } from "@/lib/overzicht/logboek";

/**
 * Hoeveel wachtende rijen de samenvatting per klant hooguit leest. Daarboven zegt de pagina dat het
 * aantal een ondergrens is, in plaats van stil af te kappen.
 */
export const WACHTEND_MAX_RIJEN = 1000;

export interface WachtendeStand {
  perKlant: (WachtendPerKlant & { clientName: string })[];
  /** De lezing raakte WACHTEND_MAX_RIJEN: de aantallen zijn dan een ondergrens. */
  afgekapt: boolean;
}

// De IO-laag van de Vandaag-feed. Haalt de bestaande bronnen CROSS-CLIENT op (zichtbare
// klanten), vertaalt ze via de pure adapters, legt feed_item_state eroverheen en berekent de
// pols. Verandert geen analyse/forecast/drempel. Snooze/toewijzing/afronden schrijven alleen
// naar feed_item_state; de brondata blijft ongemoeid.

// Demo-modus staat STANDAARD UIT. De rode band (en de hele feed) moet vanaf dag één echt,
// schaars en actioneerbaar zijn — geen demo-items, ook niet met een label. Demo-modus blijft
// bestaan voor presentatie/test en zet zowel de operationele demo-kaarten als de mock-eigenaren
// aan; hij wordt uitsluitend expliciet geactiveerd via ?demo=1 in de URL.
function readDemoMode(): boolean {
  // Env-/dev-flag voor lokale ontwikkeling en presentaties zonder live data.
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") return true;
  if (typeof window === "undefined") return false;
  try { return new URLSearchParams(window.location.search).get("demo") === "1"; } catch { return false; }
}

export interface TodayPulse {
  attention: number;     // klanten met ≥1 echt critical/decision-item
  onTrack: number;       // zichtbare klanten − attention
  measuredRisk: number;  // som gemeten euro-risico (alleen echt)
  unassigned: number;    // echte critical/decision-items zonder eigenaar
  newSince: number;      // echte items nieuw sinds gisteren
  autoResolved: number;  // door de data automatisch opgeloste (eerder aangeraakte) items
  clientCount: number;
  hasMock: boolean;      // of er demo-kaarten/mock-eigenaren in beeld zijn
  openTodos: number;     // open to-do's uit client_notes (feedback punt 12), altijd echt
}

export interface TodayFeed {
  loading: boolean;
  error: string | null;
  demoMode: boolean;
  hasRealData: boolean;
  currentUser: string | null;
  bands: Record<FeedSeverity, FeedItem[]>;
  myActions: FeedItem[];
  snoozed: FeedItem[];
  pulse: TodayPulse;
  newByBand: Record<FeedSeverity, number>;
  /**
   * Per klant de wachtende voorstellen en het zwaarste, met dezelfde regels als "Wat nu" op het
   * Overzicht (lib/overzicht/wachtende-voorstellen.ts). null: niet gelezen (geen
   * database, of de lezing faalde).
   */
  wachtend: WachtendeStand | null;
  refresh: () => void;
  snooze: (item: FeedItem, reason: string, until: string) => Promise<void>;
  assign: (item: FeedItem, owner: string) => Promise<void>;
  setStatus: (item: FeedItem, status: string) => Promise<void>;
}

export function useTodayFeed(): TodayFeed {
  const [rawItems, setRawItems] = useState<FeedItem[] | null>(null);
  const [stateRows, setStateRows] = useState<FeedStateRow[]>([]);
  const [autoResolved, setAutoResolved] = useState(0);
  const [clientCount, setClientCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [hasRealData, setHasRealData] = useState(false);
  const [openTodos, setOpenTodos] = useState(0);
  const [wachtend, setWachtend] = useState<WachtendeStand | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    fetch("/api/me").then((r) => r.json()).then((d) => setCurrentUser(d?.email ?? null)).catch(() => {});
    setDemoMode(readDemoMode());
  }, []);

  // De klanten uit GET /api/klanten (lib/clients.ts). Het effect hangt aan de SLEUTEL van de lijst
  // (id en naam, als tekst) en niet aan de stand zelf: een nieuwe stand met dezelfde klanten start
  // geen nieuwe ronde. `wacht`: "nog laden" is geen lege lijst (rawItems blijft null = laden). Ook in
  // demo-modus: de demoklant komt er pas bij als vaststaat dat er geen sessie is (lib/clients.ts, DE
  // DEMOKLANT), en zonder wachten laadde de feed eerst zonder en dan met de demoklant.
  const { stand: klantenStand, zichtbaar } = useKlanten();
  // Het derde veld: heeft de klant een Google-account (googleAdsCustomerId uit accounts.external_id)? Daarop kiest de
  // feed de klanten voor de overview, niet op het voorvoegsel van het klant-id (docs/gedeelde-accounts.md).
  const klantenSleutel = JSON.stringify(zichtbaar.map((c) => [c.id, c.name, c.googleAdsCustomerId ? 1 : 0]));
  const wacht = klantenStand.status === "laden";
  const klantenFout = klantenStand.status === "fout" ? klantenStand.fout ?? "onbekende fout" : null;

  useEffect(() => {
    if (wacht) return;
    const sb = supabase;
    let cancelled = false;
    setRawItems(null); setError(null);
    // Let op: géén harde stop meer als Supabase ontbreekt. Demo-mode moet volledig zonder backend
    // werken (review/presentatie zonder koppelingen). Zonder Supabase én zonder demo valt de feed
    // netjes terug op de "geen live data"-state via hasRealData = false.

    const clients = (JSON.parse(klantenSleutel) as [string, string, number][]).map(([id, name, google]) => ({ id, name, google: google === 1 }));
    if (!demoMode && klantenFout && clients.length === 0) {
      setError(`Klantenlijst niet geladen: ${klantenFout}`);
      setRawItems([]);
      return () => { cancelled = true; };
    }
    const nameById = new Map(clients.map((c) => [c.id, c.name]));
    const ids = clients.map((c) => c.id);
    setClientCount(ids.length);
    const now = new Date();
    const nm = (id: string) => nameById.get(id) ?? id;

    async function load() {
      let items: FeedItem[] = [];
      let state: FeedStateRow[] = [];

      // Echte bronnen alleen bevragen als Supabase geconfigureerd is én er zichtbare klanten zijn.
      if (sb && ids.length > 0) {
        // Elke .limit() heeft een .order() nodig: zonder ORDER BY geeft Postgres een
        // wíllekeurige subset terug, en dan verschilt de feed per keer dat je hem opent zodra een
        // klant meer dan 150 open punten heeft. Insights stonden al goed; de andere drie niet.
        // Nieuwste eerst voor aanbevelingen en hypotheses, eerst-vervallend voor taken — dat is de
        // selectie die je wilt overhouden als er wordt afgekapt.
        const [insights, recs, hyps, tasks, stateRes] = await Promise.all([
          dbSelect<InsightRow>("sop_insights", {
            select: "id, client_id, sop_type, insight_type, title, description, severity, affected_entity, metric, change_pct, action_required, created_at",
            clientIds: ids, order: { column: "created_at", ascending: false }, limit: 150,
          }),
          dbSelect<RecommendationRow>("sop_recommendations", {
            select: "id, client_id, sop_type, hypothesis, expected_result, ice_total, status, created_at",
            clientIds: ids, filters: [{ op: "eq", column: "status", value: "open" }],
            order: { column: "created_at", ascending: false }, limit: 150,
          }),
          dbSelect<HypothesisRow>("sprint_hypotheses", {
            // metadata (migratie 088): de uitkomst van de advies-cijferpoort, voor "eerst controleren".
            select: "id, client_id, source, hypothesis, expected_result, rationale, ice_total, status, created_at, metadata",
            clientIds: ids, filters: [{ op: "eq", column: "status", value: "pending" }],
            order: { column: "created_at", ascending: false }, limit: 150,
          }),
          dbSelect<TaskRow>("sop_tasks", {
            // Met "*" en niet met een kolomlijst: sop_type bestaat pas na migratie 104, en een
            // genoemde kolom die ontbreekt laat de hele feed vallen. Kanaal en ouderdom komen eruit.
            select: "*",
            clientIds: ids, filters: [{ op: "eq", column: "status", value: "open" }],
            order: { column: "due_date", ascending: true }, limit: 150,
          }),
          dbSelect<FeedStateRow>("feed_item_state", { select: "*", clientIds: ids }),
        ]);
        if (cancelled) return;
        const firstErr = insights.error || recs.error || hyps.error || tasks.error;
        if (firstErr) { setError(firstErr.message); setHasRealData(false); setRawItems([]); return; }

        // feed_item_state kan nog niet bestaan (migratie 029 niet toegepast) — degradeer netjes.
        state = stateRes.error ? [] : ((stateRes.data ?? []) as unknown as FeedStateRow[]);
        items = [
          ...((insights.data ?? []) as unknown as InsightRow[]).map((r) => insightToFeedItem(r, nm(r.client_id))),
          ...((recs.data ?? []) as unknown as RecommendationRow[]).map((r) => recommendationToFeedItem(r, nm(r.client_id))),
          ...((hyps.data ?? []) as unknown as HypothesisRow[]).map((r) => hypothesisToFeedItem(r, nm(r.client_id))),
          ...((tasks.data ?? []) as unknown as TaskRow[]).map((r) => taskToFeedItem(r, nm(r.client_id), now)),
        ];

        // Operationele signalen uit de overview-endpoint (echt, 1 call voor alle Google-klanten).
        const gads = clients.filter((c) => c.google);
        if (gads.length > 0) {
          try {
            const clientIds = gads.map((c) => c.id).join(",");
            const res = await fetch(`/api/google-ads/overview?clientIds=${encodeURIComponent(clientIds)}`);
            const data = await res.json();
            for (const acc of (data.accounts ?? []) as Array<OverviewLike & { clientId: string }>) {
              const cid = acc.clientId;
              if (!cid || !ids.includes(cid)) continue;
              items.push(...overviewToFeedItems(cid, nm(cid), acc));
            }
          } catch { /* overview optioneel; feed werkt zonder */ }
        }
        if (cancelled) return;

        // GA4-signalen (real-data pad): server-side gedraaid over de GA4-laag, hier gemapt via de
        // gedeelde pure adapter. Zonder GA4-config levert dit niets — de feed werkt gewoon door.
        try {
          const res = await fetch(`/api/ga4/signals?clientIds=${encodeURIComponent(ids.join(","))}`);
          const data = await res.json();
          for (const c of (data.clients ?? []) as Array<{ clientId: string; signals: SignalStory[] }>) {
            if (!ids.includes(c.clientId)) continue;
            for (const s of c.signals ?? []) items.push(ga4SignalToFeedItem(s, c.clientId, nm(c.clientId)));
          }
        } catch { /* GA4 optioneel; feed werkt zonder */ }
        if (cancelled) return;

        // Open to-do's uit de notities (feedback punt 12) -- geen feed-item, gewoon een teller.
        // is_todo/done kunnen nog ontbreken als migratie 100 niet gedraaid is; degradeer dan
        // netjes naar 0 in plaats van de hele feed te breken (zelfde patroon als feed_item_state
        // hierboven).
        const todosRes = await dbSelect<{ id: string }>("client_notes", {
          select: "id", clientIds: ids,
          filters: [{ op: "eq", column: "is_todo", value: true }, { op: "eq", column: "done", value: false }],
        });
        if (cancelled) return;
        setOpenTodos(todosRes.error ? 0 : todosRes.data.length);

        // De wachtende voorstellen per klant (besluit eigenaar 7 december 2026): dezelfde rijen als
        // "Wat nu" op het Overzicht (sprint_hypotheses, status pending, elke ouderdom) en dezelfde
        // regels (wachtendePerKlant). Een eigen lezing en niet de lijst hierboven: die is over alle
        // klanten samen op 150 afgekapt, en dan klopte het aantal per klant niet meer.
        const wachtendRes = await dbSelect<HypotheseRij & { client_id: string }>("sprint_hypotheses", {
          select: "id, client_id, hypothesis, expected_result, measurement_metric, timeframe, rationale, ice_total, source, created_at",
          clientIds: ids, filters: [{ op: "eq", column: "status", value: "pending" }],
          order: { column: "created_at", ascending: false }, limit: WACHTEND_MAX_RIJEN,
        });
        if (cancelled) return;
        // Ook in demo-modus, dan alleen de demoklanten (wachtendVoorVandaag): hun voorstellen staan
        // echt in de database en zijn wat "Wat nu" op hun Overzicht toont.
        if (wachtendRes.error) setWachtend(null);
        else {
          const rijen = (wachtendRes.data ?? []) as unknown as (HypotheseRij & { client_id: string })[];
          setWachtend({
            perKlant: wachtendVoorVandaag(rijen, { demo: demoMode, nu: now }).map((k) => ({ ...k, clientName: nm(k.clientId) })),
            afgekapt: rijen.length >= WACHTEND_MAX_RIJEN,
          });
        }
      } else {
        setWachtend(null);
      }

      // hasRealData wordt bepaald door de ECHTE bronnen, vóór enige demo-injectie.
      setHasRealData(items.length > 0);

      // Demo-mode = ZUIVER demo: uitsluitend de curated demo-set, nooit echte data erbij —
      // ongeacht wat er in de DB staat. Zo blijft de demo een schone review en floodt echte
      // (bijv. maanden-oude, verlopen) data de banden niet. Buiten demo-mode is de feed 100% echt.
      const feedItems = demoMode ? demoFeedItems(clients, now) : items;

      const { items: active, snoozed, autoResolvedCount } = reconcileFeed(feedItems, state, now);
      setStateRows(state);
      setAutoResolved(demoMode ? DEMO_AUTO_RESOLVED : autoResolvedCount);
      setRawItems(active.concat(snoozed)); // snoozed apart weer gefilterd in useMemo
    }

    load().catch((e) => { if (!cancelled) { setError(String(e)); setRawItems([]); } });
    return () => { cancelled = true; };
  }, [tick, demoMode, klantenSleutel, wacht, klantenFout]);

  const derived = useMemo(() => {
    const all = rawItems ?? [];
    const active = all.filter((i) => i.status !== "snoozed" && i.status !== "resolved");
    const snoozed = all.filter((i) => i.status === "snoozed");
    const bands: Record<FeedSeverity, FeedItem[]> = {
      critical: sortBand(active.filter((i) => i.severity === "critical"), "critical"),
      decision: sortBand(active.filter((i) => i.severity === "decision"), "decision"),
      watch: sortBand(active.filter((i) => i.severity === "watch"), "watch"),
    };
    const now = new Date();
    // "Mijn acties vandaag" = DEZELFDE feed, gefilterd. Geen tweede bron. Buiten demo-mode
    // bestaan er geen demo-items, dus dit blijft daar automatisch echt.
    const myActions = active.filter((i) =>
      isOverdue(i.dueAt, now) || (currentUser != null && i.ownerName === currentUser)
    );

    // Pols. De scheiding demo↔echt zit in de INJECTIE: buiten demo-mode zijn er geen demo-items,
    // dus tellen deze cijfers alleen echte data. In demo-mode zijn het demo-cijfers (banner-context).
    const attentionItems = active.filter((i) => i.severity === "critical" || i.severity === "decision");
    const attentionClients = new Set(attentionItems.map((i) => i.clientId));
    const newByBand: Record<FeedSeverity, number> = {
      critical: active.filter((i) => i.severity === "critical" && isNewSince(i.createdAt, now)).length,
      decision: active.filter((i) => i.severity === "decision" && isNewSince(i.createdAt, now)).length,
      watch: active.filter((i) => i.severity === "watch" && isNewSince(i.createdAt, now)).length,
    };
    const pulse: TodayPulse = {
      attention: attentionClients.size,
      onTrack: Math.max(0, clientCount - attentionClients.size),
      measuredRisk: measuredRiskOpen(active),
      unassigned: attentionItems.filter((i) => !i.ownerName).length,
      newSince: newByBand.critical + newByBand.decision + newByBand.watch,
      autoResolved,
      clientCount,
      hasMock: active.some((i) => i.isMock || i.ownerIsMock),
      openTodos,
    };
    return { bands, myActions, snoozed, pulse, newByBand };
  }, [rawItems, currentUser, clientCount, autoResolved, openTodos]);

  const upsertState = useCallback(async (item: FeedItem, patch: Partial<FeedStateRow>) => {
    const sb = supabase;
    if (!sb) return;
    const existing = stateRows.find((s) => s.item_key === item.id);
    const row: FeedStateRow = {
      item_key: item.id, client_id: item.clientId, source: item.source,
      assigned_owner: existing?.assigned_owner ?? null,
      snoozed_until: existing?.snoozed_until ?? null,
      snooze_reason: existing?.snooze_reason ?? null,
      feed_status: existing?.feed_status ?? null,
      updated_by: currentUser, updated_at: new Date().toISOString(),
      ...patch,
    };
    const { error: upErr } = await dbUpsert("feed_item_state", item.clientId, row as unknown as Record<string, unknown>);
    if (upErr) { setError(`Kon feed-state niet opslaan (migratie 029 toegepast?): ${upErr.message}`); return; }
    refresh();
  }, [stateRows, currentUser, refresh]);

  const snooze = useCallback((item: FeedItem, reason: string, until: string) =>
    upsertState(item, { snoozed_until: until, snooze_reason: reason, feed_status: "snoozed" }), [upsertState]);
  const assign = useCallback((item: FeedItem, owner: string) =>
    upsertState(item, { assigned_owner: owner }), [upsertState]);
  const setStatus = useCallback((item: FeedItem, status: string) =>
    upsertState(item, { feed_status: status }), [upsertState]);

  return {
    loading: rawItems === null,
    error,
    demoMode,
    hasRealData,
    currentUser,
    bands: derived.bands,
    myActions: derived.myActions,
    snoozed: derived.snoozed,
    pulse: derived.pulse,
    newByBand: derived.newByBand,
    wachtend,
    refresh,
    snooze, assign, setStatus,
  };
}
