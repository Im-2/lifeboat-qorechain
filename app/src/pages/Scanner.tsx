import { useEffect, useState, type FormEvent } from "react";
import { to } from "../lib/nav";
import { hexToBech32 } from "@qorechain/sdk";
import { scan, type Report } from "../lib/readiness";
import { useWallet } from "../lib/wallet";

const LEVEL_WORD = { ok: "verified", warn: "partial", bad: "exposed", off: "not available" } as const;

export function Scanner({ query }: { query: string }) {
  const w = useWallet();
  const initial = new URLSearchParams(query).get("a") ?? "";
  const [input, setInput] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(addr: string) {
    setError(null);
    setReport(null);
    setBusy("Reading qorechain-diana…");
    try {
      const r = await scan(addr, setBusy);
      setReport(r);
      history.replaceState(null, "", to(`scanner?a=${encodeURIComponent(addr.trim())}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (initial) void run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(input);
  };

  return (
    <div className="wrap page">
      <h1 className="title">
        Q-Day <em>readiness</em>
      </h1>
      <p className="lede">
        Paste any address. Lifeboat reads the chain, scores how much of it would survive a broken ECDSA key, and lists
        what is still exposed. Read-only: it works on wallets you do not control.
      </p>
      <form className="field" onSubmit={submit} role="search">
        <label htmlFor="addr" className="sr" style={{ position: "absolute", left: -9999 }}>
          Address to scan
        </label>
        <input
          id="addr"
          className="input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="0x… or qor1…"
          spellCheck={false}
          autoComplete="off"
        />
        <button className="btn btn-primary" disabled={!!busy || !input.trim()}>
          {busy ? "Scanning…" : "Scan"}
        </button>
        {w.qor && (
          <button type="button" className="link" onClick={() => { setInput(w.qor!); void run(w.qor!); }}>
            Use my connected wallet
          </button>
        )}
      </form>
      {busy && <p className="muted small" aria-live="polite" style={{ marginTop: 16 }}>{busy}</p>}
      {error && <div className="note bad" role="alert">{error}</div>}

      {report && (
        <section aria-live="polite">
          <div className="score">
            <span className="score-num">{report.score}</span>
            <span className="score-of">/ 100</span>
          </div>
          <p className="muted mono" style={{ marginTop: 12 }}>
            {report.address} · {hexToBech32(report.address, "qor")}
            {report.scannedAccount && " · you scanned a Lifeboat account, so its owner is scored"}
          </p>

          <div className="rows">
            {report.signals.map((s) => (
              <div className="row" key={s.key}>
                <div>{s.title}</div>
                <div>
                  <span className={`status ${s.level}`}>{LEVEL_WORD[s.level]}</span>
                  <div className="muted small" style={{ marginTop: 4 }}>{s.detail}</div>
                </div>
                <div className="serif" style={{ fontSize: 28 }}>
                  {s.points}
                  <span className="muted" style={{ fontSize: 18 }}> / {s.max}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="section">
            <h2>
              What is <em>exposed</em>
            </h2>
            {report.exposures.length === 0 ? (
              <div className="note ok">Nothing exposed was found.</div>
            ) : (
              <div className="rows">
                {report.exposures.map((x, i) => (
                  <div className="row" key={i}>
                    <div>
                      <span className="status bad">{x.kind === "approval" ? "approval" : x.kind === "key" ? "key" : "balance"}</span>
                    </div>
                    <div>
                      <span className="serif" style={{ fontSize: 26 }}>
                        {x.amount} {x.kind !== "key" && x.asset}
                      </span>
                      <div className="muted small mono" style={{ marginTop: 4 }}>{x.detail}</div>
                    </div>
                    <a className="btn btn-ghost btn-sm" href={x.fix.href}>
                      {x.fix.label}
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="section">
            <h2>Balances</h2>
            <div className="rows">
              <div className="row muted small">
                <div>Asset</div>
                <div>ECDSA address</div>
                <div>Lifeboat {report.lifeboat ? <span className="mono">{report.lifeboat.slice(0, 10)}…</span> : "(none)"}</div>
              </div>
              {report.assets.map((a) => (
                <div className="row" key={a.symbol}>
                  <div>{a.symbol}</div>
                  <div className="mono">{Number(a.outside).toLocaleString("en-US", { maximumFractionDigits: 6 })}</div>
                  <div className="mono">{Number(a.inside).toLocaleString("en-US", { maximumFractionDigits: 6 })}</div>
                </div>
              ))}
            </div>
            {report.scannedBlocks && (
              <p className="muted small" style={{ marginTop: 16 }}>
                Approvals scanned in blocks {report.scannedBlocks[0].toLocaleString()} to {report.scannedBlocks[1].toLocaleString()} (diana limits
                log queries to 10,000 blocks, so older approvals are not shown). Scores come from live chain reads only.
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
