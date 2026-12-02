import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { current, to } from "./lib/nav";
import { NETWORK } from "./config";
import { blockHeight } from "./lib/chain";
import { useWallet, short } from "./lib/wallet";
import { Home } from "./pages/Home";
import { Placeholder } from "./pages/Placeholder";
import { Footer } from "./components/Footer";


// every page except Home loads on demand, so the first visit does not download the SDK and cryptography code
const Scanner = lazy(() => import("./pages/Scanner").then((m) => ({ default: m.Scanner })));
const Account = lazy(() => import("./pages/Account").then((m) => ({ default: m.Account })));
const Inspector = lazy(() => import("./pages/Inspector").then((m) => ({ default: m.Inspector })));
const Migrate = lazy(() => import("./pages/Migrate").then((m) => ({ default: m.Migrate })));
const Docs = lazy(() => import("./pages/Docs").then((m) => ({ default: m.Docs })));
const Recovery = lazy(() => import("./pages/Recovery").then((m) => ({ default: m.Recovery })));

export const ROUTES = [
  { path: "scanner", label: "Scanner" },
  { path: "account", label: "Account" },
  { path: "migrate", label: "Migrate" },
  { path: "inspector", label: "Inspector" },
  { path: "recovery", label: "Recovery" },
  { path: "docs", label: "Docs" },
] as const;

export type Route = "" | (typeof ROUTES)[number]["path"];

/** Path routing (see lib/nav.ts): real URLs like /docs, served as static files. */
function useRoute(): [Route, string] {
  const read = () => current() as [Route, string];
  const [r, setR] = useState(read);
  useEffect(() => {
    const f = () => {
      const next = read();
      setR(next);
      if (!location.hash) window.scrollTo(0, 0);
    };
    window.addEventListener("popstate", f);
    return () => window.removeEventListener("popstate", f);
  }, []);
  return r;
}

function Wordmark() {
  return (
    <a className="wordmark" href={to("")} aria-label="Lifeboat home">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 14h18l-2.6 5.5H5.6z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M12 3v11M12 4l5.5 7H12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      Lifeboat
    </a>
  );
}

function Header({ route }: { route: Route }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [height, setHeight] = useState<bigint | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const tick = () => blockHeight().then((h) => live && setHeight(h));
    tick();
    const t = setInterval(tick, 8000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => setOpen(false), [route]);
  return (
    <header className="hdr">
      <Wordmark />
      <nav id="tabs" className={`tabs${open ? " open" : ""}`} aria-label="Main">
        {ROUTES.map((r) => (
          <a key={r.path} className="tab" href={to(`${r.path}`)} aria-current={route === r.path ? "page" : undefined}>
            {r.label}
          </a>
        ))}
      </nav>
      <div className="hdr-right">
        <span
          className="pill"
          title={height ? `EVM chain id 9800 · block ${height.toLocaleString()}` : "EVM chain id 9800"}
        >
          <span className={`dot ${height ? "ok" : height === null ? "bad" : ""}`} aria-hidden="true" />
          <span className="net-name">{NETWORK}</span>
          <span className="sr-only" style={{ position: "absolute", left: -9999 }}>
            {height ? "connected" : "not connected"}
          </span>
        </span>
        {w.qor ? (
          <button className="btn btn-ghost btn-sm" onClick={w.disconnect} title={w.qor}>
            {short(w.qor, 5)}
          </button>
        ) : (
          <button className="btn btn-primary btn-sm" onClick={w.connect} disabled={w.connecting}>
            {w.connecting ? "Connecting…" : "Connect wallet"}
          </button>
        )}
        <button
          className="btn btn-ghost btn-sm menu-btn"
          aria-expanded={open}
          aria-controls="tabs"
          onClick={() => setOpen((o) => !o)}
        >
          Menu
        </button>
      </div>
    </header>
  );
}

export function App(): JSX.Element {
  const [route, query] = useRoute();
  const w = useWallet();
  let page: ReactNode;
  switch (route) {
    case "":
      page = <Home />;
      break;
    case "docs":
      page = <Docs />;
      break;
    case "recovery":
      page = <Recovery />;
      break;
    case "migrate":
      page = <Migrate />;
      break;
    case "inspector":
      page = <Inspector key={query} query={query} />;
      break;
    case "account":
      page = <Account />;
      break;
    case "scanner":
      page = <Scanner key={query} query={query} />;
      break;
    default:
      page = <Placeholder route={route} query={query} />;
  }
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header route={route} />
      {w.error && (
        <div className="wrap">
          <div className="note bad" role="alert">
            {w.error}
          </div>
        </div>
      )}
      <main id="main">
        <Suspense fallback={<div className="wrap page muted">Loading…</div>}>{page}</Suspense>
      </main>
      <Footer />
    </>
  );
}
