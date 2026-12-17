import type {
  CitationRef,
  DocumentChunk,
  DocumentRecord,
} from "@/types/domain";

const STOPWORDS = new Set([
  "the", "is", "in", "at", "of", "and", "or", "to", "a", "an", "for", "on",
  "with", "as", "by", "that", "this", "it", "from", "be", "are", "was", "were",
  "what", "which", "who", "how", "why", "when", "where", "can", "do", "does",
  "me", "my", "you", "your", "explain", "tell", "about", "please", "from",
]);

export function tokenizeForBm25(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function scoreChunksBm25(
  query: string,
  chunks: DocumentChunk[]
): Map<string, number> {
  const scores = new Map<string, number>();
  const queryTerms = tokenizeForBm25(query);
  if (queryTerms.length === 0 || chunks.length === 0) return scores;

  const docFreq = new Map<string, number>();
  const tokenizedDocs = chunks.map((ch) => {
    const tokens = tokenizeForBm25(ch.text);
    const unique = new Set(tokens);
    for (const term of unique) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
    return tokens;
  });

  const avgLen =
    tokenizedDocs.reduce((acc, t) => acc + t.length, 0) / Math.max(1, chunks.length);
  const k1 = 1.5;
  const b = 0.75;
  const N = chunks.length;

  chunks.forEach((ch, idx) => {
    const tokens = tokenizedDocs[idx];
    const tfMap = new Map<string, number>();
    for (const tok of tokens) {
      tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
    }

    let score = 0;
    for (const q of queryTerms) {
      const df = docFreq.get(q) ?? 0;
      if (df === 0) continue;
      const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
      const tf = tfMap.get(q) ?? 0;
      if (tf === 0) continue;
      const denom = tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, avgLen));
      score += idf * ((tf * (k1 + 1)) / denom);
    }
    scores.set(ch.id, score);
  });

  return scores;
}

export function isOverviewQuery(query: string): boolean {
  return /\b(topics?|syllabus|outline|overview|contents?|index|chapters?|summari[sz]e|summary|all slides|cover|kya kya)\b/i.test(
    query
  );
}

export function retrieveRelevantChunks(params: {
  query: string;
  chunks: DocumentChunk[];
  docsById: Map<string, DocumentRecord>;
  queryEmbedding?: number[] | null;
  topK?: number;
  maxTokens?: number;
  weights?: { cosine: number; bm25: number };
}): {
  selectedChunks: DocumentChunk[];
  citations: CitationRef[];
  contextBlock: string;
} {
  const topK = params.topK ?? 8;
  const maxTokens = params.maxTokens ?? 3_600;
  const cosineWeight = params.weights?.cosine ?? 0.65;
  const bm25Weight = params.weights?.bm25 ?? 0.35;
  if (params.chunks.length === 0) {
    return { selectedChunks: [], citations: [], contextBlock: "" };
  }

  let selectedChunks: DocumentChunk[] = [];
  const scoredById = new Map<string, number>();

  if (isOverviewQuery(params.query) && params.chunks.length > topK) {
    // Sample evenly across the entire deck so overview queries see beginning, middle, and end
    const step = params.chunks.length / topK;
    let usedTokens = 0;
    for (let i = 0; i < topK; i += 1) {
      const idx = Math.min(params.chunks.length - 1, Math.floor(i * step));
      const ch = params.chunks[idx];
      if (usedTokens + ch.tokenCount > maxTokens && selectedChunks.length > 0) {
        continue;
      }
      if (!selectedChunks.some((s) => s.id === ch.id)) {
        selectedChunks.push(ch);
        scoredById.set(ch.id, 1);
        usedTokens += ch.tokenCount;
      }
    }
  } else {
    const bm25Map = scoreChunksBm25(params.query, params.chunks);
    const maxBm25 = Math.max(0.0001, ...Array.from(bm25Map.values()));

    const scored = params.chunks.map((chunk) => {
      const bm25Norm = (bm25Map.get(chunk.id) ?? 0) / maxBm25;
      let combined = bm25Norm;

      if (params.queryEmbedding && chunk.embedding?.length) {
        const cos = Math.max(0, cosineSimilarity(params.queryEmbedding, chunk.embedding));
        combined = cosineWeight * cos + bm25Weight * bm25Norm;
      }

      scoredById.set(chunk.id, combined);
      return { chunk, score: combined };
    });

    scored.sort((a, b) => b.score - a.score);

    let usedTokens = 0;
    for (const item of scored) {
      if (selectedChunks.length >= topK) break;
      if (usedTokens + item.chunk.tokenCount > maxTokens && selectedChunks.length > 0) {
        continue;
      }
      selectedChunks.push(item.chunk);
      usedTokens += item.chunk.tokenCount;
    }
  }

  const citations: CitationRef[] = selectedChunks.map((ch) => {
    const doc = params.docsById.get(ch.documentId);
    const matchingScore = scoredById.get(ch.id) ?? 0;
    return {
      documentId: ch.documentId,
      fileName: doc?.name ?? "Document",
      unitType: ch.unitType,
      unitNumber: ch.unitNumber,
      unitTitle: ch.unitTitle,
      score: Number(matchingScore.toFixed(3)),
      snippet: ch.text.slice(0, 280),
    };
  });

  const contextBlock = selectedChunks
    .map((ch) => {
      const docName = params.docsById.get(ch.documentId)?.name ?? "Document";
      const label = `${ch.unitType === "slide" ? "Slide" : ch.unitType === "page" ? "Page" : "Section"} ${ch.unitNumber}`;
      return `--- Source: ${docName} [${label}] (${ch.unitTitle}) ---\n${ch.text}`;
    })
    .join("\n\n");

  return { selectedChunks, citations, contextBlock };
}

export function buildUnitRangeContext(params: {
  document: DocumentRecord;
  chunks: DocumentChunk[];
  unitNumbers: number[];
  maxTokens?: number;
}): {
  selectedChunks: DocumentChunk[];
  citations: CitationRef[];
  contextBlock: string;
} {
  const unitSet = new Set(params.unitNumbers);
  const maxTokens = params.maxTokens ?? 4_500;
  const matching = params.chunks
    .filter((ch) => ch.documentId === params.document.id && unitSet.has(ch.unitNumber))
    .sort((a, b) => a.unitNumber - b.unitNumber || a.chunkIndex - b.chunkIndex);

  const selectedChunks: DocumentChunk[] = [];
  let usedTokens = 0;

  for (const ch of matching) {
    if (usedTokens + ch.tokenCount > maxTokens && selectedChunks.length > 0) break;
    selectedChunks.push(ch);
    usedTokens += ch.tokenCount;
  }

  // Deduplicate citations by unitNumber
  const seenUnits = new Set<number>();
  const citations: CitationRef[] = [];
  for (const ch of selectedChunks) {
    if (seenUnits.has(ch.unitNumber)) continue;
    seenUnits.add(ch.unitNumber);
    citations.push({
      documentId: params.document.id,
      fileName: params.document.name,
      unitType: ch.unitType,
      unitNumber: ch.unitNumber,
      unitTitle: ch.unitTitle,
      score: 1,
      snippet: ch.text.slice(0, 280),
    });
  }

  const contextBlock = selectedChunks
    .map((ch) => {
      const label = `${ch.unitType === "slide" ? "Slide" : ch.unitType === "page" ? "Page" : "Section"} ${ch.unitNumber}`;
      return `--- Source: ${params.document.name} [${label}] (${ch.unitTitle}) ---\n${ch.text}`;
    })
    .join("\n\n");

  return { selectedChunks, citations, contextBlock };
}

function normalizeFuzzyText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fuzzySnippetMatchesChunk(snippet: string, chunkText: string): boolean {
  const normSnippet = normalizeFuzzyText(snippet);
  const normChunk = normalizeFuzzyText(chunkText);
  if (!normSnippet || !normChunk) return false;
  if (normChunk.includes(normSnippet)) return true;

  const snippetTokens = normSnippet.split(" ").filter((t) => t.length >= 3);
  if (snippetTokens.length === 0) return false;

  const chunkTokenSet = new Set(normChunk.split(" "));
  let hits = 0;
  for (const tok of snippetTokens) {
    if (chunkTokenSet.has(tok)) hits += 1;
  }
  return hits / snippetTokens.length >= 0.75;
}

export interface CitationVerificationResult {
  verifiedCitations: CitationRef[];
  unverifiedCount: number;
  hallucinatedRefs: number[];
}

/**
 * Post-generation verification:
 * 1) Verifies each CitationRef's snippet fuzzy-matches the retrieved chunk it claims to cite.
 * 2) Filters out citations that fail snippet verification or weren't referenced/supported.
 * 3) Flags inline [Slide N] / [Page N] numbers in the answer absent from retrieved chunks.
 */
export function verifyCitationsAgainstChunks(
  answerText: string,
  citations: CitationRef[],
  retrievedChunks: DocumentChunk[]
): CitationVerificationResult {
  const retrievedUnitNumbers = new Set(retrievedChunks.map((c) => c.unitNumber));
  const inlineMatches = Array.from(
    answerText.matchAll(/\[(?:slide|page|section|sec)\s+(\d+)\]/gi)
  );
  const citedInlineNums = new Set(inlineMatches.map((m) => Number(m[1])));

  const hallucinatedRefs = Array.from(citedInlineNums).filter(
    (num) => !retrievedUnitNumbers.has(num)
  );

  const answerTokens = new Set(
    tokenizeForBm25(answerText).filter((t) => t.length >= 3)
  );

  const verifiedCitations: CitationRef[] = [];
  let unverifiedCount = 0;

  for (const cit of citations) {
    const matchingChunks = retrievedChunks.filter(
      (ch) => ch.documentId === cit.documentId && ch.unitNumber === cit.unitNumber
    );
    if (matchingChunks.length === 0) {
      unverifiedCount += 1;
      continue;
    }

    const snippetVerified = matchingChunks.some((ch) =>
      fuzzySnippetMatchesChunk(cit.snippet, ch.text)
    );
    if (!snippetVerified) {
      unverifiedCount += 1;
      continue;
    }

    // Also confirm the answer either cited this unit explicitly or shares content overlap
    const explicitlyCited = citedInlineNums.has(cit.unitNumber);
    let supportedByAnswer = explicitlyCited;
    if (!supportedByAnswer && answerTokens.size > 0) {
      const chunkTokens = tokenizeForBm25(
        matchingChunks.map((c) => c.text).join(" ")
      );
      let overlap = 0;
      for (const t of new Set(chunkTokens)) {
        if (answerTokens.has(t)) overlap += 1;
      }
      supportedByAnswer = overlap >= 2;
    }

    if (supportedByAnswer) {
      verifiedCitations.push(cit);
    }
  }

  return {
    verifiedCitations,
    unverifiedCount,
    hallucinatedRefs,
  };
}
