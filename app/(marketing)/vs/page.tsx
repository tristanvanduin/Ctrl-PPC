import type { Metadata } from "next";
import Link from "next/link";
import { Clock } from "lucide-react";
import { KILL_SHOT_ROWS, SUCCESS_TAX_EXAMPLES, toonbareVoorbeelden } from "@/lib/marketing/comparison";
import { KillShotRowBlock } from "@/components/marketing/kill-shot-row";
import { PrimaryCta } from "@/components/marketing/primary-cta";

// The comparison page against dashboard-first PPC tools. It names no competitor in its own text:
// a named platform only appears through SUCCESS_TAX_EXAMPLES in lib/marketing/comparison.ts, with a
// source URL and a check date, and only while that check is recent (toonbareVoorbeelden). That list
// is empty since 4 December 2026 (see below).
//
// Canonical stays relative (resolved via metadataBase in app/layout.tsx, same as every other
// marketing page), not hardcoded to www -- CANONIEK_DOMEIN is non-www, and
// middleware.ts documents a past production incident from a www redirect that was removed. A
// hardcoded www canonical here would put this one page on a different canonical scheme than the
// rest of the site. See lib/marketing/comparison.ts for why rows 3 and 4 of the table are worded
// the way they are -- the source brief's "autonomous execution" framing contradicts the FAQ and
// was not published as-is.
//
// NAMED COMPETITORS REMOVED (4 December 2026): the metadata named Optmyzr and Triple Whale next to
// "stop paying the success tax", and the cards below named eight platforms with pricing claims that
// had no source URL and had not been rechecked since 12 August 2026. Comparative advertising has to
// be verifiable (art. 6:194a BW). The metadata names no one now; the cards only render through
// toonbareVoorbeelden (source + check date, at most 180 days old), with both shown on the card.
// The list is empty until someone rechecks a platform's own pricing page. See
// docs/marketing-claims.md.
//
// TITLE FIX (audit, 11 August 2026): this metadata originally said "The Autonomous Decision
// Engine" -- the same claim rows 3/4 were reworded to avoid, just left standing in the one place
// search engines and AI answer engines actually quote verbatim. The FAQ states plainly that Ctrl
// PPC "never executes anything itself." A title contradicting the page's own body copy is worse
// than the claim it replaces, so it is gone from both the title and openGraph.title.
//
// Row and Success Tax card titles were <p> tags styled as headings, same audit pass: promoted to
// <h3> under this page's <h1> so the heading outline matches the visual one.
//
// REPOSITIONING (11 August 2026): title and H1 said "Decisioning, Not Dashboards" / "The
// Alternative to the Dashboard Illusion" -- an absolute claim that does not survive contact with
// /pricing, which offers the dashboard itself for free on every tier. Changed to "Not Just
// Dashboards" / "Beyond the Dashboard Layer": the point is not that dashboards are fake, it is that
// a dashboard alone is not a decision.
//
// REVALIDATE (4 December 2026): nothing on this page reads cookies or headers, so it is rendered at
// build time, and toonbareVoorbeelden(..., new Date()) would judge the 180-day limit only at the
// build. A card would then stay up past its limit until the next deploy -- exactly the silent
// ageing the rule exists to prevent. revalidate = 86400 re-renders it at most a day later (route
// segment config, previous caching model; cacheComponents is not on in next.config.ts). The value
// has to be a literal, Next reads it statically. lib/marketing/__marketing_eerlijk_test.ts checks it.
export const revalidate = 86400;

export const metadata: Metadata = {
  title: "How Ctrl PPC Compares | Not Just Dashboards",
  description:
    "Flat tier pricing instead of pricing by ad spend, and a decision engine on top of the dashboard, not instead of it. How Ctrl PPC differs from dashboard-first PPC tools.",
  alternates: { canonical: "/vs" },
  openGraph: {
    title: "How Ctrl PPC Compares | Not Just Dashboards",
    description:
      "Flat tier pricing instead of pricing by ad spend, and a decision engine on top of the dashboard.",
    type: "website",
  },
};

export default function VsPage() {
  const voorbeelden = toonbareVoorbeelden(SUCCESS_TAX_EXAMPLES, new Date());
  return (
    <div className="mx-auto max-w-5xl px-6 pt-14 pb-20 sm:pt-20">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-neon-indigo">Compare</p>
        <h1 className="mt-4 font-marketing-heading text-3xl font-extrabold text-off-white sm:text-4xl md:text-5xl">
          Beyond the Dashboard Layer
        </h1>
        <p className="mt-4 text-off-white/60">
          Some PPC management, attribution, and reporting tools price by ad spend or GMV, and keep
          insights inside a single account. Ctrl PPC includes the dashboard layer free on
          Foundation -- the difference is what happens on top of it.
        </p>
      </div>

      <div className="mt-12 space-y-5">
        {KILL_SHOT_ROWS.map((row) => (
          <KillShotRowBlock key={row.label} row={row} />
        ))}
      </div>

      {voorbeelden.length > 0 && (
      <div className="mt-16">
        <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">
          How spend-based pricing is structured
        </p>
        <p className="mx-auto mt-2 max-w-2xl text-center text-[11px] text-off-white/40">
          Based on each platform's own published pricing page on the date shown, not specific
          current rates. Pricing changes over time - check directly with the platform before deciding.
        </p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {voorbeelden.map((ex) => (
            <div
              key={ex.platform}
              className="rounded-[6px] border border-off-white/10 bg-midnight-slate-raised/50 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-off-white">{ex.platform}</h3>
                <span className="text-[10px] uppercase tracking-wide text-off-white/40">{ex.mechanism}</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-off-white/60" style={{ fontFamily: "var(--font-marketing-mono)" }}>
                {ex.example}
              </p>
              <p className="mt-2 text-[10px] text-off-white/35">
                Checked {ex.gecontroleerdOp} against{" "}
                <a href={ex.bron} rel="noopener nofollow" className="underline hover:text-off-white/60">
                  the platform&apos;s pricing page
                </a>
              </p>
            </div>
          ))}
        </div>
      </div>
      )}

      <div className="mt-14 flex items-center justify-center gap-3 rounded-[6px] border border-copper/30 bg-copper/5 px-6 py-4 text-sm text-off-white/80">
        <Clock className="h-5 w-5 shrink-0 text-copper" aria-hidden />
        <span>
          <strong className="font-semibold text-copper">Flat pricing on every tier:</strong> the price
          does not change with your ad spend. Indicative during the pilot. See{" "}
          <Link href="/pricing" className="font-semibold text-copper underline hover:text-off-white">
            the full breakdown
          </Link>.
        </span>
      </div>

      <div className="mt-10 flex items-center justify-center">
        <PrimaryCta />
      </div>
    </div>
  );
}
