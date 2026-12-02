import { useEffect, useState, type FormEvent } from "react";
import { to } from "../lib/nav";
import { decodeEventLog, decodeFunctionData, formatEther, parseAbi, type Hex } from "viem";
import { hexToBech32 } from "@qorechain/sdk";
import accountAbi from "../abi/LifeboatAccount.json";
import { DASHBOARD_TX, EXPLORER_TX, PQC_KEY_STATUS, PQC_VERIFY, REST } from "../config";
import { KEY_STATUS_ABI, pub } from "../lib/chain";

const VERIFY_ABI = parseAbi(["function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)"]);
const MLDSA87_SIG = 4627;

interface Call {
  target: Hex;
  value: bigint;
  data: Hex;
}

interface EvmView {
  kind: "evm";
  hash: Hex;
  status: string;
  block: bigint;
  from: Hex;
  to: Hex | null;
  gasUsed: bigint;
  classical: { type: string; r: Hex; s: Hex; v: string };
  lifeboat?: {
    fn: string;
    calls: Call[];
    nonce: bigint;
    deadline: bigint;
    sigBytes: number;
    sigHead: Hex;
    digestEvent: Hex | null;
    digestRecomputed: Hex | null;
    owner: Hex;
    keyHashPinned: Hex;
    keyMatches: boolean | null;
    verdictNow: boolean | null;
    policyVersion: bigint | null;
  };
  events: string[];
}

interface NativeView {
  kind: "native";
  hash: string;
  height: string;
  time: string;
  code: number;
  rawLog: string;
  msgs: string[];
  memo: string;
  gasUsed: string;
  classicalBytes: number;
  pqcBytes: number;
  pqcAlg: string | null;
  verify: Record<string, string>[];
}

const b64len = (s?: string) => (s ? atob(s).length : 0);

async function inspectEvm(hash: Hex): Promise<EvmView> {
  const [tx, rc] = await Promise.all([pub.getTransaction({ hash }), pub.getTransactionReceipt({ hash })]);
  const v: EvmView = {
    kind: "evm",
    hash,
    status: rc.status,
    block: rc.blockNumber,
    from: tx.from,
    to: tx.to ?? null,
    gasUsed: rc.gasUsed,
    classical: { type: tx.type, r: tx.r, s: tx.s, v: String(tx.yParity ?? tx.v) },
    events: [],
  };
  let digestEvent: Hex | null = null;
  for (const l of rc.logs) {
    try {
      const e = decodeEventLog({ abi: accountAbi, data: l.data, topics: l.topics });
      v.events.push(`${e.eventName}(${Object.entries(e.args as unknown as Record<string, unknown>).map(([k, x]) => `${k}=${typeof x === "bigint" ? x.toString() : String(x)}`).join(", ")})`);
      if (e.eventName === "ActionExecuted") digestEvent = (e.args as unknown as { digest: Hex }).digest;
    } catch {
      /* not a Lifeboat event */
    }
  }
  if (!tx.to) return v;
  let decoded: { functionName: string; args: readonly unknown[] } | null = null;
  try {
    decoded = decodeFunctionData({ abi: accountAbi, data: tx.input }) as { functionName: string; args: readonly unknown[] };
  } catch {
    return v;
  }
  if (decoded.functionName !== "executeBatch" && decoded.functionName !== "execute") return v;
  const account = tx.to;
  const a = decoded.args;
  const calls: Call[] = decoded.functionName === "execute" ? [a[0] as Call] : [...(a[0] as Call[])];
  const [nonce, deadline, sig] = [a[1] as bigint, a[2] as bigint, a[3] as Hex];
  const before = rc.blockNumber - 1n;
  const read = (fn: string, args: unknown[] = [], blockNumber?: bigint) =>
    pub.readContract({ address: account, abi: accountAbi, functionName: fn, args, blockNumber }) as Promise<unknown>;
  const [owner, keyHashPinned] = (await Promise.all([read("owner"), read("keyHash")])) as [Hex, Hex];
  const [digestRecomputed, policyVersion] = await Promise.all([
    (read("digest", [calls, nonce, deadline], before) as Promise<Hex>).catch(() => null),
    (read("policyVersion", [], before) as Promise<bigint>).catch(() => null),
  ]);
  let keyMatches: boolean | null = null;
  let verdictNow: boolean | null = null;
  try {
    const [, , pubkey] = await pub.readContract({ address: PQC_KEY_STATUS, abi: KEY_STATUS_ABI, functionName: "pqcKeyStatus", args: [owner] });
    const { keccak256 } = await import("viem");
    keyMatches = keccak256(pubkey).toLowerCase() === keyHashPinned.toLowerCase();
    const msg = (digestRecomputed ?? digestEvent) as Hex | null;
    if (msg) verdictNow = await pub.readContract({ address: PQC_VERIFY, abi: VERIFY_ABI, functionName: "pqcVerify", args: [pubkey, sig, msg] });
  } catch {
    /* leave null */
  }
  v.lifeboat = {
    fn: decoded.functionName,
    calls,
    nonce,
    deadline,
    sigBytes: (sig.length - 2) / 2,
    sigHead: sig.slice(0, 50) as Hex,
    digestEvent,
    digestRecomputed,
    owner,
    keyHashPinned,
    keyMatches,
    verdictNow,
    policyVersion,
  };
  return v;
}

async function inspectNative(hash: string): Promise<NativeView> {
  let res: Response | null = null;
  for (let i = 0; i < 10; i++) {
    res = await fetch(`${REST}/cosmos/tx/v1beta1/txs/${hash}`);
    if (res.ok) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!res?.ok) throw new Error(`Transaction not found on qorechain-diana (HTTP ${res?.status}).`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = await res.json();
  const r = body.tx_response;
  const tx = body.tx;
  const ext = [...(tx.body.extension_options ?? []), ...(tx.body.non_critical_extension_options ?? [])];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hyb = ext.find((x: any) => String(x["@type"]).includes("PQCHybridSignature"));
  return {
    kind: "native",
    hash: r.txhash,
    height: r.height,
    time: r.timestamp,
    code: r.code,
    rawLog: r.raw_log,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    msgs: tx.body.messages.map((m: any) => m["@type"]),
    memo: tx.body.memo,
    gasUsed: r.gas_used,
    classicalBytes: b64len(tx.signatures?.[0]),
    pqcBytes: b64len(hyb?.pqc_signature),
    pqcAlg: hyb ? String(hyb.algorithm_id) : null,
    verify: (r.events ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((e: any) => e.type === "pqc_hybrid_verify")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((e: any) => Object.fromEntries(e.attributes.map((a: any) => [a.key, a.value]))),
  };
}

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="row">
    <div>{k}</div>
    <div>{children}</div>
    <div />
  </div>
);

function Verdict({ ok, big, small }: { ok: boolean; big: string; small: string }) {
  return (
    <div className={`note ${ok ? "ok" : "bad"}`} style={{ marginTop: 32 }}>
      <div className="serif" style={{ fontSize: 30, color: "var(--text)" }}>{big}</div>
      <div>{small}</div>
    </div>
  );
}

export function Inspector({ query }: { query: string }) {
  const initial = new URLSearchParams(query).get("tx") ?? "";
  const [input, setInput] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<EvmView | NativeView | null>(null);

  async function run(h: string) {
    setErr(null);
    setView(null);
    const t = h.trim();
    setBusy(true);
    try {
      if (/^0x[0-9a-fA-F]{64}$/.test(t)) setView(await inspectEvm(t as Hex));
      else if (/^[0-9a-fA-F]{64}$/.test(t)) setView(await inspectNative(t.toUpperCase()));
      else throw new Error("Paste a 0x… EVM transaction hash or a 64-hex native transaction hash.");
      history.replaceState(null, "", to(`inspector?tx=${t}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (initial) void run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="wrap page">
      <h1 className="title">
        Inspect a <em>transaction</em>
      </h1>
      <p className="lede">
        See how a transaction was protected: the classical signature, the post-quantum signature, and the chain's own
        verdict, re-checked live against the pqcVerify precompile.
      </p>
      <form className="field" onSubmit={(e: FormEvent) => { e.preventDefault(); void run(input); }}>
        <input className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="0x… (EVM) or ABC123… (native)" aria-label="Transaction hash" spellCheck={false} />
        <button className="btn btn-primary" disabled={busy || !input.trim()}>{busy ? "Reading the chain…" : "Inspect"}</button>
      </form>
      {err && <div className="note bad" role="alert">{err}</div>}

      {view?.kind === "evm" && (
        <section aria-live="polite">
          {view.lifeboat ? (
            <Verdict
              ok={view.status === "success" && view.lifeboat.verdictNow === true}
              big={view.status === "success" && view.lifeboat.verdictNow ? "Post-quantum signature verified on chain" : "No valid post-quantum authorisation"}
              small={`Lifeboat ${view.lifeboat.fn}: ML-DSA-87 signature checked by pqcVerify (${PQC_VERIFY}) in block ${view.block.toLocaleString()}; re-checked just now: ${view.lifeboat.verdictNow === null ? "unavailable" : view.lifeboat.verdictNow ? "valid" : "invalid"}.`}
            />
          ) : (
            <Verdict ok={false} big="Classical-only EVM transaction" small="Not a Lifeboat action: only the sender's secp256k1 (ECDSA) signature authorised it." />
          )}

          {view.lifeboat && (
            <div className="section" style={{ marginTop: 40 }}>
              <h2>The signed <em>action</em></h2>
              <div className="rows">
                {view.lifeboat.calls.map((c, i) => (
                  <Row k={`Call ${i + 1}`} key={i}>
                    <span className="mono">{formatEther(c.value)} QOR → {c.target}{c.data !== "0x" ? ` · data ${c.data.slice(0, 10)}… (${(c.data.length - 2) / 2} bytes)` : ""}</span>
                  </Row>
                ))}
                <Row k="Nonce · deadline"><span className="mono">{view.lifeboat.nonce.toString()} · {new Date(Number(view.lifeboat.deadline) * 1000).toUTCString()}</span></Row>
                <Row k="Policy version">{view.lifeboat.policyVersion?.toString() ?? "—"}</Row>
                <Row k="EIP-712 digest">
                  <span className="mono">{view.lifeboat.digestRecomputed ?? view.lifeboat.digestEvent ?? "—"}</span>
                  <div className="small" style={{ marginTop: 4 }}>
                    {view.lifeboat.digestRecomputed && view.lifeboat.digestEvent ? (
                      <span className={`status ${view.lifeboat.digestRecomputed === view.lifeboat.digestEvent ? "ok" : "bad"}`}>
                        {view.lifeboat.digestRecomputed === view.lifeboat.digestEvent ? "recomputed at block − 1, matches the ActionExecuted event" : "recomputed digest differs from the event"}
                      </span>
                    ) : null}
                  </div>
                </Row>
                <Row k="Owner (PQ identity)">
                  <span className="mono">{view.lifeboat.owner} · {hexToBech32(view.lifeboat.owner, "qor")}</span>
                  <div className="small" style={{ marginTop: 4 }}>
                    <span className={`status ${view.lifeboat.keyMatches ? "ok" : "warn"}`}>
                      {view.lifeboat.keyMatches ? "registered key still matches the pinned key hash" : "registered key differs from the pinned hash"}
                    </span>
                  </div>
                </Row>
              </div>
            </div>
          )}

          <div className="section">
            <h2>Signatures</h2>
            <div className="rows">
              <Row k="Classical (relayer)">
                <span className="mono">secp256k1 ECDSA, 65 bytes · r {view.classical.r.slice(0, 18)}… · from {view.from}</span>
                <div className="muted small" style={{ marginTop: 4 }}>Admitted through the relayer's hybrid-signed EVM window. Breakable by a large quantum computer, so Lifeboat gives it no authority over funds.</div>
              </Row>
              <Row k="Post-quantum (owner)">
                {view.lifeboat ? (
                  <>
                    <span className="mono">ML-DSA-87 (FIPS 204) · {view.lifeboat.sigBytes.toLocaleString()} bytes {view.lifeboat.sigBytes === MLDSA87_SIG ? "" : "(unexpected size)"} · {view.lifeboat.sigHead}…</span>
                    <div className="muted small" style={{ marginTop: 4 }}>Lattice-based, NIST security level 5. Carried in the call data and verified by the pqcVerify precompile.</div>
                  </>
                ) : (
                  <span className="muted">none</span>
                )}
              </Row>
              <Row k="Status · gas"><span className="mono">{view.status} · {view.gasUsed.toLocaleString()} gas · block {view.block.toLocaleString()}</span></Row>
              <Row k="Events">
                {view.events.length ? view.events.map((e, i) => <div className="mono small" key={i}>{e}</div>) : <span className="muted">none from Lifeboat</span>}
              </Row>
              <Row k="Explorer"><a href={`${EXPLORER_TX}${view.hash}`} target="_blank" rel="noreferrer">explore.qore.network</a> <span className="muted small">(switch it to Testnet)</span></Row>
            </div>
          </div>
        </section>
      )}

      {view?.kind === "native" && (
        <section aria-live="polite">
          {(() => {
            const ok = view.code === 0 && view.verify.some((v) => v.status === "verified") && view.pqcBytes === MLDSA87_SIG;
            return (
              <Verdict
                ok={ok}
                big={ok ? "Hybrid signature verified on chain" : "No verified hybrid signature"}
                small={ok ? `secp256k1 + ML-DSA-87, both checked by the validators in block ${Number(view.height).toLocaleString()}.` : view.code !== 0 ? `code ${view.code}: ${view.rawLog}` : "Classical-only (key registration is the one message the chain accepts this way)."}
              />
            );
          })()}
          <div className="section">
            <h2>Signatures</h2>
            <div className="rows">
              <Row k="Classical"><span className="mono">secp256k1 · {view.classicalBytes} bytes</span></Row>
              <Row k="Post-quantum"><span className="mono">{view.pqcBytes ? `ML-DSA-87 (algorithm ${view.pqcAlg}) · ${view.pqcBytes.toLocaleString()} bytes in PQCHybridSignature` : "none"}</span></Row>
              <Row k="Chain verdict">
                {view.verify.length ? view.verify.map((v, i) => (
                  <div key={i}><span className={`status ${v.status === "verified" ? "ok" : "bad"}`}>pqc_hybrid_verify: {v.status}</span> <span className="mono small">{v.address}</span></div>
                )) : <span className="muted">no pqc_hybrid_verify event</span>}
              </Row>
              <Row k="Messages"><span className="mono">{view.msgs.join(", ")}</span></Row>
              <Row k="Block · time"><span className="mono">{Number(view.height).toLocaleString()} · {new Date(view.time).toUTCString()}</span></Row>
              <Row k="Memo">{view.memo || <span className="muted">(none)</span>}</Row>
              <Row k="Explorer"><a href={`${DASHBOARD_TX}${view.hash}`} target="_blank" rel="noreferrer">dashboard explorer</a></Row>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
