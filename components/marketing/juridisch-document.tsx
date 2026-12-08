import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { INTERNE_LINKS } from "@/lib/juridisch/plaatshouders";

// De juridische tekst (docs/juridisch/*.md, ingevuld door lib/juridisch/documenten.ts) in de
// marketingopmaak. Server component: geen client-JS. Geen `prose`: de marketingtokens rechtstreeks,
// zodat de pagina eruitziet als de blogartikelen.
//
// skipHtml: de bron is markdown; rauwe HTML zou anders als tekst of als element doorkomen.
// whitespace-pre-line op <p>: het contactblok (sectie 11) staat op vier regels in één alinea; alle
// andere alinea's in beide bronnen staan op één regel. Tabellen scrollen in hun eigen kader, zodat de
// pagina op 390 px niet zijwaarts scrollt.

const urlTransform = (url: string): string => INTERNE_LINKS[url] ?? defaultUrlTransform(url);

const COMPONENTEN: Components = {
  h1: ({ node: _node, ...p }) => <h1 {...p} className="font-marketing-heading text-3xl font-extrabold leading-tight text-off-white sm:text-4xl" />,
  h2: ({ node: _node, ...p }) => <h2 {...p} className="mt-12 font-marketing-heading text-xl font-bold text-off-white" />,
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
  table: ({ node: _node, ...p }) => (
    <div className="mt-6 overflow-x-auto rounded-[6px] border border-off-white/10">
      <table {...p} className="w-full min-w-[36rem] border-collapse text-left text-sm" />
    </div>
  ),
  th: ({ node: _node, ...p }) => <th {...p} className="bg-midnight-slate-raised px-3 py-2 align-top font-semibold text-off-white" />,
  td: ({ node: _node, ...p }) => <td {...p} className="border-t border-off-white/10 px-3 py-2 align-top text-off-white/70" />,
  hr: ({ node: _node, ...p }) => <hr {...p} className="my-10 border-off-white/10" />,
};

export function JuridischDocument({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={urlTransform} components={COMPONENTEN}>
      {markdown}
    </ReactMarkdown>
  );
}
