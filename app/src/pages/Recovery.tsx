import { useCallback, useEffect, useState, type ReactNode } from "react";
import { to } from "../lib/nav";
import { encodeFunctionData, getAddress, isAddress, keccak256, parseEther, formatEther, type Hex } from "viem";
import { bech32ToHex } from "@qorechain/sdk";
import accountAbi from "../abi/LifeboatAccount.json";
import { FACTORY } from "../config";
import { KEY_STATUS_ABI, pub } from "../lib/chain";
import { PQC_KEY_STATUS } from "../config";
import * as lbkey from "../lib/lbkey";
import { useSession } from "../lib/session";
import { short } from "../lib/wallet";

const ZERO = "0x0000000000000000000000000000000000000000" as Hex;

function addr(x: string): Hex {
  const t = x.trim();
  if (/^qor1/.test(t)) return getAddress(bech32ToHex(t)) as Hex;
  if (isAddress(t)) return getAddress(t);
  throw new Error(`Not an address: ${t}`);
}

async function registeredKeyHash(a: Hex): Promise<Hex> {
  const [reg, , pk, proven] = await pub.readContract({ address: PQC_KEY_STATUS, abi: KEY_STATUS_ABI, functionName: "pqcKeyStatus", args: [a] });
  if (!reg || !proven) throw new Error(`${a} has no registered, proven ML-DSA-87 key.`);
  return keccak256(pk);
}

interface State {
  owner: Hex;
  keyHash: Hex;
  delay: bigint;
  guardians: Hex[];
  k: number;
  rotation: [Hex, Hex, bigint];
  recovery: [Hex, Hex, bigint];
  threshold: bigint;
  now: bigint;
}

async function readState(a: Hex): Promise<State> {
  const r = (fn: string, args: unknown[] = []) => pub.readContract({ address: a, abi: accountAbi, functionName: fn, args }) as Promise<unknown>;
  const [owner, keyHash, delay, guardians, k, rotation, recovery, threshold, block] = await Promise.all([
    r("owner"), r("keyHash"), r("securityDelay"), r("guardians"), r("guardianThreshold"), r("pendingRotation"), r("pendingRecovery"), r("largeThreshold", [ZERO]), pub.getBlock(),
  ]);
  return {
    owner: owner as Hex,
    keyHash: keyHash as Hex,
    delay: delay as bigint,
    guardians: guardians as Hex[],
    k: Number(k),
    rotation: rotation as [Hex, Hex, bigint],
    recovery: recovery as [Hex, Hex, bigint],
    threshold: threshold as bigint,
    now: block.timestamp,
  };
}

const Row = ({ k, children, action }: { k: string; children: ReactNode; action?: ReactNode }) => (
  <div className="row">
    <div>{k}</div>
    <div>{children}</div>
    <div>{action}</div>
  </div>
);

export function Recovery() {
  const s = useSession();
  const acc = s.acc;
  const [st, setSt] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<{ msg: string; hash?: string } | null>(null);

  // forms
  const [gList, setGList] = useState("");
  const [gK, setGK] = useState("2");
  const [delay, setDelay] = useState("600");
  const [big, setBig] = useState("");
  const [rotTo, setRotTo] = useState("");
  // guardian / helper tools (any account)
  const [other, setOther] = useState("");
  const [newOwner, setNewOwner] = useState("");
  const [mySig, setMySig] = useState<string | null>(null);
  const [sigLines, setSigLines] = useState("");

  const account = s.version === 2 ? s.account : null;

  const load = useCallback(async () => {
    if (!account) return;
    try {
      const x = await readState(account);
      setSt(x);
      setGK(String(x.k || 2));
      setDelay(String(x.delay));
      setBig(x.threshold ? formatEther(x.threshold) : "");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [account]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(label: string, fn: () => Promise<{ msg: string; hash?: string } | void>) {
    setErr(null);
    setOk(null);
    setBusy(label);
    try {
      const r = await fn();
      if (r) setOk(r);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setBusy(null);
    }
  }

  const self = (fn: string, args: unknown[]) => ({ target: account!, value: 0n, data: encodeFunctionData({ abi: accountAbi, functionName: fn, args }) as Hex });

  async function pqSelf(label: string, calls: lbkey.PqCall[]) {
    const p = await lbkey.prepare(account!, calls);
    const { hash, receipt } = await lbkey.pqExecute(acc!, account!, p);
    return { msg: `${label}: PQ-signed, verified by pqcVerify (${receipt.gasUsed.toLocaleString()} gas).`, hash };
  }

  async function send(to: Hex, fn: string, args: unknown[]) {
    const { hash } = await lbkey.sendEvm(acc!, { to, data: encodeFunctionData({ abi: accountAbi, functionName: fn, args }) as Hex });
    return hash;
  }

  const due = (eta: bigint) => st && eta > 0n && st.now >= eta;
  const when = (eta: bigint) => (eta === 0n ? "waiting for the new key to accept" : `ready ${new Date(Number(eta) * 1000).toLocaleTimeString()}`);

  return (
    <div className="wrap page">
      <h1 className="title">
        Recovery <em>and keys</em>
      </h1>
      <p className="lede">
        Rotate to a new post-quantum key with proof from both keys, let k of n guardians recover a lost key, and push
        large transfers through a timelock. Every change waits out the security delay, and the current key can cancel.
      </p>

      {!acc && (
        <div className="note warn">
          Unlock your Lifeboat key on the <a href={to("account")}>Account</a> screen first.
        </div>
      )}
      {acc && s.account && s.version === 1 && (
        <div className="note warn">
          Your account {short(s.account, 6)} was created by the v1 factory, which has no rotation, guardians or timelock.
          Create a v2 account to use them.
        </div>
      )}
      {acc && !s.account && <div className="note">Create your account on the <a href={to("account")}>Account</a> screen first.</div>}

      {account && st && (
        <>
          <div className="rows">
            <Row k="Account"><span className="mono">{account}</span></Row>
            <Row k="Owner · pinned key"><span className="mono">{st.owner} · {short(st.keyHash, 8)}</span></Row>
            <Row k="Security delay">{st.delay.toString()} s</Row>
            <Row k="Guardians">
              {st.k === 0 ? <span className="status bad">none</span> : <><span className="status ok">{st.k} of {st.guardians.length}</span>{st.guardians.map((g) => <div key={g} className="mono small">{g}</div>)}</>}
            </Row>
            <Row k="Timelock threshold">{st.threshold ? `${formatEther(st.threshold)} QOR per call` : <span className="muted">off</span>}</Row>
            <Row
              k="Pending rotation"
              action={st.rotation[0] !== ZERO && (
                <div style={{ display: "flex", gap: 8 }}>
                  {due(st.rotation[2]) && <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run("Finalising rotation…", async () => ({ msg: "Rotation finalised.", hash: await send(account, "finalizeRotation", []) }))}>Finalize</button>}
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("Cancelling…", () => pqSelf("Rotation cancelled", [self("cancelKeyChange", [false])]))}>Cancel</button>
                </div>
              )}
            >
              {st.rotation[0] === ZERO ? <span className="muted">none</span> : <span className="mono small">to {st.rotation[0]} · {when(st.rotation[2])}</span>}
            </Row>
            <Row
              k="Pending recovery"
              action={st.recovery[2] > 0n && (
                <div style={{ display: "flex", gap: 8 }}>
                  {due(st.recovery[2]) && <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run("Finalising recovery…", async () => ({ msg: "Recovery finalised.", hash: await send(account, "finalizeRecovery", []) }))}>Finalize</button>}
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("Cancelling…", () => pqSelf("Recovery cancelled", [self("cancelKeyChange", [true])]))}>Cancel</button>
                </div>
              )}
            >
              {st.recovery[2] === 0n ? <span className="muted">none</span> : <span className="status warn">to {short(st.recovery[0], 6)} · {when(st.recovery[2])}</span>}
            </Row>
          </div>

          <div className="section">
            <h2>Guardians</h2>
            <p className="muted" style={{ marginTop: 8 }}>
              Each guardian is a QoreChain account with its own registered ML-DSA-87 key, pinned when you save. k of them
              can move control to a new key after the delay; you can cancel within it.
            </p>
            <label className="lbl" htmlFor="gl" style={{ marginTop: 20 }}>Guardian addresses (0x or qor1, one per line)</label>
            <textarea id="gl" className="input" style={{ width: "100%", height: 96, padding: 12 }} value={gList} onChange={(e) => setGList(e.target.value)} placeholder={st.guardians.join("\n")} />
            <div className="field" style={{ marginTop: 12 }}>
              <input className="input" style={{ flex: "0 1 120px" }} value={gK} onChange={(e) => setGK(e.target.value)} aria-label="Threshold k" />
              <button className="btn btn-ghost" disabled={!!busy} onClick={() => run("Setting guardians…", async () => {
                const gs = gList.split(/[\s,]+/).filter(Boolean).map(addr);
                return pqSelf(`Guardians set (${gK} of ${gs.length})`, [self("setGuardians", [gs, Number(gK)])]);
              })}>Save guardians (k of n)</button>
            </div>
          </div>

          <div className="section">
            <h2>Delay and <em>timelock</em></h2>
            <div className="field">
              <input className="input" style={{ flex: "0 1 200px" }} value={delay} onChange={(e) => setDelay(e.target.value)} aria-label="Security delay in seconds" />
              <input className="input" style={{ flex: "0 1 260px" }} value={big} onChange={(e) => setBig(e.target.value)} placeholder="Timelock above (QOR), empty = off" aria-label="Timelock threshold in QOR" />
              <button className="btn btn-ghost" disabled={!!busy} onClick={() => run("Saving…", () => pqSelf("Delay and timelock saved", [
                self("setSecurityDelay", [BigInt(delay)]),
                self("setLargeThreshold", [ZERO, big ? parseEther(big) : 0n]),
              ]))}>Save (one PQ-signed batch)</button>
            </div>
            <p className="muted small" style={{ marginTop: 8 }}>Delay between 60 s and 30 days. Sends above the threshold must be queued and wait out the delay.</p>
          </div>

          <div className="section">
            <h2>Rotate your <em>key</em></h2>
            <p className="muted" style={{ marginTop: 8 }}>
              Step 1 here, signed by your current key. Step 2 happens in the browser that holds the new key (below, “Accept a
              rotation”), as proof of possession. Step 3 after the delay.
            </p>
            <div className="field">
              <input className="input" value={rotTo} onChange={(e) => setRotTo(e.target.value)} placeholder="New owner 0x… or qor1… (with a registered key)" aria-label="New owner" />
              <button className="btn btn-ghost" disabled={!!busy || !rotTo} onClick={() => run("Proposing rotation…", async () => {
                const to = addr(rotTo);
                return pqSelf("Rotation proposed", [self("proposeRotation", [to, await registeredKeyHash(to)])]);
              })}>Propose rotation</button>
            </div>
          </div>
        </>
      )}

      {acc && (
        <div className="section">
          <h2>Help another <em>account</em></h2>
          <p className="muted" style={{ marginTop: 8 }}>
            As a guardian, sign a recovery for someone else's account; or, as the new key, accept a rotation. Submitting
            needs your EVM window to include that account.
          </p>
          <div className="field">
            <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Lifeboat account 0x…" aria-label="Other account" />
            <button className="btn btn-ghost btn-sm" disabled={!!busy || !other} onClick={() => run("Opening a window for that account…", async () => ({ msg: "EVM window opened for that account and the factory.", hash: await lbkey.openWindow(acc, [addr(other), FACTORY!]) }))}>Open window for it</button>
          </div>

          <h3 className="serif" style={{ fontSize: 26, marginTop: 32 }}>Sign as guardian</h3>
          <div className="field">
            <input className="input" value={newOwner} onChange={(e) => setNewOwner(e.target.value)} placeholder="Recover to new owner 0x… or qor1…" aria-label="New owner for recovery" />
            <button className="btn btn-ghost" disabled={!!busy || !other || !newOwner} onClick={() => run("Signing the recovery digest…", async () => {
              const a = addr(other);
              const no = addr(newOwner);
              const d = (await pub.readContract({ address: a, abi: accountAbi, functionName: "recoveryDigest", args: [no, await registeredKeyHash(no)] })) as Hex;
              const gs = (await pub.readContract({ address: a, abi: accountAbi, functionName: "guardians" })) as Hex[];
              const idx = gs.findIndex((g) => g.toLowerCase() === acc.evm.toLowerCase());
              if (idx < 0) throw new Error("This key is not a guardian of that account.");
              setMySig(`${idx}:${lbkey.signDigest(acc, d)}`);
              return { msg: `Signed as guardian #${idx}. Share the line below with whoever submits.` };
            })}>Sign recovery</button>
          </div>
          {mySig && (
            <div style={{ marginTop: 12 }}>
              <textarea className="input" readOnly style={{ width: "100%", height: 80, padding: 12 }} value={mySig} aria-label="Your guardian signature" />
              <button className="link small" onClick={() => navigator.clipboard.writeText(mySig)}>Copy signature line</button>
            </div>
          )}

          <h3 className="serif" style={{ fontSize: 26, marginTop: 32 }}>Submit a recovery</h3>
          <label className="lbl" htmlFor="sl">Guardian signature lines (index:0x…), one per line</label>
          <textarea id="sl" className="input" style={{ width: "100%", height: 96, padding: 12 }} value={sigLines} onChange={(e) => setSigLines(e.target.value)} />
          <button className="btn btn-ghost" style={{ marginTop: 12 }} disabled={!!busy || !other || !newOwner || !sigLines} onClick={() => run("Submitting guardian signatures…", async () => {
            const parts = sigLines.split(/\s+/).filter(Boolean).map((l) => l.split(":")).map(([i, sg]) => [BigInt(i), sg as Hex] as const).sort((x, y) => (x[0] < y[0] ? -1 : 1));
            return { msg: "Recovery started; finalize after the delay.", hash: await send(addr(other), "startRecovery", [addr(newOwner), parts.map((p) => p[0]), parts.map((p) => p[1])]) };
          })}>Start recovery</button>

          <h3 className="serif" style={{ fontSize: 26, marginTop: 32 }}>Accept a rotation</h3>
          <p className="muted small">If this browser's key is the proposed new owner of the account above, prove it:</p>
          <button className="btn btn-ghost" disabled={!!busy || !other} onClick={() => run("Signing with the new key…", async () => {
            const a = addr(other);
            const d = (await pub.readContract({ address: a, abi: accountAbi, functionName: "rotationDigest" })) as Hex;
            return { msg: "Rotation accepted; finalize after the delay.", hash: await send(a, "acceptRotation", [lbkey.signDigest(acc, d)]) };
          })}>Accept rotation with this key</button>
        </div>
      )}

      {busy && <div className="note" aria-live="polite">{busy}</div>}
      {err && <div className="note bad" role="alert">{err}</div>}
      {ok && <div className="note ok" aria-live="polite">{ok.msg} {ok.hash && <a className="mono" href={to(`inspector?tx=${ok.hash}`)}>Inspect</a>}</div>}
    </div>
  );
}
