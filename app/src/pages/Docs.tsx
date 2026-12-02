import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import doc from "../generated/DOCUMENTATION.md?doc";
import deployments from "../generated/diana.json";
import { ContractsTable, TransactionsTable, VerifyPanel } from "../components/Live";
import { short } from "../lib/wallet";

const REPO = "https://github.com/Im-2/lifeboat-qorechain";
const EXPLORER = "https://dashboard.qorechain.io/explorer";

const dep = deployments as unknown as {
  contractsTable?: { name: string; address: string }[];
  highlights?: { what: string; hash: string; gasUsed?: string | null; lane: string }[];
};

const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
const addrUrl = (a: string) => `${EXPLORER}/address/${a}`;

// ------------------------------------------------------------------ live sections

function SigningFlow() {
  const cols = [
    { x: 90, label: "Browser", sub: "ML-DSA-87 key" },
    { x: 330, label: "Relayer", sub: "anyone, scoped window" },
    { x: 590, label: "LifeboatAccount", sub: "nonce · limits · policy" },
    { x: 850, label: "Precompiles", sub: "0x…0a02 · 0x…0a01" },
  ];
  const msgs: { from: number; to: number; y: number; text: string; dashed?: boolean; self?: boolean }[] = [
    { from: 0, to: 0, y: 120, text: "build action, recompute digest, sign", self: true },
    { from: 0, to: 1, y: 170, text: "calls + nonce + deadline + 4,627-byte signature" },
    { from: 1, to: 2, y: 220, text: "executeBatch(…)" },
    { from: 2, to: 3, y: 270, text: "pqcKeyStatus(owner) → key, proven, ML-DSA-87" },
    { from: 2, to: 3, y: 320, text: "pqcVerify(pubkey, sig, digest)" },
    { from: 3, to: 2, y: 360, text: "true (exactly one word = 1)", dashed: true },
    { from: 2, to: 2, y: 405, text: "consume nonce, limits, run calls", self: true },
    { from: 2, to: 0, y: 455, text: "ActionExecuted(digest, target, value, nonce)", dashed: true },
  ];
  return (
    <figure className="figure">
      <svg viewBox="0 0 960 490" role="img" aria-labelledby="sf-title sf-desc">
        <title id="sf-title">Signing flow</title>
        <desc id="sf-desc">
          The browser signs the digest with ML-DSA-87, a relayer submits executeBatch, the account checks the owner's key
          with pqcKeyStatus and the signature with pqcVerify, then runs the calls and emits ActionExecuted.
        </desc>
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="rgba(255,255,255,0.7)" />
          </marker>
        </defs>
        {cols.map((c) => (
          <g key={c.label}>
            <rect x={c.x - 82} y={18} width={164} height={54} rx={3} fill="#0a0a0a" stroke="rgba(255,255,255,0.22)" />
            <text x={c.x} y={42} textAnchor="middle" fill="#f5f5f5" fontFamily="Inter, sans-serif" fontSize={14} fontWeight={500}>{c.label}</text>
            <text x={c.x} y={60} textAnchor="middle" fill="#a3a3a3" fontFamily="Inter, sans-serif" fontSize={11.5}>{c.sub}</text>
            <line x1={c.x} y1={72} x2={c.x} y2={480} stroke="rgba(255,255,255,0.14)" strokeDasharray="3 5" />
          </g>
        ))}
        {msgs.map((m, i) => {
          const x1 = cols[m.from].x;
          const x2 = cols[m.to].x;
          if (m.self) {
            return (
              <g key={i}>
                <path d={`M${x1} ${m.y - 12} h40 v24 h-36`} fill="none" stroke="rgba(255,255,255,0.55)" markerEnd="url(#arr)" />
                <text x={x1 + 50} y={m.y + 4} fill="#d4d4d4" fontFamily="Inter, sans-serif" fontSize={12.5}>{m.text}</text>
              </g>
            );
          }
          const left = Math.min(x1, x2);
          return (
            <g key={i}>
              <line x1={x1} y1={m.y} x2={x2 + (x2 > x1 ? -4 : 4)} y2={m.y} stroke={m.dashed ? "rgba(74,222,128,0.75)" : "rgba(255,255,255,0.6)"} strokeDasharray={m.dashed ? "5 4" : undefined} markerEnd="url(#arr)" />
              <text x={left + Math.abs(x2 - x1) / 2} y={m.y - 8} textAnchor="middle" fill={m.dashed ? "#9fe8b8" : "#d4d4d4"} fontFamily="Inter, sans-serif" fontSize={12.5}>{m.text}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="muted small">Authority comes only from the ML-DSA-87 signature; the relayer cannot change what it does. Any precompile failure reverts.</figcaption>
    </figure>
  );
}

const LIVE: Record<string, () => ReactNode> = {
  "signing-flow": () => <SigningFlow />,
  verify: () => <VerifyPanel />,
  contracts: () => <ContractsTable />,
  transactions: () => <TransactionsTable />,
};

// ------------------------------------------------------------------ page

export function Docs() {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string>(doc.toc[0]?.id ?? "");
  const sections = useMemo(() => doc.toc.filter((t) => t.level === 2), []);
  const activeSection = useMemo(() => {
    const i = doc.toc.findIndex((t) => t.id === active);
    for (let j = i; j >= 0; j--) if (doc.toc[j].level === 2) return doc.toc[j].id;
    return sections[0]?.id;
  }, [active, sections]);
  const outline = useMemo(() => {
    const start = doc.toc.findIndex((t) => t.id === activeSection);
    const out = [] as typeof doc.toc;
    for (let i = start + 1; i < doc.toc.length && doc.toc[i].level === 3; i++) out.push(doc.toc[i]);
    return out;
  }, [activeSection]);

  // copy buttons inside rendered markdown
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const b = (e.target as HTMLElement).closest("button.copy") as HTMLButtonElement | null;
      if (!b || !el.contains(b) || b.closest(".verify-panel")) return;
      const code = b.parentElement?.querySelector("code")?.textContent ?? "";
      void navigator.clipboard.writeText(code).then(() => {
        b.textContent = "Copied";
        setTimeout(() => (b.textContent = "Copy"), 1500);
      });
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, []);

  // scroll-spy and deep links
  useEffect(() => {
    const heads = doc.toc.map((t) => document.getElementById(t.id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { rootMargin: "-80px 0px -70% 0px" },
    );
    heads.forEach((h) => io.observe(h));
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
    return () => io.disconnect();
  }, []);

  return (
    <div className="wrap page docs">
      <header className="docs-title">
        <h1 className="title">
          Lifeboat <em>documentation</em>
        </h1>
        <p className="lede">How to use Lifeboat, how it works, the contracts, the security model, and how to check every claim on qorechain-diana.</p>
        <p className="small muted">
          Also in the repo: <a href={`${REPO}/blob/main/docs/THREAT_MODEL.md`}>threat model</a> ·{" "}
          <a href={`${REPO}/blob/main/docs/AUDIT.md`}>audit</a> · <a href={`${REPO}/tree/main/docs/cbom`}>CBOM</a> ·{" "}
          <a href={`${REPO}/blob/main/docs/NOTES.md`}>recon notes</a> · <a href={`${REPO}/blob/main/docs/DOCUMENTATION.md`}>this page as markdown</a>
        </p>
      </header>

      <div className="docs-grid">
        <nav className="docs-side" aria-label="Documentation sections">
          <ol>
            {sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} aria-current={s.id === activeSection ? "location" : undefined}>{s.text}</a>
              </li>
            ))}
          </ol>
        </nav>

        <article className="docs-body" ref={ref}>
          {doc.segments.map((seg, i) =>
            seg.live ? <div key={i} className="live-block">{LIVE[seg.live]?.() ?? null}</div> : <div key={i} dangerouslySetInnerHTML={{ __html: seg.html! }} />,
          )}
        </article>

        <aside className="docs-outline" aria-label="On this page">
          {outline.length > 0 && (
            <>
              <div className="small muted" style={{ marginBottom: 10 }}>On this page</div>
              <ul>
                {outline.map((o) => (
                  <li key={o.id}><a href={`#${o.id}`} aria-current={o.id === active ? "location" : undefined}>{o.text}</a></li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
