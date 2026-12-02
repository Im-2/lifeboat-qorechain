import { EVM_CHAIN_ID, EVM_RPC, NETWORK } from "../config";
import { to } from "../lib/nav";

const REPO = "https://github.com/Im-2/lifeboat-qorechain";

export function Footer() {
  return (
    <footer className="site-footer" id="footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <a className="wordmark" href={to("")} aria-label="Lifeboat home">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 14h18l-2.6 5.5H5.6z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                <path d="M12 3v11M12 4l5.5 7H12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              Lifeboat
            </a>
            <p className="muted small">Get off the old keys before Q-Day.</p>
          </div>

          <nav aria-label="Product">
            <h2 className="footer-h">Product</h2>
            <ul>
              <li><a href={to("scanner")}>Scanner</a></li>
              <li><a href={to("account")}>Account</a></li>
              <li><a href={to("migrate")}>Migrate</a></li>
              <li><a href={to("inspector")}>Inspector</a></li>
              <li><a href={to("recovery")}>Recovery</a></li>
            </ul>
          </nav>

          <nav aria-label="On this page and documentation">
            <h2 className="footer-h">Learn</h2>
            <ul>
              <li><a href={to("docs")}>Documentation</a></li>
              <li><a href={to("#how")}>How it works</a></li>
              <li><a href={to("#verify")}>Verify on chain</a></li>
              <li><a href={to("#security")}>Security</a></li>
              <li><a href={to("#faq")}>FAQ</a></li>
            </ul>
          </nav>

          <nav aria-label="Source and trust">
            <h2 className="footer-h">Trust</h2>
            <ul>
              <li><a href={REPO} target="_blank" rel="noreferrer">GitHub repository</a></li>
              <li><a href={`${REPO}/blob/main/docs/AUDIT.md`} target="_blank" rel="noreferrer">Audit status</a></li>
              <li><a href={`${REPO}/blob/main/docs/THREAT_MODEL.md`} target="_blank" rel="noreferrer">Threat model</a></li>
              <li><a href={`${REPO}/tree/main/docs/cbom`} target="_blank" rel="noreferrer">CBOM</a></li>
            </ul>
          </nav>

          <div>
            <h2 className="footer-h">Network</h2>
            <dl className="netinfo">
              <dt>Chain</dt>
              <dd className="mono">{NETWORK}</dd>
              <dt>EVM chain ID</dt>
              <dd className="mono">{EVM_CHAIN_ID}</dd>
              <dt>EVM RPC</dt>
              <dd className="mono">{EVM_RPC.replace("https://", "")}</dd>
            </dl>
            <a className="small" href="https://dashboard.qorechain.io/explorer" target="_blank" rel="noreferrer">Block explorer ↗</a>
          </div>
        </div>

        <div className="footer-base">
          <p>
            Built for the QoreChain <em>Build Before Q-Day</em> developer fest. Licensed under{" "}
            <a href={`${REPO}/blob/main/LICENSE`} target="_blank" rel="noreferrer">Apache-2.0</a>.
          </p>
          <p>Runs on the QoreChain testnet only. Test QOR has no value, and nothing here is financial advice.</p>
        </div>
      </div>
    </footer>
  );
}
