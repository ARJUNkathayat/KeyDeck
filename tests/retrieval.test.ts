import assert from "node:assert/strict";
import test from "node:test";
import { buildDocumentAndChunks } from "../src/lib/rag/chunker";
import {
  retrieveRelevantChunks,
  verifyCitationsAgainstChunks,
} from "../src/lib/rag/retriever";

test("Priority 5 (Item 13): post-generation citation verification strips tampered/unretrieved citations and flags hallucinated refs", () => {
  const { document, chunks } = buildDocumentAndChunks({
    fileName: "study.pptx",
    mimeType: "application/octet-stream",
    sizeBytes: 1000,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    parsed: {
      unitType: "slide",
      units: [
        {
          unitNumber: 4,
          unitType: "slide",
          title: "Attention Mechanism",
          text: "Scaled dot-product attention divides query-key dot products by square root of dk before applying softmax.",
        },
        {
          unitNumber: 9,
          unitType: "slide",
          title: "Transformer Decoder",
          text: "Masked self-attention prevents attending to subsequent future tokens during autoregressive training.",
        },
      ],
    },
  });

  const retrievedChunks = chunks;
  const candidateCitations = [
    {
      documentId: document.id,
      fileName: document.name,
      unitType: "slide" as const,
      unitNumber: 4,
      unitTitle: "Attention Mechanism",
      score: 0.9,
      snippet: "Scaled dot-product attention divides query key dot products by square root of dk",
    },
    {
      documentId: document.id,
      fileName: document.name,
      unitType: "slide" as const,
      unitNumber: 9,
      unitTitle: "Transformer Decoder",
      score: 0.4,
      // Fabricated snippet that does NOT appear in chunk 9
      snippet: "Completely fabricated claim about convolutional strides and pooling layers",
    },
    {
      documentId: document.id,
      fileName: document.name,
      unitType: "slide" as const,
      unitNumber: 22,
      unitTitle: "Missing Slide",
      score: 0.3,
      snippet: "Some text from slide 22",
    },
  ];

  const answerText =
    "Attention scales dot products by sqrt(dk) before softmax [Slide 4], and reinforcement learning appears in [Slide 99].";

  const verified = verifyCitationsAgainstChunks(
    answerText,
    candidateCitations,
    retrievedChunks
  );

  // Slide 4 passes fuzzy snippet check + inline/content support
  assert.equal(verified.verifiedCitations.length, 1);
  assert.equal(verified.verifiedCitations[0].unitNumber, 4);
  // Slide 9 (tampered snippet) and Slide 22 (not in retrievedChunks) are stripped
  assert.equal(verified.unverifiedCount, 2);
  // [Slide 99] in answer text is flagged as not present in retrieved chunks
  assert.deepEqual(verified.hallucinatedRefs, [99]);
});

test("Priority 5 (Item 12): retrieveRelevantChunks supports configurable cosine/BM25 weights", () => {
  const { document, chunks } = buildDocumentAndChunks({
    fileName: "weights.pptx",
    mimeType: "application/octet-stream",
    sizeBytes: 1000,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    parsed: {
      unitType: "slide",
      units: [
        {
          unitNumber: 1,
          unitType: "slide",
          title: "Exact Keyword Slide",
          text: "Specific unique token xylophone matrix factorization.",
        },
        {
          unitNumber: 2,
          unitType: "slide",
          title: "Semantic Match Slide",
          text: "Dimensionality reduction decomposes data tables.",
        },
      ],
    },
  });

  // Give chunk 2 a perfect cosine match [1, 0] and chunk 1 an orthogonal vector [0, 1]
  chunks[0].embedding = [0, 1];
  chunks[1].embedding = [1, 0];

  const docsById = new Map([[document.id, document]]);

  const semanticHeavy = retrieveRelevantChunks({
    query: "xylophone matrix",
    chunks,
    docsById,
    queryEmbedding: [1, 0],
    topK: 2,
    weights: { cosine: 0.85, bm25: 0.15 },
  });
  assert.equal(semanticHeavy.citations[0].unitNumber, 2);

  const bm25Heavy = retrieveRelevantChunks({
    query: "xylophone matrix",
    chunks,
    docsById,
    queryEmbedding: [1, 0],
    topK: 2,
    weights: { cosine: 0.15, bm25: 0.85 },
  });
  assert.equal(bm25Heavy.citations[0].unitNumber, 1);
});
