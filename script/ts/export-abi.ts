/** Copies the compiled ABIs the frontend needs from out/ into app/src/abi (run after forge build). */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const dir = new URL("../../app/src/abi/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const name of ["LifeboatAccount", "LifeboatFactory"]) {
  const { abi } = JSON.parse(readFileSync(new URL(`../../out/${name}.sol/${name}.json`, import.meta.url), "utf8"));
  writeFileSync(new URL(`${name}.json`, dir), JSON.stringify(abi, null, 2) + "\n");
  console.log(`app/src/abi/${name}.json (${abi.length} entries)`);
}
