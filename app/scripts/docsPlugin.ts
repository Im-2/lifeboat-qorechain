/**
 * Build-time markdown for the /docs page: `import doc from "./generated/DOCUMENTATION.md?doc"`
 * yields { segments, toc } with HTML already rendered (no markdown parser ships to the browser).
 *
 * - Every heading gets an id and an anchor link; h2/h3 go into the table of contents.
 * - Code blocks are highlighted with highlight.js (Solidity via highlightjs-solidity, bash, ts, json)
 *   and wrapped with a copy button.
 * - `<!-- live:NAME:start --> … <!-- live:NAME:end -->` regions keep a static fallback for GitHub
 *   readers and are replaced on the site by live React components (segment { live: NAME }).
 */
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { Marked, type Tokens } from "marked";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import typescript from "highlight.js/lib/languages/typescript";
import json from "highlight.js/lib/languages/json";
// @ts-expect-error no types
import hljsSolidity from "highlightjs-solidity";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("json", json);
hljsSolidity(hljs);

export interface DocSegment {
  html?: string;
  live?: string;
}
export interface DocToc {
  id: string;
  text: string;
  level: 2 | 3;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "");

export function slug(text: string): string {
  return strip(text)
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

export function renderDoc(md: string): { segments: DocSegment[]; toc: DocToc[]; title: string } {
  const toc: DocToc[] = [];
  const seen = new Map<string, number>();
  let title = "";
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, { tokens, depth }: Tokens.Heading) {
        const inner = this.parser.parseInline(tokens);
        if (depth === 1) {
          title = strip(inner);
          return ""; // the page renders its own serif title
        }
        let id = slug(inner);
        const n = seen.get(id) ?? 0;
        seen.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        if (depth === 2 || depth === 3) toc.push({ id, text: strip(inner), level: depth });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${inner}</h${depth}>\n`;
      },
      code({ text, lang }: Tokens.Code) {
        const l = (lang ?? "").trim().toLowerCase();
        const known = l && hljs.getLanguage(l);
        const body = known ? hljs.highlight(text, { language: l }).value : esc(text);
        return `<div class="code-block" data-lang="${esc(l || "text")}"><button type="button" class="copy" aria-label="Copy code">Copy</button><pre><code class="hljs">${body}</code></pre></div>\n`;
      },
      table(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, t: Tokens.Table) {
        const head = t.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join("");
        const rows = t.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join("")}</tr>`).join("");
        return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });

  // split out live regions first, so their static fallback never reaches the site
  const segments: DocSegment[] = [];
  const re = /<!--\s*live:([a-z-]+):start\s*-->[\s\S]*?<!--\s*live:\1:end\s*-->/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const chunks: (string | { live: string })[] = [];
  while ((m = re.exec(md))) {
    chunks.push(md.slice(last, m.index));
    chunks.push({ live: m[1] });
    last = m.index + m[0].length;
  }
  chunks.push(md.slice(last));
  for (const c of chunks) {
    if (typeof c === "string") {
      if (c.trim()) segments.push({ html: marked.parse(c) as string });
    } else segments.push(c);
  }
  if (/\{\{[^}]*\}\}/.test(md)) throw new Error("DOCUMENTATION.md still contains {{placeholders}}");
  return { segments, toc, title };
}

export interface FaqItem {
  q: string;
  a: string; // inline HTML
}

/** Questions and answers from the "## … FAQ" section: lines of the form `**Question?** Answer`. */
export function extractFaq(md: string): FaqItem[] {
  const m = /^## \d*\.?\s*FAQ\s*$/m.exec(md);
  if (!m) return [];
  const rest = md.slice(m.index + m[0].length);
  const end = rest.search(/^(---|## )/m);
  const body = end === -1 ? rest : rest.slice(0, end);
  const marked = new Marked({ gfm: true });
  const out: FaqItem[] = [];
  for (const para of body.split(/\n\s*\n/)) {
    const mm = /^\*\*(.+?\?)\*\*\s+([\s\S]+)$/.exec(para.trim());
    if (mm) out.push({ q: mm[1].trim(), a: marked.parseInline(mm[2].trim().replace(/\n/g, " ")) as string });
  }
  return out;
}

export function docsPlugin(): Plugin {
  return {
    name: "lifeboat-docs",
    enforce: "pre",
    async resolveId(source, importer) {
      const m = /\.md\?(doc|faq)$/.exec(source);
      if (!m) return null;
      const r = await this.resolve(source.replace(/\?(doc|faq)$/, ""), importer, { skipSelf: true });
      return r ? `${r.id}?${m[1]}` : null;
    },
    load(id) {
      const m = /\.md\?(doc|faq)$/.exec(id);
      if (!m) return null;
      const file = id.replace(/\?(doc|faq)$/, "");
      this.addWatchFile(file);
      const md = readFileSync(file, "utf8");
      return `export default ${JSON.stringify(m[1] === "doc" ? renderDoc(md) : extractFaq(md))};`;
    },
  };
}
