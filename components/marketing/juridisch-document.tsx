import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { notFound } from "next/navigation";
import { INTERNE_LINKS, type Taal } from "@/lib/juridisch/plaatshouders";
import { anker, koppenUitMarkdown, platteTekst } from "@/lib/weergave/inhoudsopgave";

// De juridische tekst (docs/juridisch/*.md, ingevuld door lib/juridisch/documenten.ts) in de
// marketingopmaak. Server component: geen client-JS. Geen `prose`: de marketingtokens rechtstreeks,
// zodat de pagina eruitziet als de blogartikelen.
//
// skipHtml: de bron is markdown; rauwe HTML zou anders als tekst of als element doorkomen.
// whitespace-pre-line op <p>: het contactblok (paragraaf 12 van het privacybeleid) staat op drie regels
// in één alinea; alle andere alinea's in de bronnen staan op één regel. Twee talen: alleen het
// toegankelijke label van het tabelkader verschilt (de tekst zelf komt uit de bron van die taal). Tabellen scrollen in hun eigen kader, zodat de
// pagina op 390 px niet zijwaarts scrollt.

const urlTransform = (url: string): string => INTERNE_LINKS[url] ?? defaultUrlTransform(url);

function componenten(tabelLabel: string): Components {
  return {
    h1: ({ node: _node, ...p }) => <h1 {...p} className="font-marketing-heading text-3xl font-extrabold leading-tight text-off-white sm:text-4xl" />,
    // Een anker per kop, voor de inhoudsopgave bovenaan (#92); scroll-mt zodat de kop niet onder de
    // vaste kopbalk van de marketinglaag valt.
    h2: ({ node: _node, ...p }) => <h2 {...p} id={anker(platteTekst(p.children))} className="mt-12 scroll-mt-24 font-marketing-heading text-xl font-bold text-off-white" />,
    h3: ({ node: _node, ...p }) => <h3 {...p} className="mt-8 text-lg font-semibold text-off-white" />,
    p: ({ node: _node, ...p }) => <p {...p} className="mt-4 whitespace-pre-line text-base leading-relaxed text-off-white/70" />,
    ul: ({ node: _node, ...p }) => <ul {...p} className="mt-4 list-disc space-y-2 pl-5 text-off-white/70" />,
    ol: ({ node: _node, ...p }) => <ol {...p} className="mt-4 list-decimal space-y-2 pl-5 text-off-white/70" />,
    li: ({ node: _node, ...p }) => <li {...p} className="leading-relaxed" />,
    strong: ({ node: _node, ...p }) => <strong {...p} className="font-semibold text-off-white" />,
    em: ({ node: _node, ...p }) => <em {...p} className="italic" />,
    a: ({ node: _node, href, ...p }) => {
      const extern = typeof href === "string" && /^https?:\/\//i.test(href);
      return (
        <a
          {...p}
          href={href}
          className="text-neon-indigo underline underline-offset-2 hover:text-off-white"
          {...(extern ? { rel: "noopener noreferrer" } : {})}
        />
      );
    },
    // Het scrollkader is een benoemde regio met tabIndex 0: anders komt een toetsenbordgebruiker er in
    // Safari niet in en blijft de derde kolom op 390 px buiten beeld (axe: scrollable-region-focusable).
    // De focusrand komt van :focus-visible in de marketing-scope (globals.css).
    // [overflow-wrap:normal] op de tabel: een geërfde "anywhere" maakt de min-content van elke kolom één
    // teken breed, en dan breekt de automatische tabelindeling samenstellingen midden in het woord.
    table: ({ node: _node, ...p }) => (
      <div tabIndex={0} role="region" aria-label={tabelLabel} className="mt-6 overflow-x-auto rounded-[6px] border border-off-white/10">
        <table {...p} className="w-full min-w-[36rem] border-collapse text-left text-sm [overflow-wrap:normal]" />
      </div>
    ),
    th: ({ node: _node, ...p }) => <th {...p} className="bg-midnight-slate-raised px-3 py-2 align-top font-semibold text-off-white" />,
    td: ({ node: _node, ...p }) => <td {...p} className="border-t border-off-white/10 px-3 py-2 align-top text-off-white/70" />,
    hr: ({ node: _node, ...p }) => <hr {...p} className="my-10 border-off-white/10" />,
  };
}

const COMPONENTEN: Record<Taal, Components> = Object.freeze({
  nl: componenten("Tabel, scrolt zijwaarts"),
  en: componenten("Table, scrolls horizontally"),
});

/**
 * De hele pagina (/privacy, /privacy/en, /voorwaarden): een 404 als het document niet publiceerbaar is, anders
 * precies doc.markdown. Hier en niet in page.tsx, zodat de test beide takken kan renderen (een page.tsx
 * mag geen eigen exports hebben). break-word en niet anywhere: lange tokens (e-mailadressen) breken nog,
 * zonder de min-content van de tabelkolommen te veranderen.
 */
export function JuridischePagina({ doc }: { doc: { publiceerbaar: boolean; markdown: string; taal?: Taal } }) {
  if (!doc.publiceerbaar) notFound();
  return (
    <article lang={doc.taal ?? "nl"} className="mx-auto max-w-2xl px-6 pt-14 pb-20 [overflow-wrap:break-word] sm:pt-20">
      <JuridischDocument markdown={doc.markdown} taal={doc.taal ?? "nl"} />
    </article>
  );
}

export function JuridischDocument({ markdown, taal = "nl" }: { markdown: string; taal?: Taal }) {
  // De inhoudsopgave uit de koppen van de bron (#92): de .md's blijven zoals ze zijn, en de opbouw
  // NL/EN (lib/juridisch/__juridisch_test.ts) dus ook. Hij staat na de inleiding, vóór de eerste
  // genummerde kop; zonder minstens drie koppen geen opgave.
  const koppen = koppenUitMarkdown(markdown);
  const eersteKop = markdown.search(/^##\s/m);
  const md = (tekst: string) => (
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={urlTransform} components={COMPONENTEN[taal]}>
      {tekst}
    </ReactMarkdown>
  );
  if (koppen.length < 3 || eersteKop < 0) return md(markdown);
  return (
    <>
      {md(markdown.slice(0, eersteKop))}
      <nav aria-label={taal === "en" ? "Contents" : "Inhoud"} className="mt-8 rounded-[6px] border border-off-white/10 px-4 py-3" data-inhoudsopgave>
        <p className="text-sm font-semibold text-off-white">{taal === "en" ? "Contents" : "Inhoud"}</p>
        <ol className="mt-2 space-y-1 text-sm">
          {koppen.map((k) => (
            <li key={k.anker}><a href={`#${k.anker}`} className="text-off-white/70 underline-offset-2 hover:text-off-white hover:underline">{k.tekst}</a></li>
          ))}
        </ol>
      </nav>
      {md(markdown.slice(eersteKop))}
    </>
  );
}
