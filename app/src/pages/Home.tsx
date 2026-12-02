import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatEther } from "viem";
import faq from "../generated/DOCUMENTATION.md?faq";
import { FACTORY } from "../config";
import { readStats, type Stats } from "../lib/chain";
import { navigate, to } from "../lib/nav";
import { ContractsTable, TransactionsTable, VerifyPanel } from "../components/Live";

const REPO = "https://github.com/Im-2/lifeboat-qorechain";
const fmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US"));

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-num" aria-live="polite">
        {value}
      </div>
      <div className="stat-sub">{sub}</div>
    </div>
  );
}

/** A landing section: anchor id, optional eyebrow, serif title, and a fade-in on entering the viewport. */
function Section({ id, eyebrow, title, children, narrow }: { id: string; eyebrow?: string; title?: ReactNode; children: ReactNode; narrow?: boolean }) {
  return (
    <section id={id} className="land-section" aria-labelledby={title ? `${id}-title` : undefined}>
      <div className="wrap reveal">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        {title && (
          <h2 id={`${id}-title`} className={`land-title${narrow ? " narrow" : ""}`}>
            {title}
          </h2>
        )}
        {children}
      </div>
    </section>
  );
}

function Hero() {
  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <picture className="hero-bg" aria-hidden="true">
        <source media="(max-width: 720px)" type="image/avif" srcSet={`${to("img/hero-m-480.avif")} 480w, ${to("img/hero-m-720.avif")} 720w`} sizes="100vw" />
        <source media="(max-width: 720px)" type="image/webp" srcSet={`${to("img/hero-m-480.webp")} 480w, ${to("img/hero-m-720.webp")} 720w`} sizes="100vw" />
        <source type="image/avif" srcSet={`${to("img/hero-800.avif")} 800w, ${to("img/hero-1280.avif")} 1280w, ${to("img/hero-1897.avif")} 1897w`} sizes="100vw" />
        <source type="image/webp" srcSet={`${to("img/hero-800.webp")} 800w, ${to("img/hero-1280.webp")} 1280w, ${to("img/hero-1897.webp")} 1897w`} sizes="100vw" />
        <img src={to("img/hero-1280.webp")} alt="" width={1897} height={829} decoding="async" {...({ fetchpriority: "high" } as Record<string, string>)} />
      </picture>
      <div className="hero-shade" aria-hidden="true" />
      <div className="wrap hero-inner">
        <h1 id="hero-title">
          Get off the old keys before <em>Q-Day</em>
        </h1>
        <p className="lede">
          Lifeboat moves your funds into an account that only a post-quantum signature can spend, and shows you what is still exposed.
        </p>
        <div className="cta">
          <a className="btn btn-primary" href={to("scanner")}>
            Scan an address
          </a>
          <a className="link" href={to("account")}>
            Create an account
          </a>
          <a className="link" href="#how">
            How it works
          </a>
          <p className="cta-note">
            Every action from a Lifeboat account carries an ML-DSA-87 signature that QoreChain's <span className="mono">pqcVerify</span> precompile checks on chain. A stolen ECDSA key alone moves nothing.
          </p>
        </div>
      </div>
    </section>
  );
}

function StatsRow() {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    let live = true;
    readStats()
      .then((x) => live && setS(x))
      .catch(() => live && setS({ accounts: null, actions: null, actionCalls: null, keys: null, owners: null, valueWei: null }));
    return () => {
      live = false;
    };
  }, []);
  const loading = s === null;
  const value = s?.valueWei == null ? "—" : Number(formatEther(s.valueWei)).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return (
    <section id="stats" className="wrap stats-section" aria-label="Live numbers from qorechain-diana">
      <div className="stats reveal">
        <Stat label="Accounts created" value={loading ? "…" : fmt(s.accounts)} sub={FACTORY ? "AccountCreated events, read live" : "factory not deployed yet"} />
        <Stat label="PQ-signed actions" value={loading ? "…" : fmt(s.actions)} sub={s?.actionCalls != null ? `${s.actionCalls.toLocaleString()} calls verified by pqcVerify` : "ActionExecuted events"} />
        <Stat label="Keys registered" value={loading ? "…" : fmt(s.keys)} sub={s?.owners != null ? `of ${s.owners} owners, via pqcKeyStatus` : "ML-DSA-87, via pqcKeyStatus"} />
        <Stat label="Held in Lifeboat accounts" value={loading ? "…" : value} sub="QOR, summed from account balances" />
      </div>
    </section>
  );
}

const PROBLEMS = [
  {
    h: "Quantum computers break the keys behind ECDSA wallets",
    p: "A large enough machine running Shor's algorithm can work out a private key from its public key. Once you have sent a transaction, your public key is on chain for anyone to read.",
  },
  {
    h: "Recorded today, forged later",
    p: "Public keys and signatures are public forever. An attacker can store them now and use them the day the hardware exists. Nobody knows that date, which is why the move has to happen before it.",
  },
  {
    h: "EVM accounts still treat one ECDSA signature as full authority",
    p: "Whoever recovers the key can move tokens, approve spenders and drain the account. QoreChain adds post-quantum signing at the chain level; Lifeboat carries it into the contracts that hold your assets.",
  },
];

const STEPS = [
  { h: "Register a key", p: "Generate an ML-DSA-87 key in your browser and register it on chain next to your normal key, with a proof that you own it.", to: "account", l: "Account" },
  { h: "Create your account", p: "The factory deploys a personal account bound to the hash of that key. Only a signature from it can move what the account holds.", to: "account", l: "Account" },
  { h: "Scan and migrate", p: "The scanner scores any address and lists what is exposed. One hybrid-signed transaction moves the exposed balances into your account.", to: "scanner", l: "Scanner" },
  { h: "Spend with PQ signatures", p: "Each outgoing action is signed with ML-DSA-87 in the browser, verified on chain by pqcVerify, and checked against your limits.", to: "docs#3-how-it-works", l: "Signing flow" },
];

const FEATURES = [
  { h: "Lifeboat account", p: "A smart account whose every outflow needs the owner's ML-DSA-87 signature. Immutable, no admin, no ECDSA path, and it fails closed if a precompile misbehaves.", to: "account" },
  { h: "Readiness scanner", p: "A 0 to 100 score for any address, read-only, with the reasoning and a list of exposed balances and approvals. It works on wallets you do not control.", to: "scanner" },
  { h: "Spending limits and allowlist", p: "Daily limits per token and an optional target allowlist, changed only by PQ-signed actions that invalidate older signatures.", to: "docs#52-lifeboataccount" },
  { h: "Inspector", p: "Shows how any transaction was protected, recomputes the signed digest and re-runs pqcVerify live against the chain.", to: "inspector" },
  { h: "Key rotation, guardian recovery and timelock", p: "Two-key rotation, k-of-n guardian recovery and a timelock on large calls, each with a delay the current key can cancel. Deployed on diana and run once each.", to: "recovery" },
  { h: "Escrow and DAO treasury modules", p: "Contracts that only Lifeboat accounts can use, so every escrow release or vote carries a post-quantum signature. Deployed on diana.", to: "docs#55-modules" },
];

function TryScanner() {
  const [v, setV] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (v.trim()) navigate(`scanner?a=${encodeURIComponent(v.trim())}`);
  };
  return (
    <form className="try-form" onSubmit={submit} role="search" aria-label="Scan an address">
      <label className="lbl" htmlFor="try-addr">
        Any <span className="mono">0x…</span> or <span className="mono">qor1…</span> address
      </label>
      <div className="field" style={{ marginTop: 8 }}>
        <input id="try-addr" className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder="qor1ggdxgq96rp2lzta50frpskjm2y270gukle3srv" spellCheck={false} autoComplete="off" />
        <button className="btn btn-primary" disabled={!v.trim()}>
          Scan
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>
        Read-only. Nothing is signed or sent. The result opens in the Scanner.
      </p>
    </form>
  );
}

function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="faq">
      {faq.map((f, i) => {
        const isOpen = open === i;
        return (
          <div className="faq-item" key={f.q}>
            <h3>
              <button type="button" id={`faq-q-${i}`} aria-expanded={isOpen} aria-controls={`faq-a-${i}`} onClick={() => setOpen(isOpen ? null : i)}>
                <span>{f.q}</span>
                <span className="faq-icon" aria-hidden="true" />
              </button>
            </h3>
            <div id={`faq-a-${i}`} role="region" aria-labelledby={`faq-q-${i}`} hidden={!isOpen}>
              <p dangerouslySetInnerHTML={{ __html: f.a }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Home() {
  const root = useRef<HTMLDivElement>(null);

  // fade sections in as they enter the viewport; skipped entirely when the user prefers reduced motion
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const els = root.current?.querySelectorAll<HTMLElement>(".reveal") ?? [];
    if (reduce || !("IntersectionObserver" in window)) {
      els.forEach((e) => e.classList.add("in"));
      return;
    }
    document.documentElement.classList.add("reveal-ready");
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    els.forEach((e) => io.observe(e));
    return () => {
      io.disconnect();
      document.documentElement.classList.remove("reveal-ready");
    };
  }, []);

  // arriving with a #section from another page
  useEffect(() => {
    if (location.hash) {
      const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (el) setTimeout(() => el.scrollIntoView(), 60);
    }
  }, []);

  return (
    <div ref={root}>
      <Hero />
      <StatsRow />

      <Section id="problem" eyebrow="The problem" title={<>Assets are at risk <em>before</em> Q-Day</>}>
        <ol className="points">
          {PROBLEMS.map((x, i) => (
            <li key={x.h}>
              <span className="num" aria-hidden="true">{i + 1}</span>
              <div>
                <h3>{x.h}</h3>
                <p>{x.p}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="how" eyebrow="How it works" title={<>Four steps to <em>safe</em></>}>
        <ol className="steps">
          {STEPS.map((x, i) => (
            <li key={x.h}>
              <span className="step-num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              <h3>{x.h}</h3>
              <p>{x.p}</p>
              <a className="link small" href={to(x.to)}>{x.l} →</a>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="features" eyebrow="Features" title={<>What you get</>}>
        <ul className="feature-list">
          {FEATURES.map((x) => (
            <li key={x.h}>
              <h3>{x.h}</h3>
              <p>{x.p}</p>
              <a className="link small" href={to(x.to)}>Open →</a>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="try" eyebrow="Try the scanner" title={<>How exposed is <em>this</em> address?</>} narrow>
        <p className="lede">Paste any wallet. Lifeboat reads the chain, scores it from 0 to 100 and lists what a quantum attacker could take.</p>
        <TryScanner />
      </Section>

      <Section id="verify" eyebrow="Verify it on chain" title={<>Don't trust this page. <em>Check</em> the chain.</>}>
        <p className="lede">Fetch a deployed contract's runtime code from diana right now and see that it contains the <span className="mono">pqcVerify</span> address.</p>
        <div className="live-block"><VerifyPanel /></div>
        <h3 className="serif sub-h">Deployed contracts</h3>
        <div className="live-block"><ContractsTable /></div>
        <h3 className="serif sub-h">Key transactions</h3>
        <div className="live-block"><TransactionsTable /></div>
      </Section>

      <Section id="security" eyebrow="Security" title={<>What is protected, assumed and <em>not</em> covered</>}>
        <div className="triple">
          <div>
            <h3><span className="status ok">Protected</span></h3>
            <p>Moving funds out of a Lifeboat account needs a valid ML-DSA-87 signature from the owner's pinned key. A signature is bound to one chain, one account and one policy version, and works once. If a precompile is missing or answers badly, the action fails.</p>
          </div>
          <div>
            <h3><span className="status warn">Assumed</span></h3>
            <p>That the <span className="mono">pqcVerify</span> and <span className="mono">pqcKeyStatus</span> precompiles are correct, that the chain enforces hybrid signatures as documented, and that your browser is not compromised while your key is unlocked.</p>
          </div>
          <div>
            <h3><span className="status bad">Not covered</span></h3>
            <p>Anyone holding your PQ key can spend within your limits. The timelock applies per call, so set a daily limit as well. It is testnet only, and has not had a third-party audit. QCAI stage 1 scored it 85/100 with six findings that we assessed as not applicable; stage 2 has not been run.</p>
          </div>
        </div>
        <p className="doc-links">
          <a className="link" href={`${REPO}/blob/main/docs/THREAT_MODEL.md`} target="_blank" rel="noreferrer">Threat model</a>
          <a className="link" href={`${REPO}/blob/main/docs/AUDIT.md`} target="_blank" rel="noreferrer">Audit status</a>
          <a className="link" href={`${REPO}/tree/main/docs/cbom`} target="_blank" rel="noreferrer">Cryptography inventory (CBOM)</a>
        </p>
      </Section>

      <Section id="docs-cta" eyebrow="Documentation" title={<>Read the <em>full</em> documentation</>} narrow>
        <p className="lede">The signing flow, the contract reference, the scanner's scoring, the security model and how to run it yourself.</p>
        <p style={{ marginTop: 32 }}>
          <a className="btn btn-primary" href={to("docs")}>Open the docs</a>
        </p>
      </Section>

      <Section id="faq" eyebrow="FAQ" title={<>Questions, <em>answered</em></>}>
        <Faq />
      </Section>

      <Section id="start" title={<>Get off the old keys <em>today</em></>} narrow>
        <div className="cta" style={{ marginTop: 32 }}>
          <a className="btn btn-primary" href={to("scanner")}>Scan an address</a>
          <a className="btn btn-ghost" href={to("account")}>Create an account</a>
        </div>
      </Section>
    </div>
  );
}
