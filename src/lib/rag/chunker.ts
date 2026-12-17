import { estimateTokens } from "@/lib/memory/token-budgeter";
import type { ParsedDocumentResult, ParsedUnit } from "@/lib/rag/parsers";
import type { DocumentChunk, DocumentRecord, SyllabusUnit } from "@/types/domain";

const MAX_CHUNK_CHARS = 950;
const CHUNK_OVERLAP_CHARS = 140;

function splitOversizedSegment(segment: string, maxLen: number): string[] {
  if (segment.length <= maxLen) return [segment];
  const parts: string[] = [];
  let start = 0;

  while (start < segment.length) {
    let end = Math.min(segment.length, start + maxLen);
    if (end < segment.length) {
      const nl = segment.lastIndexOf("\n", end);
      const sp = segment.lastIndexOf(" ", end);
      if (nl > start + maxLen * 0.5) {
        end = nl;
      } else if (sp > start + maxLen * 0.5) {
        end = sp;
      }
    }
    const piece = segment.slice(start, end).trim();
    if (piece) parts.push(piece);
    if (end >= segment.length) break;
    start = end;
  }
  return parts;
}

function splitIntoSentences(text: string): string[] {
  const paragraphs = text
    .replace(/\n{3,}/g, "\n\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const sentences: string[] = [];

  for (const para of paragraphs) {
    // Split on bullet/newline boundaries first, then sentence terminators
    const lines = para.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      const rawSentences = line
        .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)
        .map((s) => s.trim())
        .filter(Boolean);

      for (const s of rawSentences) {
        if (s.length > MAX_CHUNK_CHARS) {
          sentences.push(...splitOversizedSegment(s, MAX_CHUNK_CHARS));
        } else {
          sentences.push(s);
        }
      }
    }
  }

  return sentences;
}

export function splitTextWithOverlap(text: string): string[] {
  const cleaned = text.replace(/\n{3,}/g, "\n\n").trim();
  if (!cleaned) return [];
  if (cleaned.length <= MAX_CHUNK_CHARS) {
    return [cleaned];
  }

  const sentences = splitIntoSentences(cleaned);
  if (sentences.length === 0) return [cleaned];

  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const sentence of sentences) {
    const addedLen = (current.length > 0 ? 1 : 0) + sentence.length;
    if (current.length > 0 && currentLen + addedLen > MAX_CHUNK_CHARS) {
      const chunkStr = current.join(" ").trim();
      chunks.push(chunkStr);

      // Carry over trailing complete sentences up to ~CHUNK_OVERLAP_CHARS
      const overlapSentences: string[] = [];
      let overlapLen = 0;
      for (let i = current.length - 1; i >= 0; i -= 1) {
        const candidate = current[i];
        const nextLen =
          overlapLen + (overlapSentences.length > 0 ? 1 : 0) + candidate.length;
        if (nextLen > CHUNK_OVERLAP_CHARS && overlapSentences.length > 0) {
          break;
        }
        if (candidate.length > CHUNK_OVERLAP_CHARS * 1.5 && overlapSentences.length === 0) {
          // Single long segment: carry word-safe tail slice
          const tail = candidate.slice(-CHUNK_OVERLAP_CHARS);
          const firstSpace = tail.indexOf(" ");
          overlapSentences.unshift(
            firstSpace > 0 ? tail.slice(firstSpace + 1).trim() : tail.trim()
          );
          break;
        }
        overlapSentences.unshift(candidate);
        overlapLen = nextLen;
        if (overlapLen >= CHUNK_OVERLAP_CHARS) break;
      }

      current = overlapSentences.filter(Boolean);
      currentLen = current.join(" ").length;
    }

    current.push(sentence);
    currentLen += (current.length > 1 ? 1 : 0) + sentence.length;
  }

  if (current.length > 0) {
    const lastStr = current.join(" ").trim();
    if (lastStr) chunks.push(lastStr);
  }

  return chunks;
}

/**
 * Detects lines repeated across >50% of units (e.g. running headers/footers)
 * so boilerplate noise can be excluded before chunking and embedding.
 */
export function detectBoilerplateLines(units: ParsedUnit[]): Set<string> {
  const boilerplate = new Set<string>();
  if (units.length < 4) return boilerplate;

  const lineUnitCounts = new Map<string, number>();

  for (const unit of units) {
    const seenInUnit = new Set<string>();
    const lines = unit.text.split(/\r?\n/);
    for (const raw of lines) {
      const norm = raw.replace(/\s+/g, " ").trim().toLowerCase();
      if (norm.length < 4) continue;
      if (seenInUnit.has(norm)) continue;
      seenInUnit.add(norm);
      lineUnitCounts.set(norm, (lineUnitCounts.get(norm) ?? 0) + 1);
    }
  }

  const threshold = units.length * 0.5;
  for (const [norm, count] of lineUnitCounts.entries()) {
    if (count > threshold) {
      boilerplate.add(norm);
    }
  }

  return boilerplate;
}

export function stripBoilerplateFromText(
  text: string,
  boilerplateLines: Set<string>
): string {
  if (boilerplateLines.size === 0) return text;
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const norm = line.replace(/\s+/g, " ").trim().toLowerCase();
      return !norm || !boilerplateLines.has(norm);
    })
    .join("\n")
    .trim();
}

export function buildDocumentAndChunks(params: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  parsed: ParsedDocumentResult;
  embeddingModel: string;
}): {
  document: DocumentRecord;
  chunks: DocumentChunk[];
} {
  const documentId = crypto.randomUUID();
  const syllabus: SyllabusUnit[] = [];
  const chunks: DocumentChunk[] = [];
  let chunkIndex = 0;

  const boilerplate = detectBoilerplateLines(params.parsed.units);

  for (const unit of params.parsed.units) {
    const cleanedUnitText =
      stripBoilerplateFromText(unit.text, boilerplate) || unit.text;

    syllabus.push({
      unitNumber: unit.unitNumber,
      unitType: unit.unitType,
      title: unit.title,
      charCount: cleanedUnitText.length,
    });

    const slices = splitTextWithOverlap(cleanedUnitText);
    for (const slice of slices) {
      const prefix = `[${unit.unitType.toUpperCase()} ${unit.unitNumber}: ${unit.title}]\n`;
      const fullText = `${prefix}${slice}`;
      chunks.push({
        id: crypto.randomUUID(),
        documentId,
        chunkIndex,
        unitType: unit.unitType,
        unitNumber: unit.unitNumber,
        unitTitle: unit.title,
        text: fullText,
        tokenCount: estimateTokens(fullText),
      });
      chunkIndex += 1;
    }
  }

  const document: DocumentRecord = {
    id: documentId,
    name: params.fileName,
    mimeType: params.mimeType || "application/octet-stream",
    sizeBytes: params.sizeBytes,
    unitType: params.parsed.unitType,
    unitCount: params.parsed.units.length,
    chunkCount: chunks.length,
    embeddingModel: params.embeddingModel,
    embeddingStatus: "pending",
    syllabus,
    createdAt: Date.now(),
  };

  return { document, chunks };
}
