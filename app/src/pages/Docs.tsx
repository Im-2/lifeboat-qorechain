import deployments from "../generated/diana.json";
import { to } from "../lib/nav";
import { EXPLORER_TX, FACTORY, PQC_KEY_STATUS, PQC_VERIFY } from "../config";

const dep = deployments as unknown as {
  accounts: Record<string, { evm: string; qor: string; role: string; lifeboat?: string }>;
  txs: { label: string; hash: string; lane: string; gasUsed?: string }[];
};

function Flow() {
  const box = (x: number, y: number, w: number, title: string, sub: string) => (
    <g>
      <rect x={x} y={y} width={w} height={64} rx={3} fill="none" stroke="rgba(255,255,255,0.22)" />
      <text x={x + 16} y={y + 27} fill="#f4f5f7" fontFamily="Inter, sans-serif" fontSize={15} fontWeight={500}>{title}</text>
      <text x={x + 16} y={y + 48} fill="#9aa0ad" fontFamily="Inter, sans-serif" fontSize={13}>{sub}</text>
    </g>
  );
  const arrow = (x1: number, x2: number, y: number, label: string) => (
    <g>
      <line x1={x1} y1={y} x2={x2 - 6} y2={y} stroke="rgba(255,255,255,0.45)" />
      <path d={`M${x2 - 8} ${y - 4}L${x2} ${y}L${x2 - 8} ${y + 4}`} fill="none" stroke="rgba(255,255,255,0.45)" />
      <text x={(x1 + x2) / 2} y={y - 10} textAnchor="middle" fill="#9aa0ad" fontFamily="Inter, sans-serif" fontSize={12}>{label}</text>
    </g>
  );
  return (
    <svg viewBox="0 0 1000 220" role="img" aria-label="Flow: the browser signs the digest with ML-DSA-87, a relayer submits it, the account checks pqcKeyStatus and pqcVerify, then executes" style={{ width: "100%", marginTop: 32 }}>
      {box(0, 20, 220, "Your browser", "ML-DSA-87 signs the digest")}
      {arrow(220, 300, 52, "4,627-byte signature")}
      {box(300, 20, 180, "Any relayer", "scoped EVM window")}
      {arrow(480, 560, 52, "executeBatch")}
      {box(560, 20, 200, "LifeboatAccount", "nonce · deadline · limits")}
      {arrow(760, 840, 52, "calls")}
      {box(840, 20, 160, "Targets", "QOR, tokens, dApps")}
      <line x1={660} y1={84} x2={660} y2={140} stroke="rgba(255,255,255,0.45)" />
      {box(520, 140, 280, "pqcKeyStatus 0x…0a02 · pqcVerify 0x…0a01", "chain precompiles: fail closed")}
    </svg>
  );
}

export function Docs() {
  const accounts = Object.entries(dep.accounts);
  return (
    <div className="wrap page">
      <h1 className="title">
        How it <em>works</em>
      </h1>
      <p className="lede">
        A Lifeboat account is a smart account on QoreChain's EVM that only moves when its owner's ML-DSA-87 signature
        checks out on chain. A quantum attacker who recovers the old ECDSA key can still send transactions, but cannot
        move a single wei out of the account.
      </p>
      <Flow />

      <div className="section">
        <h2>The <em>signed</em> action</h2>
        <pre className="code" style={{ marginTop: 20 }}>{`digest = keccak256("\\x19\\x01" ‖ domainSeparator ‖ keccak256(abi.encode(
  BATCH_TYPEHASH, keccak256(callHash₁ ‖ … ‖ callHashₙ), nonce, deadline, policyVersion)))

domain   = EIP712Domain("Lifeboat", "1", chainId 9800, verifyingContract = the account)
callHash = keccak256(abi.encode(CALL_TYPEHASH, target, value, keccak256(data)))

valid iff  block.timestamp ≤ deadline  and  nonce == account.nonce
       and pqcKeyStatus(owner) = (registered, ML-DSA-87, pubkey, proven)
       and keccak256(pubkey) == pinned keyHash
       and pqcVerify(pubkey, signature, digest) == true   // exactly one word, value 1`}</pre>
        <div className="rows">
          <div className="row"><div>Replay</div><div>Nonce consumed before any call; chain id and account address in the domain.</div><div /></div>
          <div className="row"><div>Policy changes</div><div>Limits and allowlist change only through PQ-signed self-calls; each bumps policyVersion, which voids older signatures.</div><div /></div>
          <div className="row"><div>Fail closed</div><div>A precompile revert, empty, short, long or non-canonical answer is treated as invalid.</div><div /></div>
          <div className="row"><div>No back doors</div><div>Immutable contracts, no admin, no ecrecover, no tx.origin.</div><div /></div>
        </div>
      </div>

      <div className="section">
        <h2>Verify it <em>yourself</em></h2>
        <pre className="code" style={{ marginTop: 20 }}>{`# the factory's runtime code holds both precompile addresses
cast code ${FACTORY ?? "<factory>"} --rpc-url https://evm-testnet.qore.host | grep -o -i "0000000000000000000000000000000000000a0[12]"

# an account calls them, and pins the owner's key
cast call <account> "pqcVerifyPrecompile()(address)" --rpc-url https://evm-testnet.qore.host
cast call <account> "keyHash()(bytes32)"             --rpc-url https://evm-testnet.qore.host`}</pre>
        <p className="muted" style={{ marginTop: 12 }}>Or paste any Lifeboat transaction into the <a href={to("inspector")}>Inspector</a>: it recomputes the digest and re-runs pqcVerify live.</p>
      </div>

      <div className="section">
        <h2>Deployed on <em>diana</em></h2>
        <div className="rows">
          <div className="row"><div>LifeboatFactory</div><div className="mono">{FACTORY ?? "—"}</div><div /></div>
          <div className="row"><div>pqcVerify · pqcKeyStatus</div><div className="mono">{PQC_VERIFY} · {PQC_KEY_STATUS}</div><div /></div>
          {accounts.filter(([, a]) => a.lifeboat).map(([n, a]) => (
            <div className="row" key={n}><div>Account ({n})</div><div className="mono">{a.lifeboat} · owner {a.qor}</div><div /></div>
          ))}
        </div>
        <div className="rows">
          {dep.txs.slice(-10).reverse().map((t) => (
            <div className="row" key={t.hash}>
              <div className="small">{t.label}</div>
              <div className="mono small">{t.gasUsed ? `${Number(t.gasUsed).toLocaleString()} gas` : t.lane}</div>
              <a className="mono small" href={t.lane === "evm" ? to(`inspector?tx=${t.hash}`) : to(`inspector?tx=${t.hash}`)}>inspect</a>
            </div>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 12 }}>
          Explorer: <a href={EXPLORER_TX} target="_blank" rel="noreferrer">explore.qore.network</a>. Full list in <span className="mono">deployments/diana.json</span>.
        </p>
      </div>

      <div className="section">
        <h2>Limits, <em>honestly</em></h2>
        <div className="rows">
          <div className="row"><div>Testnet only</div><div>qorechain-diana, EVM chain id 9800. Test QOR has no value.</div><div /></div>
          <div className="row"><div>Trust</div><div>Assumes the pqcVerify and pqcKeyStatus precompiles are correct and the chain enforces hybrid signatures as documented.</div><div /></div>
          <div className="row"><div>Your key</div><div>The Lifeboat key lives encrypted in this browser. Lose the phrase and the passphrase, and the account cannot be spent. Guardian recovery is not deployed yet.</div><div /></div>
          <div className="row"><div>Limits</div><div>Daily limits slow a thief with your PQ key; they do not stop one.</div><div /></div>
          <div className="row"><div>Scanner</div><div>Approvals are read from the last 3 days only (diana caps log queries at 10,000 blocks).</div><div /></div>
          <div className="row"><div>Tests</div><div>Unit tests use MockPQC, a mock of the precompiles; real verification is exercised only on diana.</div><div /></div>
        </div>
      </div>
    </div>
  );
}
