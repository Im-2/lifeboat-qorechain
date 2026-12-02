// Generates the optimised hero images in public/img from the source artwork (../ui/lifeboat-herobg.png).
// Run: npm run images   (outputs are committed, so builds do not need the source file or sharp).
import sharp from "sharp";
import { mkdirSync } from "node:fs";

const SRC = "../ui/lifeboat-herobg.png";
const OUT = "public/img";
mkdirSync(OUT, { recursive: true });
const meta = await sharp(SRC).metadata();
const W = meta.width;
const H = meta.height;

// wide: the whole picture at several widths
for (const w of [800, 1280, 1897]) {
  const base = sharp(SRC).resize({ width: w, withoutEnlargement: true });
  await base.clone().webp({ quality: 74, effort: 6 }).toFile(`${OUT}/hero-${w}.webp`);
  await base.clone().avif({ quality: 48, effort: 6 }).toFile(`${OUT}/hero-${w}.avif`);
}

// portrait crop around the bright focal sphere (about 68% across, 42% down) for phones
const cropW = Math.round(H * 0.78);
const left = Math.max(0, Math.min(W - cropW, Math.round(W * 0.68 - cropW / 2)));
for (const w of [480, 720]) {
  const base = sharp(SRC).extract({ left, top: 0, width: cropW, height: H }).resize({ width: w });
  await base.clone().webp({ quality: 74, effort: 6 }).toFile(`${OUT}/hero-m-${w}.webp`);
  await base.clone().avif({ quality: 48, effort: 6 }).toFile(`${OUT}/hero-m-${w}.avif`);
}
console.log("done", { W, H, cropW, left });
