import { useEffect, useState } from "react";
import { to } from "../lib/nav";
import { encodeFunctionData, erc20Abi, formatUnits, getAddress, isAddress, parseAbi, type Hex } from "viem";
import { hexToBech32 } from "@qorechain/sdk";
import { TOKENS } from "../config";
import { pub } from "../lib/chain";
import { qorexSend, type Coin } from "../lib/qorex";
import { GAS_RESERVE_WEI, scan, type Report } from "../lib/readiness";
import { useSession } from "../lib/session";
import { useWallet } from "../lib/wallet";

const PROBE = parseAbi(["function keyHash() view returns (bytes32)", "function owner() view returns (address)"]);
const WEI_PER_UQOR = 10n ** 12n;

interface Plan {
  coins: (Coin & { label: string })[];
}

async function isLifeboat(a: Hex): Promise<boolean> {
  try {
    await pub.readContract({ address: a, abi: PROBE, functionName: "keyHash" });
    return true;
  } catch {
    return false;
  }
}

export function Migrate() {
  const w = useWallet();
  const s = useSession();
  const [dest, setDest] = useState<string>("");
  const [before, setBefore] = useState<Report | null>(null);
  const [after, setAfter] = useState<Report | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);

  useEffect(() => {
    if (!dest && (s.account ?? null)) setDest(s.account!);
  }, [s.account, dest]);

  async function analyse() {
    if (!w.qor || !w.evm) return;
    setErr(null);
    setAfter(null);
    setTx(null);
    setBusy("Scanning your QoreX address…");
    try {
      const r = await scan(w.qor, setBusy);
      setBefore(r);
      const [qor, ...toks] = await Promise.all([
        pub.getBalance({ address: w.evm }),
        ...TOKENS.map((t) => pub.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [w.evm!] })),
      ]);
      const coins: Plan["coins"] = [];
      const movable = qor > GAS_RESERVE_WEI ? (qor - GAS_RESERVE_WEI) / WEI_PER_UQOR : 0n;
      if (movable > 0n) coins.push({ denom: "uqor", amount: movable.toString(), label: `${formatUnits(movable, 6)} QOR` });
      TOKENS.forEach((t, i) => {
        const b = toks[i] as bigint;
        if (b > 0n) coins.push({ denom: `erc20:${t.address}`, amount: b.toString(), label: `${formatUnits(b, t.decimals)} ${t.symbol}` });
      });
      setPlan({ coins });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (w.qor) void analyse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.qor]);

  async function migrate() {
    setErr(null);
    try {
      const d = dest.trim();
      if (!isAddress(d)) throw new Error("Destination must be your Lifeboat account's 0x address.");
      const to = getAddress(d);
      setBusy("Checking the destination is a Lifeboat account…");
      if (!(await isLifeboat(to))) throw new Error("That address is not a Lifeboat account.");
      setBusy("Waiting for QoreX: approve one hybrid-signed transaction…");
      const r = await qorexSend(w.qor!, hexToBech32(to, "qor"), plan!.coins, "Lifeboat migrate: get off the old keys");
      setTx(r.txHash);
      setBusy("Waiting for the block, then re-scanning…");
      await new Promise((x) => setTimeout(x, 7000));
      setAfter(await scan(w.qor!));
    } catch (e) {
      setErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(token: Hex, spender: Hex) {
    setErr(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const eth = (window as any).ethereum;
    if (!eth) return setErr("QoreX's EVM provider (window.ethereum) was not found.");
    try {
      setBusy("Waiting for QoreX (EVM)…");
      const [from] = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, 0n] });
      const hash = await eth.request({ method: "eth_sendTransaction", params: [{ from, to: token, data }] });
      setTx(hash as string);
      await pub.waitForTransactionReceipt({ hash: hash as Hex });
      await analyse();
    } catch (e) {
      setErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="wrap page">
      <h1 className="title">
        Migrate <em>now</em>
      </h1>
      <p className="lede">
        One hybrid-signed QoreX transaction sweeps everything exposed on your ECDSA address into your Lifeboat
        account. It is the last time the classical key matters for those assets.
      </p>

      {!w.qor ? (
        <div className="cta">
          <button className="btn btn-primary" onClick={w.connect}>Connect QoreX</button>
          <a className="link" href={to("scanner")}>Scan an address first</a>
        </div>
      ) : (
        <>
          <div className="rows">
            <div className="row"><div>From (ECDSA + hybrid)</div><div className="mono">{w.qor}</div><div /></div>
            <div className="row">
              <div>To (Lifeboat)</div>
              <div>
                <input className="input" style={{ width: "100%" }} value={dest} onChange={(e) => setDest(e.target.value)} placeholder="0x… your Lifeboat account" aria-label="Lifeboat account address" />
                {!s.account && <div className="muted small" style={{ marginTop: 6 }}>No account yet? <a href={to("account")}>Create one</a>.</div>}
              </div>
              <div />
            </div>
          </div>

          {before && (
            <div className="score">
              <span className="score-num">{after ? after.score : before.score}</span>
              <span className="score-of">/ 100{after ? <span className="muted"> · was {before.score}</span> : null}</span>
            </div>
          )}

          {plan && !after && (
            <div className="section">
              <h2>In this <em>batch</em></h2>
              {plan.coins.length === 0 ? (
                <div className="note ok">Nothing above the 1 QOR fee reserve to move.</div>
              ) : (
                <div className="rows">
                  {plan.coins.map((c) => (
                    <div className="row" key={c.denom}>
                      <div><span className="status bad">exposed</span></div>
                      <div className="serif" style={{ fontSize: 26 }}>{c.label}</div>
                      <div className="mono small muted">{c.denom.length > 20 ? `${c.denom.slice(0, 16)}…` : c.denom}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className="cta">
                <button className="btn btn-primary" disabled={!!busy || plan.coins.length === 0 || !dest} onClick={migrate}>
                  Migrate in one transaction
                </button>
                <span className="muted small">1 QOR stays behind for fees. Token transfers use their bank denoms (erc20:0x…).</span>
              </div>
            </div>
          )}

          {before && before.exposures.some((x) => x.kind === "approval") && (
            <div className="section">
              <h2>Open <em>approvals</em></h2>
              <div className="rows">
                {before.exposures.filter((x) => x.kind === "approval").map((x) => (
                  <div className="row" key={`${x.token}${x.spender}`}>
                    <div><span className="status bad">{x.asset}</span></div>
                    <div className="mono small">{x.amount} · spender {x.spender}</div>
                    <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => revoke(x.token!, x.spender!)}>Revoke</button>
                  </div>
                ))}
              </div>
              <p className="muted small" style={{ marginTop: 12 }}>Revoking is an EVM transaction from your QoreX address, so QoreX may ask you to open an EVM window for the token contract.</p>
            </div>
          )}
        </>
      )}

      {busy && <div className="note" aria-live="polite">{busy}</div>}
      {err && <div className="note bad" role="alert">{err}</div>}
      {tx && (
        <div className="note ok">
          Done. <a className="mono" href={to(`inspector?tx=${tx}`)}>Inspect the transaction</a>
          {after && <> · <a href={to(`scanner?a=${w.qor}`)}>full readiness report</a></>}
        </div>
      )}
    </div>
  );
}
