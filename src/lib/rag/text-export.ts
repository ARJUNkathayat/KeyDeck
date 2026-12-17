import { estimateTokens } from "@/lib/memory/token-budgeter";
import type { DocumentChunk, DocumentUnitType } from "@/types/domain";

export interface ReconstructedUnit {
  unitNumber: number;
  unitType: DocumentUnitType;
  title: string;
  text: string;
  tokenCount: number;
}

export interface TextExportPart {
  partNumber: number;
  startUnit: number;
  endUnit: number;
  unitType: DocumentUnitType;
  text: string;
  tokenCount: number;
  charCount: number;
}

function stripChunkHeader(chunkText: string): string {
  const idx = chunkText.indexOf("]\n");
  if (chunkText.startsWith("[") && idx > 0 && idx < 180) {
    return chunkText.slice(idx + 2).trim();
  }
  return chunkText.trim();
}

function mergeOverlappingTexts(base: string, addition: string): string {
  if (!base) return addition;
  if (!addition) return base;
  const maxOverlap = Math.min(200, base.length, addition.length);
  for (let len = maxOverlap; len >= 24; len -= 1) {
    if (base.endsWith(addition.slice(0, len))) {
      return `${base}${addition.slice(len)}`.trim();
    }
  }
  return `${base}\n${addition}`.trim();
}

export function reconstructUnitsFromChunks(
  chunks: DocumentChunk[],
  fromUnit?: number,
  toUnit?: number
): ReconstructedUnit[] {
  const byUnit = new Map<number, DocumentChunk[]>();

  for (const ch of chunks) {
    if (typeof fromUnit === "number" && ch.unitNumber < fromUnit) continue;
    if (typeof toUnit === "number" && ch.unitNumber > toUnit) continue;
    const list = byUnit.get(ch.unitNumber) ?? [];
    list.push(ch);
    byUnit.set(ch.unitNumber, list);
  }

  const unitNumbers = Array.from(byUnit.keys()).sort((a, b) => a - b);
  const units: ReconstructedUnit[] = [];

  for (const num of unitNumbers) {
    const unitChunks = (byUnit.get(num) ?? []).sort(
      (a, b) => a.chunkIndex - b.chunkIndex
    );
    if (unitChunks.length === 0) continue;

    let merged = "";
    for (const ch of unitChunks) {
      merged = mergeOverlappingTexts(merged, stripChunkHeader(ch.text));
    }

    const first = unitChunks[0];
    const label =
      first.unitType === "slide"
        ? "Slide"
        : first.unitType === "page"
          ? "Page"
          : "Section";
    const formatted = `=== ${label} ${first.unitNumber}: ${first.unitTitle} ===\n${merged}`;

    units.push({
      unitNumber: first.unitNumber,
      unitType: first.unitType,
      title: first.unitTitle,
      text: formatted,
      tokenCount: estimateTokens(formatted),
    });
  }

  return units;
}

export function splitUnitsIntoPasteParts(
  units: ReconstructedUnit[],
  maxTokensPerPart: number
): TextExportPart[] {
  if (units.length === 0) return [];

  if (maxTokensPerPart <= 0) {
    const combined = units.map((u) => u.text).join("\n\n");
    return [
      {
        partNumber: 1,
        startUnit: units[0].unitNumber,
        endUnit: units[units.length - 1].unitNumber,
        unitType: units[0].unitType,
        text: combined,
        tokenCount: estimateTokens(combined),
        charCount: combined.length,
      },
    ];
  }

  const parts: TextExportPart[] = [];
  let bucket: ReconstructedUnit[] = [];
  let bucketTokens = 0;

  const flushBucket = () => {
    if (bucket.length === 0) return;
    const text = bucket.map((u) => u.text).join("\n\n");
    parts.push({
      partNumber: parts.length + 1,
      startUnit: bucket[0].unitNumber,
      endUnit: bucket[bucket.length - 1].unitNumber,
      unitType: bucket[0].unitType,
      text,
      tokenCount: estimateTokens(text),
      charCount: text.length,
    });
    bucket = [];
    bucketTokens = 0;
  };

  for (const unit of units) {
    if (bucket.length > 0 && bucketTokens + unit.tokenCount > maxTokensPerPart) {
      flushBucket();
    }
    bucket.push(unit);
    bucketTokens += unit.tokenCount;
  }
  flushBucket();

  return parts;
}
