import type { Metadata } from "next";
import { FaqAccordion, type FaqItem } from "@/components/marketing/faq-accordion";
import { PrimaryCta } from "@/components/marketing/primary-cta";

// Fase 7, Task 3: FAQ. De antwoorden over privacy, RLS en observatie-vs-executie beschrijven
// hoe het platform daadwerkelijk werkt (Row Level Security per bureau, en een leeslaag zonder
// een enkele schrijfaanroep naar een advertentieplatform), geen marketingtaal die losstaat van
// de implementatie. Naar het Engels vertaald voor de Blueprint v2.0-brief; feitelijke inhoud
// ongewijzigd, alleen de taal.
//
// EERLIJKHEIDSRONDE (4 december 2026): vier antwoorden beloofden iets dat niet draait of niet mag.
// (1) "compares the baseline to the measured result": de evaluator (/api/cron/evaluate-hypotheses)
// is gebouwd maar staat niet in vercel.json en heeft nog nooit een hypothese beoordeeld. (2) "This
// runs on every SOP analysis": analyses draaien alleen op verzoek, niet gepland. (3) "aggregated,
// anonymized benchmarks ... across clients": bestaat niet, en botst met de verwerkersrol en
// mogelijk met de Google Ads API-voorwaarden. (4) "free and unlimited ... forever": er is een
// launch-cap en geen voorwaarde die "forever" draagt. Elk punt staat met bron in
// docs/marketing-claims.md; lib/marketing/__marketing_eerlijk_test.ts houdt de zinnen buiten de
// marketingbronnen.
//
// MICROSOFT (4 december 2026, tweede ronde): de antwoorden noemden Google, Meta en LinkedIn en
// lieten Microsoft weg alsof daar geen code voor was. De Microsoft-sync is even ver als die van Meta
// en LinkedIn (zie de kop van lib/marketing/tiers.ts) en staat nu in dezelfde opsommingen. Het
// Microsoft Advertising-API rekent net als de andere drie niets per account.
export const metadata: Metadata = {
  title: "FAQ: Ctrl PPC",
  description: "Frequently asked questions about data privacy, RLS, and the difference between observation and automatic execution.",
  alternates: { canonical: "/faq" },
  openGraph: {
    title: "FAQ: Ctrl PPC",
    description: "Frequently asked questions about data privacy, RLS, and the difference between observation and automatic execution.",
    type: "website",
  },
};

const VRAGEN: FaqItem[] = [
  {
    vraag: "Does Ctrl PPC change anything in my ad accounts itself?",
    antwoord:
      "No. Ctrl PPC reads your accounts and proposes hypotheses, but never executes anything itself in " +
      "Google Ads, Meta, LinkedIn, or Microsoft Ads. Whoever accepts a hypothesis makes the change themselves in the " +
      "platform. The attribution step of the Decision Framework is built to observe what changed in the " +
      "account and link it back to the hypothesis that predicted it; that step is not switched on yet. " +
      "Either way it is observation, never automatic execution.",
  },
  {
    vraag: "How is my data isolated from other clients and other agencies?",
    antwoord:
      "Through Row Level Security (RLS) in the database itself, not just a check in the application. " +
      "Every row is tied to a client and an agency, and the database refuses to show a row to anyone " +
      "without access to it, regardless of what query the application sends.",
  },
  {
    vraag: "Is my ad data shared with other clients or used to train other accounts?",
    antwoord:
      "No. Every account is tied to exactly one client and one agency, and stays within that boundary. " +
      "Ctrl PPC does not combine one client's data with another's, and does not train models on it. To " +
      "write an analysis, the account figures it needs are sent to third-party AI model providers " +
      "through a routing service; ask us for the current list of sub-processors and their retention terms.",
  },
  {
    vraag: "How do I know if an accepted hypothesis actually worked?",
    antwoord:
      "Every hypothesis has an expected result, a measurable metric, and a timeframe. The evaluation " +
      "step is built to measure the result against that expectation once the timeframe ends, and to " +
      "check the platform's change history for whether the change was actually made, so a coincidental " +
      "move in the numbers does not count as confirmation. That automatic evaluation is not switched " +
      "on yet: today an accepted hypothesis is recorded with its expectation, not yet scored.",
  },
  {
    vraag: "Does this work if I am only active on one channel?",
    antwoord:
      "Yes. Each channel (Google, Meta, LinkedIn, Microsoft) delivers its own signals independently of the others. " +
      "More channels give a broader picture, but are not required to get started.",
  },
  {
    vraag: "Is this suitable for an agency with multiple clients?",
    antwoord:
      "Yes, that is the starting point: every client account of an agency stays isolated through RLS, and " +
      "an agency also gets its own agency-wide view across all its clients, without each extra client " +
      "requiring a separate invoice or a separate integration.",
  },
  {
    vraag: "Why is Foundation free?",
    antwoord:
      "Reading an ad account costs us no per-account fee to the platforms themselves - Google, Meta, " +
      "LinkedIn, and Microsoft do not charge for API access - so we do not charge one either. Foundation gives you the " +
      "dashboard, forecast, and KPI monitoring with no fee per account, channel, or user; you only pay " +
      "when you want the engine to explain why something happened, not just what happened. Like every " +
      "plan during the pilot, Foundation is offered on today's terms, not as a lifetime guarantee. During " +
      "this launch phase we cap Foundation " +
      "at 15 licenses at a time, to scale our own API usage and database capacity deliberately alongside " +
      "real revenue - not a one-time first-come-first-served batch. Whether you are a freelancer, an in-house team, or an " +
      "agency with dozens of client accounts, that is one license either way. A slot opens up whenever an " +
      "existing Foundation license upgrades, or as we raise the cap; it is never a permanent cutoff on " +
      "what an existing license can connect.",
  },
  {
    vraag: "How do you avoid blaming the account when the real cause is the market?",
    antwoord:
      "Before Ctrl PPC concludes an account got worse, the analysis checks the account's own context: " +
      "seasonal patterns, business events, budget changes, and recent tracking changes, against the " +
      "forecast engine and change history. For example, a drop in leads because market-wide search " +
      "demand fell 28% gets flagged as a " +
      "demand shift, not an account failure. These checks are part of the SOP analysis itself, not a " +
      "separate purchase. During the pilot, analyses run on request; scheduled runs are not switched on yet.",
  },
];

// FAQPage-structured data: dezelfde vragen/antwoorden als hierboven, machineleesbaar. Dit is
// wat Google's FAQ-rich-results leest en wat een AI-antwoordmachine (ChatGPT, Perplexity) het
// makkelijkst letterlijk kan citeren -- geen aparte tekst, gewoon VRAGEN zelf als JSON-LD.
function faqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: VRAGEN.map((v) => ({
      "@type": "Question",
      name: v.vraag,
      acceptedAnswer: { "@type": "Answer", text: v.antwoord },
    })),
  };
}

export default function FaqPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 pt-14 pb-20 sm:pt-20">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd()) }}
      />
      <div className="text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-neon-indigo">FAQ</p>
        <h1 className="mt-4 font-marketing-heading text-3xl font-extrabold text-off-white sm:text-4xl">
          Frequently asked questions
        </h1>
      </div>
      <div className="mt-12">
        <FaqAccordion items={VRAGEN} />
      </div>

      {/* Zonder deze afsluiting was FAQ een doodlopende pagina: geen enkele link naar /demo of
          /pricing binnen de content, alleen de nav bovenaan (audit, 11 augustus 2026). Iemand die
          hier klaar leest is precies degene die overtuigd genoeg is om een volgende stap te zetten. */}
      <div className="mt-16 flex flex-col items-center gap-4 text-center">
        <p className="text-off-white/60">Still have a question this page did not answer?</p>
        <PrimaryCta>Talk to us</PrimaryCta>
      </div>
    </div>
  );
}
