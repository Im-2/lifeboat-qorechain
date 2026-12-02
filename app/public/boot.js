// Hides the static hero in index.html on every page except the home page, before first paint.
if (location.pathname !== "/" || location.hash.indexOf("#/") === 0) document.documentElement.classList.add("not-home");
