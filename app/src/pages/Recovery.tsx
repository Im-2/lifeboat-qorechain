import { useSession } from "../lib/session";

/** Key rotation and guardian recovery are stretch work (spec phase 6). This screen says so plainly. */
export function Recovery() {
  const s = useSession();
  return (
    <div className="wrap page">
      <h1 className="title">
        Recovery <em>and keys</em>
      </h1>
      <p className="lede">
        Your account is controlled by one ML-DSA-87 key, pinned by its hash when the account was created. Back up the
        recovery phrase: it restores that key in any browser.
      </p>
      <div className="rows">
        <div className="row">
          <div>Lifeboat key</div>
          <div className="mono">{s.stored?.qor ?? "none in this browser"}</div>
          <a className="btn btn-ghost btn-sm" href="#/account">{s.stored ? "Open account" : "Create or restore"}</a>
        </div>
        <div className="row">
          <div>Restore elsewhere</div>
          <div>Open Account in another browser and choose “Restore from a recovery phrase”.</div>
          <div />
        </div>
        <div className="row">
          <div>Key rotation</div>
          <div><span className="status off">not deployed</span><div className="muted small" style={{ marginTop: 4 }}>Planned: rotate(newKey) signed by the old and the new key, after a delay.</div></div>
          <div />
        </div>
        <div className="row">
          <div>Guardians</div>
          <div><span className="status off">not deployed</span><div className="muted small" style={{ marginTop: 4 }}>Planned: k of n guardians with their own PQ keys, a delay, and an owner cancel.</div></div>
          <div />
        </div>
      </div>
      <div className="note warn">
        Until rotation ships, rotating or re-registering the owner's key in the chain's registry freezes the account
        (the pinned hash no longer matches). Funds stay safe but cannot move. Do not rotate the key of an account that
        holds funds.
      </div>
    </div>
  );
}
