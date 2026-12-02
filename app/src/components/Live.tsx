import { useState } from "react";
import type { Hex } from "viem";
import deployments from "../generated/diana.json";
import { EVM_RPC, PQC_KEY_STATUS, PQC_VERIFY } from "../config";
import { pub } from "../lib/chain";
import { to } from "../lib/nav";
import { short } from "../lib/wallet";

const EXPLORER = "https://dashboard.qorechain.io/explorer";

export const dep = deployments as unknown as {
  contractsTable?: { name: string; address: string }[];
  highlights?: { what: string; hash: string; gasUsed?: string | null; lane: string; status?: string }[];
};

const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
const addrUrl = (a: string) => `${EXPLORER}/address/${a}`;

export function ContractsTable() {
  const rows = dep.contractsTable ?? [];
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Contract</th><th>Address</th><th>Explorer</th></tr></thead>
        <tbody>
          <tr><td><code>pqcVerify</code> / <code>pqcKeyStatus</code> precompiles</td><td><code>{PQC_VERIFY}</code><br /><code>{PQC_KEY_STATUS}</code></td><td className="muted">built into the chain</td></tr>
          {rows.map((r) => (
            <tr key={r.address}>
              <td>{r.name}</td>
              <td><a className="mono" href={addrUrl(r.address)} target="_blank" rel="noreferrer">{r.address}</a></td>
              <td><a href={addrUrl(r.address)} target="_blank" rel="noreferrer">view ↗</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TransactionsTable() {
  const rows = dep.highlights ?? [];
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>What</th><th>Transaction</th><th>Gas</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.hash}>
              <td>{r.what}</td>
              <td><a className="mono" href={txUrl(r.hash)} target="_blank" rel="noreferrer" title={r.hash}>{short(r.hash, 10)}</a>{" "}<a className="small" href={`/inspector?tx=${r.hash}`}>inspect</a></td>
              <td className="mono">{r.status === "reverted" ? <span className="status ok">refused on chain</span> : r.gasUsed ? Number(r.gasUsed).toLocaleString("en-US") : r.lane === "native" ? "native tx" : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      aria-label="Copy command"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

export function VerifyPanel() {
  const rows = dep.contractsTable ?? [];
  const [addr, setAddr] = useState(rows[0]?.address ?? "");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ bytes: number; verify: number; status: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const needle = (a: string) => a.slice(2).toLowerCase().padStart(40, "0");
  const cmd = `cast code ${addr} --rpc-url ${EVM_RPC} | grep -o -i "${needle(PQC_VERIFY)}"`;

  async function check() {
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      const code = ((await pub.getCode({ address: addr as Hex })) ?? "0x").toLowerCase();
      if (code === "0x") throw new Error("No code at that address on diana.");
      setRes({ bytes: (code.length - 2) / 2, verify: code.indexOf(needle(PQC_VERIFY)), status: code.indexOf(needle(PQC_KEY_STATUS)) });
    } catch (e) {
      setErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="verify-panel">
      <div className="verify-head">
        <span className="serif" style={{ fontSize: 26 }}>Verify it <em>yourself</em></span>
        <span className="muted small">Live read from {EVM_RPC}</span>
      </div>
      <label className="lbl" htmlFor="vp-addr">Contract</label>
      <select id="vp-addr" className="input" value={addr} onChange={(e) => { setAddr(e.target.value); setRes(null); }}>
        {rows.map((r) => <option key={r.address} value={r.address}>{r.name} · {short(r.address, 6)}</option>)}
      </select>
      <div className="code-block" data-lang="bash">
        <CopyButton text={cmd} />
        <pre><code>{cmd}</code></pre>
      </div>
      <button className="btn btn-primary btn-sm" onClick={check} disabled={busy || !addr}>
        {busy ? "Fetching runtime code…" : "Fetch runtime code now"}
      </button>
      {err && <div className="note bad" role="alert">{err}</div>}
      {res && (
        <div className={`note ${res.verify >= 0 ? "ok" : "bad"}`} aria-live="polite">
          <div>
            <span className={`status ${res.verify >= 0 ? "ok" : "bad"}`}>{res.verify >= 0 ? "contains pqcVerify" : "pqcVerify not found"}</span>{" "}
            {res.verify >= 0 && <span className="mono small">0x…0a01 at byte {(res.verify / 2).toLocaleString()}</span>}
          </div>
          <div style={{ marginTop: 6 }}>
            <span className={`status ${res.status >= 0 ? "ok" : "bad"}`}>{res.status >= 0 ? "contains pqcKeyStatus" : "pqcKeyStatus not found"}</span>{" "}
            {res.status >= 0 && <span className="mono small">0x…0a02 at byte {(res.status / 2).toLocaleString()}</span>}
          </div>
          <div className="small" style={{ marginTop: 6 }}>{res.bytes.toLocaleString()} bytes of runtime code read from diana just now.</div>
        </div>
      )}
    </div>
  );
}

