const TITLES: Record<string, [string, string]> = {
  scanner: ["Q-Day", "readiness"],
  account: ["Your", "Lifeboat"],
  migrate: ["Migrate", "now"],
  inspector: ["Inspect a", "transaction"],
  recovery: ["Recovery", "and keys"],
  docs: ["How it", "works"],
};

/** Shown for screens whose feature has not landed yet. States that plainly instead of faking content. */
export function Placeholder({ route }: { route: string; query: string }) {
  const [a, b] = TITLES[route] ?? ["Not", "found"];
  return (
    <div className="wrap page">
      <h1 className="title">
        {a} <em>{b}</em>
      </h1>
      <p className="lede">This screen is being built. It will read and write qorechain-diana directly from your browser.</p>
    </div>
  );
}
