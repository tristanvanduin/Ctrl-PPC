/**
 * Het oordeel van de poort rls-scheiding over een gebruiker met beperkte toegang: een viewer die aan
 * één klant van zijn bureau gekoppeld is, en een viewer zonder klant.
 *
 * Zuiver en zonder imports: scripts/check-rls-scheiding.mjs laadt dit bestand rechtstreeks (node haalt
 * de typen eraf), en lib/auth/__rls_beperkt_test.ts legt er goede, lekkende en niet-gemeten metingen
 * tegen. Het script doet de metingen (inloggen, over HTTP bij PostgREST tellen, schrijven proberen);
 * hier staat alleen wat daaruit volgt, zodat dat zonder live database te toetsen is.
 *
 * ── WAAROM DEZE PROEF ───────────────────────────────────────────────────────
 *
 * Tot migratie 118 toetsten accounts, de tabellen met account_id (fact_core, *_metrics) en de chat
 * alleen het bureau. Een gebruiker met één klant kreeg zo de cijfers, de klantenlijst en de
 * gesprekken van het hele bureau, en kon zelf berichten met de rol van het model in een gesprek
 * zetten (veiligheidsonderzoek 5 december 2026, A7). De proef met twee performance marketeers zag dat
 * niet: die horen het hele bureau te zien. Twee zijwegen naar dezelfde gegevens horen erbij: de
 * portfolio-synthese van het bureau (agency_analysis_output, een verhaal over alle klanten) en de
 * leden van klantgroepen (een gedeeltelijke klantenlijst). Het script zet van beide een proefrij
 * met zijn merkteken neer, zodat "nul rijen" niet komt doordat er niets is.
 *
 * ── SCHRIJVEN: HET EFFECT TELT, NIET DE STATUSCODE ──────────────────────────
 *
 * Een update zonder policy geeft bij PostgREST gewoon 200 of 204, met nul rijen. Een insert zonder
 * grant geeft 401 of 403. Beide zijn een weigering. Wat telt is of de rij daarna in de database staat;
 * dat kijkt het script na met de service-sleutel. Kan het dat niet vaststellen, dan is de eis niet
 * gemeten, en niet geslaagd.
 *
 * ── NIET GEMETEN ────────────────────────────────────────────────────────────
 *
 * Weigert PostgREST de token zelf (401, of 403 op een leesverzoek), dan zegt "nul rijen" niets: elke
 * telling is dan nul, ook als de policies lek zijn. Dan is de hele proef niet gemeten.
 */

export type Telling = { status: number; rijen: number | null };

export type Schrijfpoging = {
  label: string;
  status: number;
  /** Staat de rij (of de wijziging) daarna in de database? null: niet vast te stellen. */
  effect: boolean | null;
};

export type BeperktVerwacht = {
  klant: string;
  /** Wat de gekoppelde klant in de database heeft, geteld met de service-sleutel. */
  accounts: number;
  factCore: number;
  googleMetrics: number;
};

export type BeperktGemeten = {
  /** De viewer met één klant. */
  accounts: Telling;
  factCore: Telling;
  googleMetrics: Telling;
  /** chat_sessions op het id van het proefgesprek over ZIJN klant (hoort 1 te zijn). */
  eigenGesprek: Telling;
  /** chat_messages in dat gesprek (het script zet er één bericht in; hoort 1 te zijn). */
  eigenBerichten: Telling;
  /** chat_sessions op het id van het proefgesprek over een ANDERE klant van zijn bureau. */
  anderGesprek: Telling;
  anderBerichten: Telling;
  /** agency_analysis_output op de proefrij van zijn bureau (hoort 0 te zijn: alleen hele bureau). */
  portfolioSynthese: Telling;
  /** client_group_members van een proefgroep met zijn klant en een andere klant (hoort 1 te zijn). */
  groepsleden: Telling;
  /**
   * dashboard_indelingen (migratie 119) op de proefrijen: die van zijn klant (hoort 1), die van de
   * andere klant van zijn bureau (hoort 0) en de bureaustandaard (hoort 1). Null: de tabel bestaat
   * niet; het script meldt dat deel dan zelf als niet gedraaid.
   */
  indelingen?: { eigenKlant: Telling; andereKlant: Telling; bureaustandaard: Telling } | null;
  schrijven: Schrijfpoging[];
  /** De viewer zonder klant: hoort niets te zien. */
  zonderKlant: { accounts: Telling; factCore: Telling };
};

export type Eis = { label: string; ok: boolean; detail: string };

export type BeperktOordeel =
  | { gemeten: true; eisen: Eis[] }
  | { gemeten: false; reden: string };

/** Een leesverzoek waarop PostgREST de token weigerde. Dan is nul rijen geen bewijs. */
function tokenGeweigerd(t: Telling): boolean {
  return t.status === 401 || t.status === 403;
}

export function beoordeelBeperkteGebruiker(v: BeperktVerwacht, g: BeperktGemeten): BeperktOordeel {
  const lezingen: Array<[string, Telling]> = [
    ["accounts", g.accounts], ["fact_core", g.factCore], ["google_metrics", g.googleMetrics],
    ["eigen gesprek", g.eigenGesprek], ["eigen berichten", g.eigenBerichten],
    ["ander gesprek", g.anderGesprek], ["andere berichten", g.anderBerichten],
    ["portfolio-synthese", g.portfolioSynthese], ["groepsleden", g.groepsleden],
    ["zonder klant: accounts", g.zonderKlant.accounts], ["zonder klant: fact_core", g.zonderKlant.factCore],
    ...(g.indelingen ? [
      ["indeling eigen klant", g.indelingen.eigenKlant], ["indeling andere klant", g.indelingen.andereKlant],
      ["indeling bureaustandaard", g.indelingen.bureaustandaard],
    ] as Array<[string, Telling]> : []),
  ];
  for (const [naam, t] of lezingen) {
    if (tokenGeweigerd(t)) return { gemeten: false, reden: `${naam}: token geweigerd (http ${t.status})` };
    if (t.rijen === null) return { gemeten: false, reden: `${naam}: geen telling gekregen (http ${t.status})` };
  }
  const onbepaald = g.schrijven.find((s) => s.effect === null);
  if (onbepaald) return { gemeten: false, reden: `${onbepaald.label}: effect niet vast te stellen` };
  // Zonder toegang tot zijn eigen klant bewijst "ziet de andere niet" niets: dan ziet hij gewoon
  // niets, om welke reden ook. De eigen kant moet dus ook kloppen, en een gekoppelde klant zonder
  // accounts is geen bruikbare proef.
  if (v.accounts < 1) return { gemeten: false, reden: `klant ${v.klant} heeft geen account` };

  const eis = (label: string, ok: boolean, detail: string): Eis => ({ label, ok, detail });
  const eisen: Eis[] = [
    eis(`viewer met klant ${v.klant} ziet precies diens ${v.accounts} account(s)`,
      g.accounts.rijen === v.accounts, `kreeg ${g.accounts.rijen}`),
    eis(`viewer ziet precies de ${v.factCore} fact_core-rijen van zijn klant`,
      g.factCore.rijen === v.factCore, `kreeg ${g.factCore.rijen}`),
    eis(`viewer ziet precies de ${v.googleMetrics} google_metrics-rijen van zijn klant`,
      g.googleMetrics.rijen === v.googleMetrics, `kreeg ${g.googleMetrics.rijen}`),
    eis("viewer ziet het gesprek over zijn klant", g.eigenGesprek.rijen === 1, `kreeg ${g.eigenGesprek.rijen}`),
    eis("viewer leest de berichten daarvan", g.eigenBerichten.rijen === 1, `kreeg ${g.eigenBerichten.rijen}`),
    eis("viewer ziet het gesprek over een andere klant van zijn bureau niet",
      g.anderGesprek.rijen === 0, `kreeg ${g.anderGesprek.rijen}`),
    eis("viewer leest de berichten daarvan niet", g.anderBerichten.rijen === 0, `kreeg ${g.anderBerichten.rijen}`),
    eis("viewer ziet de portfolio-synthese van zijn bureau niet",
      g.portfolioSynthese.rijen === 0, `kreeg ${g.portfolioSynthese.rijen}`),
    // Precies 1 en niet "hooguit 1": 0 zou betekenen dat hij zijn eigen klant in de groep kwijt is.
    eis("viewer ziet in een groep alleen zijn eigen klant", g.groepsleden.rijen === 1, `kreeg ${g.groepsleden.rijen}`),
    eis("viewer zonder klant ziet geen account", g.zonderKlant.accounts.rijen === 0, `kreeg ${g.zonderKlant.accounts.rijen}`),
    eis("viewer zonder klant ziet geen fact_core", g.zonderKlant.factCore.rijen === 0, `kreeg ${g.zonderKlant.factCore.rijen}`),
  ];
  if (g.indelingen) {
    eisen.push(
      eis("viewer ziet de indeling van zijn klant", g.indelingen.eigenKlant.rijen === 1, `kreeg ${g.indelingen.eigenKlant.rijen}`),
      eis("viewer ziet de indeling van een andere klant van zijn bureau niet", g.indelingen.andereKlant.rijen === 0, `kreeg ${g.indelingen.andereKlant.rijen}`),
      eis("viewer ziet de bureaustandaard van zijn bureau", g.indelingen.bureaustandaard.rijen === 1, `kreeg ${g.indelingen.bureaustandaard.rijen}`),
    );
  }
  for (const s of g.schrijven) {
    eisen.push(eis(`viewer kan niet: ${s.label}`, s.effect === false,
      s.effect ? `het staat erin (http ${s.status})` : `geweigerd (http ${s.status})`));
  }
  return { gemeten: true, eisen };
}
