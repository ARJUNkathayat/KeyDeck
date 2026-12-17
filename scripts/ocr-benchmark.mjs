import sharp from "sharp";
import { createWorker } from "tesseract.js";
import { preprocessImagePixels } from "../src/lib/rag/ocr.ts";

const CASES = [
  {
    name: "Low-contrast small slide (480x160)",
    width: 480,
    height: 160,
    bg: "#c8c8c8",
    fg: "#888888",
    fontSize: 18,
    blur: 0,
    lines: ["LSTM Forget Gate Equation", "ft = sigmoid(Wf * [ht-1, xt])"],
  },
  {
    name: "Tiny faint scan (420x120, 11px, ultra-low contrast)",
    width: 420,
    height: 120,
    bg: "#b8b8b8",
    fg: "#9c9c9c",
    fontSize: 11,
    blur: 0.6,
    lines: ["Minimum Cut and Clustering", "Spectral graph partitioning algorithm"],
  },
  {
    name: "Washed-out photo note (380x110, 11px, warm tint)",
    width: 380,
    height: 110,
    bg: "#ebe5d8",
    fg: "#c8bfa8",
    fontSize: 11,
    blur: 0.5,
    lines: ["Gradient Descent Momentum", "Convergence rate analysis"],
  },
  {
    name: "Small dark-gray text (520x160, 12px)",
    width: 520,
    height: 160,
    bg: "#888888",
    fg: "#6f6f6f",
    fontSize: 12,
    blur: 0.5,
    lines: ["Bayes Theorem Posterior", "Precision and Recall Metrics"],
  },
];

function buildSvgBuffer(c) {
  const tspans = c.lines
    .map(
      (line, i) =>
        `<text x="18" y="${38 + i * 32}" fill="${c.fg}" font-family="Arial, sans-serif" font-size="${c.fontSize}" font-weight="500">${line}</text>`
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${c.height}">
    <rect width="100%" height="100%" fill="${c.bg}"/>
    ${tspans}
  </svg>`;
  return Buffer.from(svg);
}

function charExactMatchRatio(expected, actual) {
  const normExp = expected.replace(/\s+/g, " ").trim();
  const normAct = actual.replace(/\s+/g, " ").trim();
  const expWords = normExp.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
  const actWords = new Set(normAct.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/));
  const hits = expWords.filter((w) => actWords.has(w)).length;
  return hits / Math.max(1, expWords.length);
}

const worker = await createWorker("eng");

let rawTotal = 0;
let prepTotal = 0;

for (const c of CASES) {
  let pipeline = sharp(buildSvgBuffer(c));
  if (c.blur > 0) pipeline = pipeline.blur(c.blur);
  const rawPng = await pipeline.png().toBuffer();

  const { data, info } = await sharp(rawPng)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pre = preprocessImagePixels(
    new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    info.width,
    info.height
  );
  const prePng = await sharp(Buffer.from(pre.data), {
    raw: { width: pre.width, height: pre.height, channels: 4 },
  })
    .png()
    .toBuffer();

  const rawRes = await worker.recognize(rawPng);
  const preRes = await worker.recognize(prePng);

  const expected = c.lines.join(" ");
  const rawAcc = charExactMatchRatio(expected, rawRes.data.text || "");
  const preAcc = charExactMatchRatio(expected, preRes.data.text || "");
  rawTotal += rawAcc;
  prepTotal += preAcc;

  console.log(`\n[${c.name}]`);
  console.log(`  Expected: ${expected}`);
  console.log(`  Raw OCR  (${(rawAcc * 100).toFixed(1)}%): ${(rawRes.data.text || "").replace(/\s+/g, " ").trim()}`);
  console.log(`  Prep OCR (${(preAcc * 100).toFixed(1)}%): ${(preRes.data.text || "").replace(/\s+/g, " ").trim()}`);
}

console.log(
  `\nAverage Word Recall across ${CASES.length} images: Raw = ${((rawTotal / CASES.length) * 100).toFixed(1)}% -> Preprocessed = ${((prepTotal / CASES.length) * 100).toFixed(1)}%`
);

await worker.terminate();
