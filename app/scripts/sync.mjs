// Copies the repo's public sources of truth into the app so it builds on its own
// (Vercel builds only the app/ folder). Runs before dev and build; a missing source
// (e.g. on Vercel) keeps the committed copy.
import { copyFileSync, existsSync } from "node:fs";
const pairs = [
  ["../deployments/diana.json", "src/generated/diana.json"],
  ["../docs/DOCUMENTATION.md", "src/generated/DOCUMENTATION.md"],
];
for (const [from, to] of pairs) {
  if (existsSync(from)) {
    copyFileSync(from, to);
    console.log(`synced ${from} -> ${to}`);
  } else if (!existsSync(to)) {
    throw new Error(`${to} missing and ${from} not available`);
  }
}
