import { readFileSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { env, pipeline } from "@huggingface/transformers";
import { buildDocumentAndChunks } from "../src/lib/rag/chunker.ts";
import { parsePptxBuffer } from "../src/lib/rag/parsers.ts";
import { retrieveRelevantChunks } from "../src/lib/rag/retriever.ts";

(globalThis).DOMParser = DOMParser;

const PPTX_PATH = "C:/Users/Pc/.gemini/antigravity/scratch/RecallIQ-Presentation.pptx";

// 18 manually authored Q&A evaluation pairs grounded in RecallIQ-Presentation.pptx
const EVAL_PAIRS = [
  { q: "What is the GitHub repository link for RecallIQ?", expectedSlide: 1 },
  { q: "Why do static quiz apps trap students with just a percentage score?", expectedSlide: 2 },
  { q: "What happens to Memory Strength S after every completed revision in the closed loop?", expectedSlide: 3 },
  { q: "What is the maximum character limit for pasted study notes in the Universal AI Quiz Generator?", expectedSlide: 4 },
  { q: "Which module visualizes 30-day Ebbinghaus decay curves with Recharts?", expectedSlide: 4 },
  { q: "What authentication and role-based access control secures protected endpoints?", expectedSlide: 5 },
  { q: "Which database and ORM back the Express TypeScript backend?", expectedSlide: 5 },
  { q: "How does overconfidence lower a learner's calibration and Mastery Score when accuracy is 75%?", expectedSlide: 6 },
  { q: "What weights combine accuracy, revision history, difficulty, and calibration in Mastery?", expectedSlide: 6 },
  { q: "In the worked Ebbinghaus example, what is Day 3 retention and next revision time?", expectedSlide: 7 },
  { q: "Under what retention and confidence gap rule is a topic flagged as HIGH risk?", expectedSlide: 7 },
  { q: "What temperature and fallback timeout does the Gemini multi-model pipeline use?", expectedSlide: 8 },
  { q: "What happens if all 4 cloud Gemini models fail or time out?", expectedSlide: 8 },
  { q: "Why does solving 200 LeetCode Array problems fail technical interviews without GitHub signals?", expectedSlide: 9 },
  { q: "Which frontend animation and charting libraries are used alongside Next.js 16?", expectedSlide: 10 },
  { q: "How many Prisma models are used in the RecallIQ PostgreSQL schema?", expectedSlide: 10 },
  { q: "What creates an illusion of competence when a student feels 90% confident?", expectedSlide: 2 },
  { q: "What are the three subtopic risk classifications produced by diagnostics?", expectedSlide: 8 },
];

const buf = readFileSync(PPTX_PATH);
const parsed = await parsePptxBuffer(
  buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  undefined,
  async () => ""
);

const { document, chunks } = buildDocumentAndChunks({
  fileName: "RecallIQ-Presentation.pptx",
  mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  sizeBytes: buf.byteLength,
  embeddingModel: "Xenova/all-MiniLM-L6-v2",
  parsed,
});

env.allowLocalModels = false;
const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
  dtype: "q8",
});

// Embed all document chunks
const chunkEmbeddings = await extractor(
  chunks.map((c) => c.text),
  { pooling: "mean", normalize: true }
);
const chunkVecs = chunkEmbeddings.tolist();
chunks.forEach((ch, idx) => {
  ch.embedding = chunkVecs[idx];
});

// Embed all evaluation queries
const queryEmbeddings = await extractor(
  EVAL_PAIRS.map((p) => p.q),
  { pooling: "mean", normalize: true }
);
const queryVecs = queryEmbeddings.tolist();

const docsById = new Map([[document.id, document]]);

const WEIGHT_SPLITS = [
  { label: "0.65 cosine / 0.35 BM25 (current)", cosine: 0.65, bm25: 0.35 },
  { label: "0.80 cosine / 0.20 BM25", cosine: 0.8, bm25: 0.2 },
  { label: "0.50 cosine / 0.50 BM25", cosine: 0.5, bm25: 0.5 },
  { label: "0.35 cosine / 0.65 BM25", cosine: 0.35, bm25: 0.65 },
];

console.log(
  `\nEvaluated ${EVAL_PAIRS.length} Q&A pairs across ${chunks.length} chunks (${document.unitCount} slides) of ${document.name}:\n`
);

for (const w of WEIGHT_SPLITS) {
  let hitsTop1 = 0;
  let hitsTop3 = 0;
  let hitsTop5 = 0;
  let mrrSum = 0;

  for (let i = 0; i < EVAL_PAIRS.length; i += 1) {
    const pair = EVAL_PAIRS[i];
    const res = retrieveRelevantChunks({
      query: pair.q,
      chunks,
      docsById,
      queryEmbedding: queryVecs[i],
      topK: 5,
      maxTokens: 12_000,
      weights: { cosine: w.cosine, bm25: w.bm25 },
    });

    const rankedUnits = [];
    for (const ch of res.selectedChunks) {
      if (!rankedUnits.includes(ch.unitNumber)) {
        rankedUnits.push(ch.unitNumber);
      }
    }

    const rankIdx = rankedUnits.indexOf(pair.expectedSlide);
    if (rankIdx === 0) hitsTop1 += 1;
    if (rankIdx >= 0 && rankIdx < 3) hitsTop3 += 1;
    if (rankIdx >= 0 && rankIdx < 5) hitsTop5 += 1;
    if (rankIdx >= 0) mrrSum += 1 / (rankIdx + 1);
  }

  const n = EVAL_PAIRS.length;
  console.log(
    `${w.label.padEnd(36)} | Top-1: ${hitsTop1}/${n} (${((hitsTop1 / n) * 100).toFixed(1)}%) | Top-3: ${hitsTop3}/${n} (${((hitsTop3 / n) * 100).toFixed(1)}%) | Top-5: ${hitsTop5}/${n} (${((hitsTop5 / n) * 100).toFixed(1)}%) | MRR: ${(mrrSum / n).toFixed(3)}`
  );
}
