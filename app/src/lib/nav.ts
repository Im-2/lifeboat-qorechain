/**
 * Path routing for a static site. Every route is a real path under the app's base
 * (e.g. /lifeboat-qorechain/docs); the build writes an index.html into each route
 * folder, so GitHub Pages serves them with status 200. Old "#/route" links still work.
 */
export const BASE = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;

/** Absolute href for an in-app route ("" = home, "docs", "inspector?tx=0x…"). */
export const to = (route: string) => `${BASE}${route.replace(/^\/+/, "")}`;

export function navigate(route: string, replace = false) {
  const url = to(route);
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/** Current route and query, from the path (or a legacy "#/route?query" hash, which is rewritten). */
export function current(): [string, string] {
  if (location.hash.startsWith("#/")) {
    const legacy = location.hash.slice(2);
    history.replaceState(null, "", to(legacy));
  }
  const rel = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : location.pathname.replace(/^\//, "");
  return [rel.replace(/\/+$/, ""), location.search.replace(/^\?/, "")];
}

/** Intercepts clicks on same-origin links under BASE so navigation stays client-side. */
export function installLinkInterceptor() {
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as HTMLElement).closest("a");
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    const href = a.getAttribute("href");
    if (!href || !href.startsWith(BASE)) return;
    const url = new URL(a.href);
    if (url.origin !== location.origin) return;
    e.preventDefault();
    if (url.pathname === location.pathname && url.search === location.search && url.hash) {
      document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView({ behavior: "smooth", block: "start" });
      history.replaceState(null, "", url.pathname + url.search + url.hash);
      return;
    }
    history.pushState(null, "", url.pathname + url.search + url.hash);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}
