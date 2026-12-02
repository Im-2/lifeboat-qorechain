import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  isAddress,
  parseEther,
  getAddress,
  type Hex,
} from "viem";
import { bech32ToHex, hexToBech32 } from "@qorechain/sdk";
import accountAbi from "../abi/LifeboatAccount.json";
import factoryAbi from "../abi/LifeboatFactory.json";
import { EXPLORER_TX, FACTORY, FAUCET, TOKENS } from "../config";
import { ACTION_EXECUTED, keyStatus, pub, scanLogs, type KeyStatus } from "../lib/chain";
import * as lbkey from "../lib/lbkey";
import { qorexSend } from "../lib/qorex";
import { SALT0, useSession } from "../lib/session";
import { short, useWallet } from "../lib/wallet";

type Busy = string | null;

function TxLink({ hash, label }: { hash: string; label?: string }) {
  const h = hash.startsWith("0x") ? hash : hash.toUpperCase();
  return (
    <a className="mono" href={`#/inspector?tx=${h}`}>
      {label ?? short(h, 8)}
    </a>
  );
}

function Step({ n, title, status, children }: { n: number; title: string; status: ReactNode; children?: ReactNode }) {
  return (
    <div className="row">
      <div>
        <span className="serif" style={{ fontSize: 22, color: "var(--text)" }}>{n}.</span> {title}
      </div>
      <div>{status}</div>
      <div>{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------ key creation / unlock

function KeyGate() {
  const s = useSession();
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [phrase, setPhrase] = useState("");
  const [restore, setRestore] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState<Awaited<ReturnType<typeof lbkey.create>> | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [err, setErr] = useState<string | null>(null);

  async function doCreate(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (pass !== pass2) return setErr("The passphrases differ.");
    setBusy("Generating your ML-DSA-87 and secp256k1 keys in this browser…");
    try {
      const r = await lbkey.create(pass, restore ? phrase : undefined);
      if (restore) s.setAcc(r.acc);
      else {
        setPending(r);
        setShown(r.mnemonic);
      }
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(null);
    }
  }

  async function doUnlock(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy("Decrypting your key…");
    try {
      s.setAcc(await lbkey.unlock(pass));
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(null);
    }
  }

  if (shown && pending) {
    return (
      <div className="section">
        <h2>
          Your recovery <em>phrase</em>
        </h2>
        <p className="lede">
          This phrase is your Lifeboat key: it derives both the ML-DSA-87 key that signs every action and the address
          that relays it. Write it down somewhere offline. It is shown once and never leaves this browser.
        </p>
        <pre className="code" style={{ marginTop: 24, fontSize: 16, whiteSpace: "pre-wrap" }}>{shown}</pre>
        <label className="small" style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 16 }}>
          <input type="checkbox" aria-label="I wrote the recovery phrase down" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I wrote it down
        </label>
        <div className="cta" style={{ marginTop: 20 }}>
          <button
            className="btn btn-primary"
            disabled={!saved}
            onClick={() => {
              setShown(null);
              s.setAcc(pending.acc);
            }}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  if (s.stored) {
    return (
      <form className="section" onSubmit={doUnlock}>
        <h2>
          Unlock your <em>key</em>
        </h2>
        <p className="muted" style={{ marginTop: 12 }}>
          Lifeboat key <span className="mono">{s.stored.qor}</span> is stored encrypted in this browser.
        </p>
        <div className="field">
          <input className="input" type="password" autoComplete="current-password" placeholder="Passphrase" value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Passphrase" />
          <button className="btn btn-primary" disabled={!!busy || !pass}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
        </div>
        {err && <div className="note bad" role="alert">{err}</div>}
        <p className="small muted" style={{ marginTop: 24 }}>
          Lost the passphrase? <button type="button" className="link small" onClick={() => confirm("Remove the encrypted key from this browser? You need the recovery phrase to get it back.") && s.forget()}>Remove the key from this browser</button>
        </p>
      </form>
    );
  }

  return (
    <form className="section" onSubmit={doCreate}>
      <h2>
        Create your Lifeboat <em>key</em>
      </h2>
      <p className="lede">
        A new post-quantum key pair is generated here, encrypted with your passphrase and kept only in this browser.
        QoreX does not expose arbitrary ML-DSA signing yet, so Lifeboat keeps its own key: QoreX funds it, and it signs
        every action of your account.
      </p>
      {restore && (
        <div style={{ marginTop: 24 }}>
          <label className="lbl" htmlFor="phrase">Recovery phrase</label>
          <textarea id="phrase" className="input" style={{ height: 96, padding: 12, width: "100%" }} value={phrase} onChange={(e) => setPhrase(e.target.value)} spellCheck={false} />
        </div>
      )}
      <div className="field">
        <input className="input" type="password" autoComplete="new-password" placeholder="Passphrase (10+ characters)" value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Passphrase" />
        <input className="input" type="password" autoComplete="new-password" placeholder="Repeat passphrase" value={pass2} onChange={(e) => setPass2(e.target.value)} aria-label="Repeat passphrase" />
      </div>
      <div className="cta" style={{ marginTop: 24 }}>
        <button className="btn btn-primary" disabled={!!busy}>
          {busy ? "Working…" : restore ? "Restore key" : "Generate key"}
        </button>
        <button type="button" className="link" onClick={() => setRestore((r) => !r)}>
          {restore ? "Generate a new key instead" : "Restore from a recovery phrase"}
        </button>
      </div>
      {busy && <p className="muted small" style={{ marginTop: 12 }}>{busy}</p>}
      {err && <div className="note bad" role="alert">{err}</div>}
    </form>
  );
}

// ------------------------------------------------------------------ onboarding + account

interface Snapshot {
  keyQor: bigint;
  key: KeyStatus | null;
  window: Awaited<ReturnType<typeof lbkey.windowStatus>> | null;
  acct?: {
    qor: bigint;
    tokens: { symbol: string; bal: bigint; decimals: number }[];
    nonce: bigint;
    policyVersion: bigint;
    availableQor: bigint;
    capQor: bigint;
  };
}

export function Account() {
  const s = useSession();
  const w = useWallet();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ msg: string; hash?: string } | null>(null);
  const [actions, setActions] = useState<{ hash: Hex; target: Hex; value: bigint; nonce: bigint }[]>([]);

  const load = useCallback(async () => {
    if (!s.acc) return;
    const acc = s.acc;
    const [keyQor, key, win] = await Promise.all([
      pub.getBalance({ address: acc.evm as Hex }),
      keyStatus(acc.evm as Hex).catch(() => null),
      lbkey.windowStatus(acc).catch(() => null),
    ]);
    const next: Snapshot = { keyQor, key, window: win };
    if (s.account) {
      const a = s.account;
      const r = (fn: string, args: unknown[] = []) => pub.readContract({ address: a, abi: accountAbi, functionName: fn, args }) as Promise<unknown>;
      const [qor, nonce, policyVersion, avail, lim, ...toks] = await Promise.all([
        pub.getBalance({ address: a }),
        r("nonce"),
        r("policyVersion"),
        r("available", ["0x0000000000000000000000000000000000000000"]),
        r("limits", ["0x0000000000000000000000000000000000000000"]),
        ...TOKENS.map((t) => pub.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [a] })),
      ]);
      next.acct = {
        qor,
        nonce: nonce as bigint,
        policyVersion: policyVersion as bigint,
        availableQor: avail as bigint,
        capQor: (lim as [bigint, bigint, bigint])[0],
        tokens: TOKENS.map((t, i) => ({ symbol: t.symbol, decimals: t.decimals, bal: toks[i] as bigint })),
      };
      const from = (await pub.getBlockNumber()) - 30_000n;
      scanLogs((fromBlock, toBlock) => pub.getLogs({ address: a, event: ACTION_EXECUTED, fromBlock, toBlock }), from > 0n ? from : 0n)
        .then((logs) =>
          setActions(
            logs
              .map((l) => ({ hash: l.transactionHash!, target: l.args.target as Hex, value: l.args.value!, nonce: l.args.nonce! }))
              .reverse(),
          ),
        )
        .catch(() => undefined);
    }
    setSnap(next);
  }, [s.acc, s.account]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  async function step(label: string, fn: () => Promise<{ msg: string; hash?: string } | void>) {
    setErr(null);
    setDone(null);
    setBusy(label);
    try {
      const r = await fn();
      if (r) setDone(r);
      await s.refresh();
      await load();
    } catch (x) {
      setErr(x instanceof Error ? x.message.split("\n")[0] : String(x));
    } finally {
      setBusy(null);
    }
  }

  if (!s.acc) {
    return (
      <div className="wrap page">
        <h1 className="title">
          Your <em>Lifeboat</em>
        </h1>
        <p className="lede">An account that only an ML-DSA-87 signature can spend, verified on chain by the pqcVerify precompile.</p>
        {!FACTORY && <div className="note warn">The factory is not deployed yet.</div>}
        <KeyGate />
      </div>
    );
  }

  const acc = s.acc;
  const target = (s.account ?? s.predicted) as Hex | null;
  const keyOk = !!snap?.key?.registered && snap.key.proven;
  const winOk = !!snap?.window?.found && snap.window.live && Number(snap.window.remainingTxs) > 0;
  const funded = (snap?.keyQor ?? 0n) >= parseEther("0.3");

  return (
    <div className="wrap page">
      <h1 className="title">
        Your <em>Lifeboat</em>
      </h1>
      <p className="lede">
        Lifeboat key <span className="mono">{acc.cosmos}</span>
        {s.account && (
          <>
            {" "}
            owns account <span className="mono">{s.account}</span>
          </>
        )}
        .
      </p>

      <div className="rows">
        <Step
          n={1}
          title="Fund the key"
          status={
            <>
              <span className={`status ${funded ? "ok" : "warn"}`}>{snap ? `${Number(formatEther(snap.keyQor)).toFixed(3)} QOR` : "…"}</span>
              <div className="muted small" style={{ marginTop: 4 }}>
                Pays the small fees for registering, opening windows and relaying. Faucet: <a href={FAUCET} target="_blank" rel="noreferrer">dashboard.qorechain.io/faucet</a>
              </div>
            </>
          }
        >
          {w.qor ? (
            <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => step("Waiting for QoreX…", async () => {
              const r = await qorexSend(w.qor!, acc.cosmos, [{ denom: "uqor", amount: "3000000" }], "Fund my Lifeboat key");
              await new Promise((x) => setTimeout(x, 6000));
              return { msg: "Sent 3 QOR from QoreX (hybrid-signed).", hash: r.txHash };
            })}>Send 3 QOR from QoreX</button>
          ) : (
            <button className="btn btn-ghost btn-sm" onClick={w.connect}>Connect QoreX</button>
          )}
        </Step>

        <Step
          n={2}
          title="Register ML-DSA-87 key"
          status={
            <>
              <span className={`status ${keyOk ? "ok" : snap?.key?.registered ? "warn" : "bad"}`}>
                {!snap ? "…" : keyOk ? "verified on chain" : snap.key?.registered ? "registered, not proven" : "not registered"}
              </span>
              <div className="muted small" style={{ marginTop: 4 }}>
                {keyOk ? `pqcKeyStatus: algorithm ${snap!.key!.algorithmId} (ML-DSA-87), ${snap!.key!.pubkeyBytes.toLocaleString()}-byte key, possession proven` : "One classical transaction carrying a proof of possession."}
              </div>
            </>
          }
        >
          {!keyOk && (
            <button className="btn btn-ghost btn-sm" disabled={!!busy || !funded} onClick={() => step("Registering your key…", async () => {
              const h = await lbkey.registerKey(acc);
              await new Promise((x) => setTimeout(x, 6000));
              return { msg: "ML-DSA-87 key registered.", hash: h };
            })}>Register</button>
          )}
        </Step>

        <Step
          n={3}
          title="Open a scoped EVM window"
          status={
            <>
              <span className={`status ${winOk ? "ok" : "off"}`}>
                {!snap?.window ? "…" : winOk ? `live: ${snap.window.remainingTxs} txs, ${snap.window.remainingBlocks} blocks left` : "closed"}
              </span>
              <div className="muted small" style={{ marginTop: 4 }}>
                Hybrid-signed; allowed targets: the factory and your account only.
              </div>
            </>
          }
        >
          <button className="btn btn-ghost btn-sm" disabled={!!busy || !keyOk || !target} onClick={() => step("Opening a window (hybrid-signed)…", async () => {
            const h = await lbkey.openWindow(acc, [FACTORY!, target!]);
            return { msg: "EVM window opened, limited to the factory and your account.", hash: h };
          })}>{winOk ? "Open a new one" : "Open window"}</button>
        </Step>

        <Step
          n={4}
          title="Create the account"
          status={
            <>
              <span className={`status ${s.account ? "ok" : "off"}`}>{s.account ? "created" : "not yet"}</span>
              <div className="muted small mono" style={{ marginTop: 4 }}>{target ?? "—"}</div>
            </>
          }
        >
          {!s.account && (
            <button className="btn btn-primary btn-sm" disabled={!!busy || !keyOk || !winOk} onClick={() => step("Creating your account…", async () => {
              const data = encodeFunctionData({ abi: factoryAbi, functionName: "createAccount", args: [acc.evm, SALT0] });
              const { hash } = await lbkey.sendEvm(acc, { to: FACTORY!, data });
              return { msg: "Lifeboat account created.", hash };
            })}>Create</button>
          )}
        </Step>
      </div>

      {busy && <div className="note" aria-live="polite">{busy}</div>}
      {err && <div className="note bad" role="alert">{err}</div>}
      {done && (
        <div className="note ok" aria-live="polite">
          {done.msg} {done.hash && <TxLink hash={done.hash} label="Inspect transaction" />}
        </div>
      )}

      {s.account && snap?.acct && (
        <AccountPanel
          account={s.account}
          snap={snap.acct}
          busy={!!busy}
          winOk={winOk}
          step={step}
          actions={actions}
        />
      )}
    </div>
  );
}

function AccountPanel({
  account,
  snap,
  busy,
  winOk,
  step,
  actions,
}: {
  account: Hex;
  snap: NonNullable<Snapshot["acct"]>;
  busy: boolean;
  winOk: boolean;
  step: (label: string, fn: () => Promise<{ msg: string; hash?: string } | void>) => Promise<void>;
  actions: { hash: Hex; target: Hex; value: bigint; nonce: bigint }[];
}) {
  const s = useSession();
  const w = useWallet();
  const acc = s.acc!;
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("0.5");
  const [dep, setDep] = useState("2");
  const [preview, setPreview] = useState<{ calls: { target: Hex; value: bigint; data: Hex }[]; nonce: bigint; deadline: bigint; digest: Hex } | null>(null);

  function recipient(): Hex {
    const t = to.trim();
    if (/^qor1/.test(t)) return getAddress(bech32ToHex(t)) as Hex;
    if (isAddress(t)) return getAddress(t);
    throw new Error("Recipient must be a 0x or qor1 address.");
  }

  async function prepare() {
    const calls = [{ target: recipient(), value: parseEther(amount || "0"), data: "0x" as Hex }];
    const nonce = (await pub.readContract({ address: account, abi: accountAbi, functionName: "nonce" })) as bigint;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 15 * 60);
    const digest = (await pub.readContract({ address: account, abi: accountAbi, functionName: "digest", args: [calls, nonce, deadline] })) as Hex;
    setPreview({ calls, nonce, deadline, digest });
  }

  const cap = snap.capQor;
  return (
    <>
      <div className="section">
        <h2>
          Account <em>balance</em>
        </h2>
        <div className="stats" style={{ paddingBottom: 24 }}>
          <div className="stat">
            <div className="stat-label">QOR</div>
            <div className="stat-num">{Number(formatEther(snap.qor)).toLocaleString("en-US", { maximumFractionDigits: 4 })}</div>
            <div className="stat-sub">held by {short(account, 5)}</div>
          </div>
          {snap.tokens.map((t) => (
            <div className="stat" key={t.symbol}>
              <div className="stat-label">{t.symbol}</div>
              <div className="stat-num">{Number(formatUnits(t.bal, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}</div>
              <div className="stat-sub">ERC-20 on diana</div>
            </div>
          ))}
        </div>
        <div className="rows" style={{ marginTop: 0 }}>
          <div className="row"><div>Nonce</div><div className="mono">{snap.nonce.toString()} actions executed</div><div /></div>
          <div className="row"><div>Policy version</div><div className="mono">{snap.policyVersion.toString()}</div><div /></div>
          <div className="row">
            <div>Daily QOR limit</div>
            <div>{cap === 0n ? <span className="muted">none set</span> : `${formatEther(snap.availableQor)} of ${formatEther(cap)} QOR left in this 24 h window`}</div>
            <div />
          </div>
        </div>
      </div>

      <div className="section">
        <h2>
          Deposit
        </h2>
        <p className="muted" style={{ marginTop: 8 }}>From QoreX, hybrid-signed, straight to the account's address {hexToBech32(account, "qor")}.</p>
        <div className="field">
          <input className="input" style={{ flex: "0 1 200px" }} value={dep} onChange={(e) => setDep(e.target.value)} aria-label="Deposit amount in QOR" />
          <button className="btn btn-ghost" disabled={busy || !w.qor} onClick={() => step("Waiting for QoreX…", async () => {
            const r = await qorexSend(w.qor!, hexToBech32(account, "qor"), [{ denom: "uqor", amount: String(Math.round(Number(dep) * 1e6)) }], "Deposit into Lifeboat");
            await new Promise((x) => setTimeout(x, 6000));
            return { msg: `Deposited ${dep} QOR.`, hash: r.txHash };
          })}>{w.qor ? "Deposit from QoreX" : "Connect QoreX to deposit"}</button>
        </div>
      </div>

      <div className="section">
        <h2>
          Send with a <em>post-quantum</em> signature
        </h2>
        <p className="muted" style={{ marginTop: 8 }}>
          Your key signs the action's EIP-712 digest with ML-DSA-87 in this browser. The chain checks it with pqcVerify
          before a single wei moves.
        </p>
        <div className="field">
          <input className="input" placeholder="Recipient 0x… or qor1…" value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }} aria-label="Recipient" />
          <input className="input" style={{ flex: "0 1 160px" }} value={amount} onChange={(e) => { setAmount(e.target.value); setPreview(null); }} aria-label="Amount in QOR" />
          <button className="btn btn-ghost" disabled={busy || !to} onClick={() => step("Reading nonce and digest…", async () => { await prepare(); })}>Review</button>
        </div>
        {preview && (
          <div className="rows">
            <div className="row"><div>Call</div><div className="mono">{formatEther(preview.calls[0].value)} QOR → {preview.calls[0].target}</div><div /></div>
            <div className="row"><div>Nonce · deadline</div><div className="mono">{preview.nonce.toString()} · {new Date(Number(preview.deadline) * 1000).toLocaleTimeString()}</div><div /></div>
            <div className="row"><div>Digest you sign</div><div className="mono">{preview.digest}</div><div /></div>
            <div className="row">
              <div>Domain</div>
              <div className="mono small">Lifeboat v1 · chain 9800 · {account}</div>
              <button className="btn btn-primary btn-sm" disabled={busy || !winOk} title={winOk ? "" : "Open an EVM window first (step 3)"} onClick={() => step("Signing with ML-DSA-87 and relaying…", async () => {
                const sig = lbkey.signDigest(acc, preview.digest);
                const data = encodeFunctionData({ abi: accountAbi, functionName: "executeBatch", args: [preview.calls, preview.nonce, preview.deadline, sig] });
                const { hash, receipt } = await lbkey.sendEvm(acc, { to: account, data });
                setPreview(null);
                return { msg: `Sent. ${((sig.length - 2) / 2).toLocaleString()}-byte ML-DSA-87 signature verified on chain, ${receipt.gasUsed.toLocaleString()} gas.`, hash };
              })}>Sign and send</button>
            </div>
          </div>
        )}
      </div>

      <div className="section">
        <h2>Recent actions</h2>
        {actions.length === 0 ? (
          <p className="muted" style={{ marginTop: 12 }}>No PQ-signed actions in the last ~12 hours.</p>
        ) : (
          <div className="rows">
            {actions.slice(0, 12).map((a) => (
              <div className="row" key={`${a.hash}${a.nonce}`}>
                <div>nonce {a.nonce.toString()}</div>
                <div className="mono">{formatEther(a.value)} QOR → {short(a.target, 6)}</div>
                <TxLink hash={a.hash} label="Inspect" />
              </div>
            ))}
          </div>
        )}
        <p className="small muted" style={{ marginTop: 16 }}>
          Explorer: <a href={`${EXPLORER_TX}`} target="_blank" rel="noreferrer">explore.qore.network</a> (switch it to Testnet).
        </p>
      </div>
    </>
  );
}
