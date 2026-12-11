"use client";

// Uitnodigingen en aansluitverzoeken van het eigen bureau, in Beheer (besluit eigenaar 10 december 2026).
//   - De link van de laatst gemaakte uitnodiging (alleen nu te zien: in de database staat hij gehasht), om te
//     kopiëren en te delen. Een nieuw adres krijgt ook de uitnodigingsmail; een bestaand account ziet hem bij de
//     volgende login. De tekst zegt niet welke van de twee het is (de beheerder leert niet of een adres elders
//     een account heeft).
//   - De uitnodigingen met status (open, verlopen, ingetrokken, geaccepteerd), wanneer, en intrekken.
//   - Open aansluitverzoeken op e-maildomein: goedkeuren met een rol (geen meekijker, geen admin:
//     ROLLEN_VIA_VERZOEK) of afwijzen.
// Zonder migratie 139 (beschikbaar: false) staat de sectie er niet.

import { useCallback, useEffect, useState } from "react";
import { ALL_CLIENTS, ROLLEN_VIA_VERZOEK, ROL_LABEL, scopeFor, type Role } from "@/lib/auth/roles";
import { useKlanten } from "@/lib/clients";

type Uitnodiging = { id: string; email: string; rol: Role; status: "open" | "verlopen" | "ingetrokken" | "geaccepteerd"; aangemaaktOp: string; verlooptOp: string };
type Verzoek = { id: string; email: string; aangevraagdOp: string };

const STATUS: Record<Uitnodiging["status"], string> = { open: "Open", verlopen: "Verlopen", ingetrokken: "Ingetrokken", geaccepteerd: "Geaccepteerd" };
const DATUM = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", year: "numeric" });

export function UitnodigingenSectie({ nieuweLink, ververs }: { nieuweLink: { email: string; link: string } | null; ververs: number }) {
  const [beschikbaar, setBeschikbaar] = useState(false);
  const [uitnodigingen, setUitnodigingen] = useState<Uitnodiging[]>([]);
  const [verzoeken, setVerzoeken] = useState<Verzoek[]>([]);
  const [melding, setMelding] = useState<string | null>(null);
  const [gekopieerd, setGekopieerd] = useState(false);
  const [rolPer, setRolPer] = useState<Record<string, Role>>({});
  const [klantenPer, setKlantenPer] = useState<Record<string, string[]>>({});
  const { klanten } = useKlanten();

  const [herlaad, setHerlaad] = useState(0);
  const laad = useCallback(() => setHerlaad((n) => n + 1), []);

  useEffect(() => {
    let weg = false;
    Promise.all([
      fetch("/api/admin/uitnodigingen").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/admin/aansluitverzoeken").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([u, v]) => {
      if (weg) return;
      setBeschikbaar(Boolean(u?.beschikbaar));
      setUitnodigingen((u?.uitnodigingen ?? []) as Uitnodiging[]);
      setVerzoeken((v?.verzoeken ?? []) as Verzoek[]);
    });
    return () => { weg = true; };
  }, [herlaad, ververs]);

  if (!beschikbaar) return null;

  async function trekIn(id: string) {
    setMelding(null);
    const res = await fetch("/api/admin/uitnodigingen", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
    }).catch(() => null);
    if (!res?.ok) setMelding("Intrekken lukte niet.");
    laad();
  }

  async function besluit(id: string, keuze: "goedkeuren" | "afwijzen") {
    setMelding(null);
    const rol = rolPer[id] ?? "performance_marketeer";
    const res = await fetch("/api/admin/aansluitverzoeken", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, besluit: keuze, rol, klanten: klantenPer[id] ?? [] }),
    }).catch(() => null);
    const b = (await res?.json().catch(() => null)) as { error?: string } | null;
    if (!res?.ok) setMelding(b?.error ?? "Dat lukte niet.");
    laad();
  }

  async function kopieer(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setGekopieerd(true);
    } catch {
      setGekopieerd(false);
    }
  }

  return (
    <section data-uitnodigingen className="mb-8 rounded-lg border border-border bg-card p-4">
      <h2 className="mb-3 text-lead font-semibold text-brand-gray">Uitnodigingen en verzoeken</h2>

      {nieuweLink && (
        <div data-uitnodigingslink className="mb-4 rounded-md border border-border bg-gray-50/70 p-3">
          <p className="mb-1 text-body text-brand-gray">
            De uitnodiging voor {nieuweLink.email} staat klaar, 7 dagen geldig. Deel deze link; heeft het adres nog geen
            account, dan krijgt het ook een mail. De link is alleen nu te zien.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input readOnly value={nieuweLink.link} className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 font-mono text-meta" />
            <button type="button" onClick={() => kopieer(nieuweLink.link)} className="rounded-md border border-border px-3 py-1 text-meta text-brand-gray hover:bg-gray-50">
              {gekopieerd ? "Gekopieerd" : "Kopieer link"}
            </button>
          </div>
        </div>
      )}

      {verzoeken.length > 0 && (
        <div data-aansluitverzoeken className="mb-4">
          <h3 className="mb-2 text-body font-semibold text-brand-gray">Vragen om toegang</h3>
          <ul className="space-y-2">
            {verzoeken.map((v) => {
              const rol = rolPer[v.id] ?? "performance_marketeer";
              const perKlant = scopeFor(rol, []) !== ALL_CLIENTS;
              return (
                <li key={v.id} className="rounded-md border border-border p-3">
                  <p className="text-body text-brand-gray">{v.email} <span className="text-meta text-muted-foreground">sinds {DATUM.format(new Date(v.aangevraagdOp))}</span></p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Rol"
                      value={rol}
                      onChange={(e) => setRolPer((h) => ({ ...h, [v.id]: e.target.value as Role }))}
                      className="rounded-md border border-border bg-background px-2 py-1 text-meta"
                    >
                      {ROLLEN_VIA_VERZOEK.map((r) => <option key={r} value={r}>{ROL_LABEL[r]}</option>)}
                    </select>
                    <button type="button" onClick={() => besluit(v.id, "goedkeuren")} className="rounded-md bg-brand-blue-ink px-3 py-1 text-meta font-medium text-white">Toelaten</button>
                    <button type="button" onClick={() => besluit(v.id, "afwijzen")} className="rounded-md border border-border px-3 py-1 text-meta text-brand-gray hover:bg-gray-50">Afwijzen</button>
                  </div>
                  {perKlant && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {klanten.map((k) => (
                        <label key={k.id} className="flex items-center gap-1 text-meta text-brand-gray">
                          <input
                            type="checkbox"
                            checked={(klantenPer[v.id] ?? []).includes(k.id)}
                            onChange={() => setKlantenPer((h) => {
                              const nu = h[v.id] ?? [];
                              return { ...h, [v.id]: nu.includes(k.id) ? nu.filter((x) => x !== k.id) : [...nu, k.id] };
                            })}
                          />
                          {k.name}
                        </label>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-meta text-muted-foreground">Meekijkers en admins nodig je uit; via een verzoek kan dat niet.</p>
        </div>
      )}

      {uitnodigingen.length === 0 ? (
        <p className="text-body text-muted-foreground">Nog geen uitnodigingen.</p>
      ) : (
        <ul className="divide-y divide-border">
          {uitnodigingen.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="truncate text-body text-brand-gray">{u.email}</p>
                <p className="text-meta text-muted-foreground">
                  {ROL_LABEL[u.rol]} · {STATUS[u.status]} · uitgenodigd {DATUM.format(new Date(u.aangemaaktOp))}
                  {u.status === "open" ? `, geldig tot ${DATUM.format(new Date(u.verlooptOp))}` : ""}
                </p>
              </div>
              {u.status === "open" && (
                <button type="button" onClick={() => trekIn(u.id)} className="rounded-md border border-border px-3 py-1 text-meta text-brand-gray hover:bg-gray-50">Intrekken</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {melding && <p className="mt-2 text-meta text-red-600">{melding}</p>}
    </section>
  );
}
