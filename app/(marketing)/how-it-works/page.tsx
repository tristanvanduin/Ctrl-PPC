import type { Metadata } from "next";
import Link from "next/link";
import { CANONIEK_DOMEIN } from "@/lib/domein";
import { LOOP_STAGES } from "@/lib/marketing/loop";
import { kanaalRegel } from "@/lib/marketing/tiers";
import { DecisionLoop } from "@/components/marketing/decision-loop";
import { DecisionLoopRing } from "@/components/marketing/decision-loop-ring";
import { QualityGateMatrix } from "@/components/marketing/quality-gate-matrix";
import { ContextChips } from "@/components/marketing/context-chips";
import { DeliverableExample } from "@/components/marketing/deliverable-example";
import { PrimaryCta } from "@/components/marketing/primary-cta";

// The dedicated "how it works" page, requested after the user shared three AI-generated reference
// diagrams of the Data -> Analyse -> Decision -> Execution -> Evaluation -> Learning loop and
// asked for a real, native version -- "dit is de core van Ctrl PPC... dit is noodzakelijk." Every
// stage's copy is checked against the real pipeline in lib/marketing/loop.ts's header comment,
// including two claims from the reference images that turned out not to hold (God View does not
// belong in this loop; the engine does not apply past learnings automatically yet). This page is
// the deep version; the homepage's ExecutionNode stays the compact teaser and links here.
//
// RING ADDED (same day, second pass): the first version of this page had only the vertical 1-6
// list below. The user pushed back correctly -- "willen we het in een stappenplan... of willen we
// het in een soort loop? want het is een loop" -- a numbered list with an end reads as a sequence,
// and the whole mechanism is that it does not end. DecisionLoopRing is the actual closed shape;
// the vertical list stays for the depth a circle has no room for.
export const metadata: Metadata = {
  title: "How It Works: The Decision Loop | Ctrl PPC",
  description:
    "Data, analysis, a 9-gate decision, execution you control, and a record kept for the next decision. Evaluation against the change history is built, not switched on yet. The real mechanism behind Ctrl PPC, stage by stage.",
  alternates: { canonical: "/how-it-works" },
  openGraph: {
    title: "How It Works: The Decision Loop | Ctrl PPC",
    description:
      "Data, analysis, a 9-gate decision, execution you control, and a record kept for the next decision. The real mechanism, stage by stage.",
    type: "website",
  },
};

// HowTo-structured data: dezelfde zes stadia als machineleesbare stappen. Legitiem hier -- dit IS
// een stap-voor-stap-proces, geen kunstmatig in stappen geknipte marketingtekst.
const HOW_TO_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "HowTo",
  name: "How the Ctrl PPC decision loop works",
  description: "The six-stage loop from raw account data to a recorded, learned-from decision.",
  step: LOOP_STAGES.map((s) => ({
    "@type": "HowToStep",
    position: Number(s.stap),
    name: s.naam,
    text: `${s.pitch} ${s.detail}`,
    url: `https://${CANONIEK_DOMEIN}/how-it-works#${s.id}`,
  })),
};

export default function HowItWorksPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 pt-14 pb-20 sm:pt-20">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(HOW_TO_JSON_LD) }}
      />
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-neon-indigo">How It Works</p>
        <h1 className="mt-4 font-marketing-heading text-3xl font-extrabold text-off-white sm:text-4xl md:text-5xl">
          The loop behind every decision
        </h1>
        <p className="mt-4 text-off-white/60">
          Not a dashboard you interpret. A loop that reads your accounts, forms a hypothesis,
          checks it against nine gates, hands it to you to execute, and keeps it on record for the
          next decision. Checking what actually happened afterwards is built, but not switched on
          yet.
        </p>
      </div>

      {/* Three Layers, added 12 August 2026 from the positioning strategy doc: frames where the
          loop below actually lives, without touching the loop content itself (verified against
          lib/marketing/loop.ts and deliberately excludes God View - see that file's header
          comment on why God View is not part of this loop). God View copy stays honest about
          scope: the cross-tenant version does not exist yet, only single-agency/platform-admin
          views (components/terminal/god-mode.tsx, agency-god-view.tsx) and the not-built
          "God View" module in the Intelligence Store on /pricing.

          Layer 1 text updated 12 August 2026: said "unlimited accounts, no cap", which stopped
          being true once lib/marketing/foundation-cap.ts shipped (50 agencies at a time during
          launch). Found via an "unlimited" grep sweep across app/(marketing), same overclaim
          class already fixed once on the FAQ page. Still true and now said explicitly: unlimited
          per agency, the cap is on new agencies during launch, not on what one account can do.

          4 December 2026: "Free and unlimited per agency" became "Free, with no fee per account" --
          "unlimited" is on the banned list in lib/marketing/__marketing_eerlijk_test.ts. Layer 3
          now carries the opt-in/API-terms caveat (see lib/marketing/modules.ts, God View). The hero
          no longer says the loop "confirms what actually happened": /api/cron/evaluate-hypotheses
          is not in vercel.json and has never scored a hypothesis.

          50 -> 15 (15 August 2026): see lib/marketing/foundation-cap.ts for why.

          Second pass, 4 December 2026. Layer 1 said "Microsoft Ads coming soon" while the Microsoft
          sync is as far along as Meta and LinkedIn (see the header of lib/marketing/tiers.ts); the
          channel list now comes from ADVERTENTIEKANALEN, with the same "not yet tested on a live
          account" caveat for all three. Layer 2 was "Auto-SOP ... and learns from what happened":
          /api/cron/trigger-sops and the evaluator are not in vercel.json, so nothing runs on its
          own and nothing has been learned from an outcome. The metadata promised "evaluation
          against real change history, and learning that closes the loop" for the same reason. */}
      <div className="mt-14 grid gap-6 sm:grid-cols-3">
        <div className="rounded-[6px] border border-off-white/10 bg-midnight-slate-raised/50 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">Layer 1 - Foundation</p>
          <p className="mt-2 text-sm text-off-white/60">
            Connect {kanaalRegel()}. See what happened: dashboarding, forecasting, KPI monitoring.
            Free, with no fee per account, capped at 15 agencies during launch.
          </p>
        </div>
        <div className="rounded-[6px] border border-neon-indigo/30 bg-midnight-slate-raised/50 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-neon-indigo">Layer 2 - SOP analyses</p>
          <p className="mt-2 text-sm text-off-white/60">
            The loop below. Reads the data, forms a hypothesis, checks it against nine gates, and
            hands it to you to execute. During the pilot an analysis runs on request; scheduled runs
            and checking the outcome afterwards are built, but not switched on yet.
          </p>
        </div>
        <div className="rounded-[6px] border border-off-white/10 bg-midnight-slate-raised/50 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">Layer 3 - God View</p>
          <p className="mt-2 text-sm text-off-white/60">
            Planned: anonymized market intelligence from agencies that opt in, only within
            data-processing terms and each ad platform&apos;s API terms. Not a live feature today.
          </p>
        </div>
      </div>
      <p className="mt-4 text-center text-sm text-off-white/40">
        Every connected account starts on Foundation, free. The loop below runs on accounts covered
        by SOP analyses, from the Core tier up.{" "}
        <Link href="/pricing" className="font-semibold text-neon-indigo hover:underline">
          See pricing
        </Link>.
      </p>

      <div className="mt-14">
        <DecisionLoopRing />
      </div>

      <div className="mt-16">
        <p className="text-center text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">
          The same loop, in depth
        </p>
        <div className="mt-8">
          <DecisionLoop />
        </div>
      </div>

      {/* Illustraties bij twee specifieke stadia, met al gebouwde componenten -- geen nieuwe
          visuals nodig voor wat de homepage al correct laat zien. Niet alle zes stadia krijgen
          hier een eigen "in practice"-uitwerking, alleen Signal en Quality Gate, want alleen
          daarvoor bestaat al een showcase-component (ContextChips, QualityGateMatrix).

          LABELS HERZIEN (15 augustus 2026, "waar is stage 2, is het niet gek dat je van 1 naar 3
          gaat?"): stonden hier als "Stage 01, in practice" / "Stage 03, in practice" -- expliciet
          genummerd, wat een lezer een doorlopende reeks laat verwachten. Het overslaan van stage 2
          (Hypothesis, wel behandeld in de loop hierboven, alleen zonder eigen showcase-component)
          las daardoor als een fout, ook al was het bewust. Herschreven naar wat elk blok toont in
          plaats van welk stadiumnummer het is, zelfde patroon als "The deliverable, in practice"
          verderop -- geen nummer meer om over te struikelen. */}
      <div className="mt-16 space-y-14">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">
            The signal, in practice
          </p>
          <p className="mt-2 text-sm text-off-white/60">
            Every signal carries where it came from, not just what it says.
          </p>
          <div className="mt-4">
            <ContextChips />
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">
            The quality gates, in practice
          </p>
          <p className="mt-2 text-sm text-off-white/60">
            The nine gates a hypothesis has to clear, running against a real example.
          </p>
          <div className="mt-4">
            <QualityGateMatrix />
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-off-white/40">
            The deliverable, in practice
          </p>
          <p className="mt-2 text-sm text-off-white/60">
            What you actually learn about each channel, validated by the same quality gates. One document, not a report per channel.
          </p>
          <div className="mt-4">
            <DeliverableExample />
          </div>
        </div>
      </div>

      {/* Ultimate Positioning uit Strategie_v3.pdf (p.11), 12 augustus 2026 -- geen nieuwe claim,
          dezelfde zes loop-stadia hierboven in vier woorden samengevat: wat gebeurde er (Signal),
          waarom (Hypothesis/Quality Gate), wat nu (Execution), welke impact (Attribution/Agency
          Memory). "Ads To Impact" en de rest van de positioneringstaal expliciet niet gebruikt --
          zie eerder gesprek over de herkomst van die term. */}
      <p className="mx-auto mt-16 max-w-xl text-center text-sm text-off-white/50">
        What happened. Why it happened. What to do next. What impact that decision creates. At
        scale, across every account.
      </p>

      <div className="mt-8 flex flex-col items-center gap-3 border-t border-off-white/10 pt-10 text-center">
        <p className="text-off-white/60">See the loop run against your own accounts.</p>
        <PrimaryCta>Request a demo</PrimaryCta>
      </div>
    </div>
  );
}
