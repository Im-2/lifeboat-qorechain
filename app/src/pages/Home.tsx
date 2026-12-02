import { useEffect, useState } from "react";
import { to } from "../lib/nav";
import { formatEther } from "viem";
import { FACTORY } from "../config";
import { readStats, type Stats } from "../lib/chain";

/** A faint lattice: points of a skewed 2-D lattice joined to their neighbours (a nod to ML-DSA's module lattices). */
function Lattice() {
  const pts: [number, number][] = [];
  const b1 = [92, 18];
  const b2 = [30, 84];
  for (let i = -4; i < 22; i++) for (let j = -2; j < 10; j++) pts.push([i * b1[0] + j * b2[0], i * b1[1] + j * b2[1]]);
  const seg = (a: [number, number], b: [number, number]) => `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
  const d = pts
    .flatMap(([x, y]) => [seg([x, y], [x + b1[0], y + b1[1]]), seg([x, y], [x + b2[0], y + b2[1]])])
    .join("");
  return (
    <svg className="lattice" viewBox="0 0 1600 760" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="fade" cx="75%" cy="30%" r="70%">
          <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id="m">
          <rect width="1600" height="760" fill="url(#fade)" />
        </mask>
      </defs>
      <g mask="url(#m)">
        <path d={d} stroke="#fff" strokeOpacity="0.07" strokeWidth="1" fill="none" />
        {pts.map(([x, y], k) => (
          <circle key={k} cx={x} cy={y} r={k % 7 === 0 ? 2 : 1.2} fill="#fff" fillOpacity={k % 7 === 0 ? 0.28 : 0.14} />
        ))}
      </g>
    </svg>
  );
}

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

export function Home() {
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
  const value =
    s?.valueWei == null
      ? "—"
      : Number(formatEther(s.valueWei)).toLocaleString("en-US", { maximumFractionDigits: 2 });

  return (
    <>
      <section className="hero">
        <Lattice />
        <div className="wrap hero-inner">
          <h1>
            Get off the old keys before <em>Q-Day</em>
          </h1>
          <p className="lede">
            Lifeboat moves your funds into an account that only a post-quantum signature can spend, and shows you what
            is still exposed.
          </p>
          <div className="cta">
            <a className="btn btn-primary" href={to("scanner")}>
              Scan an address
            </a>
            <a className="link" href={to("account")}>
              Create an account
            </a>
            <a className="link" href={to("docs")}>
              How it works
            </a>
            <p className="cta-note">
              Every action from a Lifeboat account carries an ML-DSA-87 signature that QoreChain's{" "}
              <span className="mono">pqcVerify</span> precompile checks on chain. A stolen ECDSA key alone moves
              nothing.
            </p>
          </div>
        </div>
      </section>
      <section className="wrap" aria-label="Live numbers from qorechain-diana">
        <div className="stats">
          <Stat
            label="Accounts created"
            value={loading ? "…" : fmt(s.accounts)}
            sub={FACTORY ? "AccountCreated events, read live" : "factory not deployed yet"}
          />
          <Stat
            label="PQ-signed actions"
            value={loading ? "…" : fmt(s.actions)}
            sub={s?.actionCalls != null ? `${s.actionCalls.toLocaleString()} calls verified by pqcVerify` : "ActionExecuted events"}
          />
          <Stat
            label="Keys registered"
            value={loading ? "…" : fmt(s.keys)}
            sub={s?.owners != null ? `of ${s.owners} owners, via pqcKeyStatus` : "ML-DSA-87, via pqcKeyStatus"}
          />
          <Stat label="Held in Lifeboat accounts" value={loading ? "…" : value} sub="QOR, summed from account balances" />
        </div>
      </section>
    </>
  );
}
