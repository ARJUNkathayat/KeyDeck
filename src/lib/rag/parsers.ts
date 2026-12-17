import JSZip from "jszip";
import { ocrImageSource } from "@/lib/rag/ocr";
import {
  groupPdfTextItemsByColumns,
  type PdfPositionedItem,
} from "@/lib/rag/pdf-layout";
import type { DocumentUnitType } from "@/types/domain";

export interface ParsedUnit {
  unitNumber: number;
  unitType: DocumentUnitType;
  title: string;
  text: string;
}

export interface ParsedDocumentResult {
  unitType: DocumentUnitType;
  units: ParsedUnit[];
}

export type ParseProgressCallback = (stage: string, progressPct: number) => void;

export interface ExtractedPptxSlide {
  lines: string[];
  tableLines: string[];
  runCount: number;
  title: string;
}

function childElements(node: Element): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const child = node.childNodes[i];
    if (child.nodeType === 1) {
      out.push(child as Element);
    }
  }
  return out;
}

function extractParagraphsAndRuns(container: Element): {
  lines: string[];
  runCount: number;
} {
  const paragraphs = Array.from(container.getElementsByTagName("a:p"));
  const lines: string[] = [];
  let runCount = 0;

  for (const p of paragraphs) {
    const textNodes = Array.from(p.getElementsByTagName("a:t"));
    let joined = "";
    for (const t of textNodes) {
      const val = t.textContent ?? "";
      if (val.trim().length > 0) runCount += 1;
      joined += val;
    }
    const trimmed = joined.trim();
    if (trimmed) {
      lines.push(trimmed);
    }
  }
  return { lines, runCount };
}

function extractTablesFromElement(container: Element): {
  tableLines: string[];
  runCount: number;
} {
  const tables = Array.from(container.getElementsByTagName("a:tbl"));
  const tableLines: string[] = [];
  let runCount = 0;

  for (const tbl of tables) {
    const rows = Array.from(tbl.getElementsByTagName("a:tr"));
    for (const tr of rows) {
      const cells = Array.from(tr.getElementsByTagName("a:tc"));
      const rowValues: string[] = [];
      for (const tc of cells) {
        const res = extractParagraphsAndRuns(tc);
        runCount += res.runCount;
        rowValues.push(res.lines.join(" ").replace(/\s+/g, " ").trim());
      }
      if (rowValues.some((v) => v.length > 0)) {
        tableLines.push(rowValues.join(" | "));
      }
    }
  }

  return { tableLines, runCount };
}

function walkShapeTree(
  node: Element,
  lines: string[],
  tableLines: string[],
  state: { runCount: number; explicitTitle: string | null }
): void {
  const children = childElements(node);
  for (const child of children) {
    const name = child.nodeName;
    if (name === "p:sp") {
      const res = extractParagraphsAndRuns(child);
      state.runCount += res.runCount;
      lines.push(...res.lines);

      if (!state.explicitTitle) {
        const ph = child.getElementsByTagName("p:ph")[0];
        const phType = ph?.getAttribute("type") ?? "";
        if (phType === "title" || phType === "ctrTitle") {
          const titleCandidate = res.lines.join(" ").replace(/\s+/g, " ").trim();
          if (titleCandidate && !/^\d+$/.test(titleCandidate)) {
            state.explicitTitle = titleCandidate.slice(0, 100);
          }
        }
      }
    } else if (name === "p:grpSp") {
      // Recurse into grouped shapes (nested <p:sp>, nested <p:grpSp>, <p:graphicFrame>)
      walkShapeTree(child, lines, tableLines, state);
    } else if (name === "p:graphicFrame") {
      const tblRes = extractTablesFromElement(child);
      state.runCount += tblRes.runCount;
      tableLines.push(...tblRes.tableLines);
    }
  }
}

export function extractPptxSlideData(
  xmlString: string,
  slideNum: number
): ExtractedPptxSlide {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, "application/xml");

  const lines: string[] = [];
  const tableLines: string[] = [];
  const state = { runCount: 0, explicitTitle: null as string | null };

  const spTree = doc.getElementsByTagName("p:spTree")[0];
  if (spTree) {
    walkShapeTree(spTree, lines, tableLines, state);
  } else {
    const res = extractParagraphsAndRuns(doc.documentElement);
    lines.push(...res.lines);
    state.runCount = res.runCount;
  }

  const meaningful = [...lines, ...tableLines]
    .map((l) => l.replace(/\s+/g, " ").trim())
    .find(
      (l) =>
        l.length >= 4 &&
        !/^\d+$/.test(l) &&
        !/^\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}$/.test(l)
    );

  const title =
    state.explicitTitle ??
    (meaningful && meaningful.length <= 90
      ? meaningful
      : meaningful
        ? `${meaningful.slice(0, 72)}...`
        : `Slide ${slideNum}`);

  return {
    lines,
    tableLines,
    runCount: state.runCount,
    title,
  };
}

function extractXmlParagraphs(
  xmlString: string,
  paragraphTag: string,
  textTag: string
): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, "application/xml");
  const paragraphs = Array.from(doc.getElementsByTagName(paragraphTag));
  const lines: string[] = [];

  for (const p of paragraphs) {
    const textNodes = Array.from(p.getElementsByTagName(textTag));
    const joined = textNodes.map((n) => n.textContent ?? "").join("").trim();
    if (joined) {
      lines.push(joined);
    }
  }
  return lines;
}

export async function parsePptxBuffer(
  buffer: ArrayBuffer,
  onProgress?: ParseProgressCallback,
  ocrFn: (source: Blob | HTMLCanvasElement | string) => Promise<string> = ocrImageSource
): Promise<ParsedDocumentResult> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .map((name) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name);
      return match ? { name, num: Number(match[1]) } : null;
    })
    .filter((x): x is { name: string; num: number } => x !== null)
    .sort((a, b) => a.num - b.num);

  if (slideEntries.length === 0) {
    throw new Error("Could not find any slides inside this PPTX file.");
  }

  const units: ParsedUnit[] = [];
  for (let idx = 0; idx < slideEntries.length; idx += 1) {
    const entry = slideEntries[idx];
    const xml = await zip.files[entry.name].async("string");
    const slideData = extractPptxSlideData(xml, entry.num);

    let notesLines: string[] = [];
    let relXml = "";
    const relPath = `ppt/slides/_rels/slide${entry.num}.xml.rels`;
    if (zip.files[relPath]) {
      relXml = await zip.files[relPath].async("string");
      const notesMatch = /Target="[^"]*?(notesSlide\d+\.xml)"/i.exec(relXml);
      if (notesMatch) {
        const notesFile = `ppt/notesSlides/${notesMatch[1]}`;
        if (zip.files[notesFile]) {
          const notesXml = await zip.files[notesFile].async("string");
          notesLines = extractXmlParagraphs(notesXml, "a:p", "a:t").filter(
            (l) => !/^\d+$/.test(l)
          );
        }
      }
    }

    let combined = [
      ...slideData.lines,
      ...(slideData.tableLines.length > 0
        ? ["Table:", ...slideData.tableLines]
        : []),
      ...(notesLines.length > 0 ? ["Speaker Notes:", ...notesLines] : []),
    ]
      .join("\n")
      .trim();

    // Smart OCR trigger: only OCR linked slide media when <a:t> run count < 3
    if (slideData.runCount < 3 && relXml) {
      const imgMatches = Array.from(
        relXml.matchAll(/Target="[^"]*?(media\/[^"]+\.(?:png|jpe?g|webp))"/gi)
      );
      if (imgMatches.length > 0) {
        onProgress?.(
          `OCR scanning image on Slide ${entry.num}...`,
          Math.round(((idx + 1) / slideEntries.length) * 30)
        );
        const ocrTexts: string[] = [];
        for (const m of imgMatches.slice(0, 2)) {
          const mediaPath = `ppt/${m[1]}`;
          if (zip.files[mediaPath]) {
            try {
              const blob = await zip.files[mediaPath].async("blob");
              const extracted = await ocrFn(blob);
              if (extracted) ocrTexts.push(extracted);
            } catch {
              // Skip unreadable media asset
            }
          }
        }
        if (ocrTexts.length > 0) {
          combined = `${combined ? `${combined}\n` : ""}[OCR from Slide Image]\n${ocrTexts.join("\n")}`.trim();
        }
      }
    }

    const ocrFirstLine = combined
      .split("\n")
      .find((l) => l.trim().length >= 4 && !l.startsWith("[OCR"));
    const title =
      slideData.title !== `Slide ${entry.num}`
        ? slideData.title
        : ocrFirstLine
          ? ocrFirstLine.slice(0, 90)
          : `Slide ${entry.num}`;

    units.push({
      unitNumber: entry.num,
      unitType: "slide",
      title,
      text: combined || `(Slide ${entry.num} has no extractable text)`,
    });
  }

  return { unitType: "slide", units };
}

export interface ExtractedSlideMedia {
  slideNumber: number;
  title: string;
  images: string[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Extracts embedded slide images (PNG/JPG/WEBP) from a PPTX buffer for AI Vision enrichment.
 * Skips tiny (< 2.5 KB) decorative icons/bullets and caps at 3 images per slide.
 */
export async function extractPptxSlideImages(
  buffer: ArrayBuffer,
  fromSlide?: number,
  toSlide?: number
): Promise<ExtractedSlideMedia[]> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .map((name) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name);
      return match ? { name, num: Number(match[1]) } : null;
    })
    .filter((x): x is { name: string; num: number } => x !== null)
    .filter(
      (x) =>
        (typeof fromSlide !== "number" || x.num >= fromSlide) &&
        (typeof toSlide !== "number" || x.num <= toSlide)
    )
    .sort((a, b) => a.num - b.num);

  const results: ExtractedSlideMedia[] = [];

  for (const entry of slideEntries) {
    const relPath = `ppt/slides/_rels/slide${entry.num}.xml.rels`;
    if (!zip.files[relPath]) continue;
    const relXml = await zip.files[relPath].async("string");
    const imgMatches = Array.from(
      relXml.matchAll(/Target="[^"]*?(media\/[^"]+\.(?:png|jpe?g|webp))"/gi)
    );
    if (imgMatches.length === 0) continue;

    const images: string[] = [];
    const seenPaths = new Set<string>();

    for (const m of imgMatches) {
      const mediaPath = `ppt/${m[1]}`;
      if (seenPaths.has(mediaPath) || !zip.files[mediaPath]) continue;
      seenPaths.add(mediaPath);

      const bytes = await zip.files[mediaPath].async("uint8array");
      // Skip tiny logos / bullet icons (< 2.5 KB)
      if (bytes.byteLength < 2_500) continue;

      const ext = mediaPath.split(".").pop()?.toLowerCase() ?? "png";
      const mime =
        ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : ext === "webp"
            ? "image/webp"
            : "image/png";
      images.push(`data:${mime};base64,${uint8ToBase64(bytes)}`);
      if (images.length >= 3) break;
    }

    if (images.length > 0) {
      const xml = await zip.files[entry.name].async("string");
      const slideData = extractPptxSlideData(xml, entry.num);
      results.push({
        slideNumber: entry.num,
        title: slideData.title,
        images,
      });
    }
  }

  return results;
}

async function parseDocx(buffer: ArrayBuffer): Promise<ParsedDocumentResult> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.files["word/document.xml"];
  if (!docFile) {
    throw new Error("Invalid DOCX: missing word/document.xml.");
  }

  const xml = await docFile.async("string");
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, "application/xml");
  const paragraphs = Array.from(doc.getElementsByTagName("w:p"));

  const units: ParsedUnit[] = [];
  let currentTitle = "Document Start";
  let currentLines: string[] = [];
  let sectionNum = 1;

  const flushSection = () => {
    const body = currentLines.join("\n").trim();
    if (!body) return;
    units.push({
      unitNumber: sectionNum,
      unitType: "section",
      title: currentTitle,
      text: body,
    });
    sectionNum += 1;
    currentLines = [];
  };

  for (const p of paragraphs) {
    const pStyle = p.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") ?? "";
    const text = Array.from(p.getElementsByTagName("w:t"))
      .map((n) => n.textContent ?? "")
      .join("")
      .trim();
    if (!text) continue;

    const isHeading = /^(Heading|Title|Subtitle)/i.test(pStyle);
    if (isHeading && currentLines.length > 0) {
      flushSection();
      currentTitle = text.slice(0, 90);
    } else if (isHeading && currentLines.length === 0) {
      currentTitle = text.slice(0, 90);
    }
    currentLines.push(text);

    if (currentLines.join("\n").length > 2400) {
      flushSection();
      currentTitle = `Section ${sectionNum}`;
    }
  }
  flushSection();

  if (units.length === 0) {
    throw new Error("No extractable text found in this DOCX file.");
  }

  return { unitType: "section", units };
}

async function parsePdf(
  buffer: ArrayBuffer,
  onProgress?: ParseProgressCallback
): Promise<ParsedDocumentResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const units: ParsedUnit[] = [];
  let totalChars = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const viewportBase = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();

    const positionedItems: PdfPositionedItem[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      if (!item.str) continue;
      const tx = Array.isArray(item.transform) ? item.transform : [];
      const x = Number(tx[4] ?? 0);
      const y = Number(tx[5] ?? 0);
      const width = typeof item.width === "number" ? item.width : item.str.length * 4;
      positionedItems.push({ str: item.str, x, y, width });
    }

    const lines = groupPdfTextItemsByColumns(positionedItems, viewportBase.width);
    let text = lines.join("\n").trim();

    // Scanned page fallback: render page to canvas and OCR in-browser via Tesseract.js
    if (text.length < 25) {
      try {
        onProgress?.(
          `OCR scanning PDF Page ${pageNum}/${pdf.numPages}...`,
          Math.round((pageNum / pdf.numPages) * 32)
        );
        const viewport = page.getViewport({ scale: 1.65 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          const ocrText = await ocrImageSource(canvas);
          if (ocrText.length > text.length) {
            text = `[OCR Scanned Page]\n${ocrText}`;
          }
        }
      } catch {
        // Keep whatever text existed
      }
    }

    totalChars += text.length;

    const firstLine =
      text
        .split("\n")
        .find((l) => l.trim().length >= 3 && !l.startsWith("[OCR")) ?? "";
    const title =
      firstLine.length > 0 && firstLine.length <= 85
        ? firstLine
        : firstLine
          ? `${firstLine.slice(0, 70)}...`
          : `Page ${pageNum}`;

    units.push({
      unitNumber: pageNum,
      unitType: "page",
      title,
      text: text || `(Page ${pageNum} has no extractable text)`,
    });
  }

  if (totalChars < 10) {
    throw new Error(
      "Could not extract text or OCR content from this PDF."
    );
  }

  return { unitType: "page", units };
}

async function parseImageFile(
  file: File,
  onProgress?: ParseProgressCallback
): Promise<ParsedDocumentResult> {
  onProgress?.(`Running local OCR on ${file.name}...`, 20);
  const extracted = await ocrImageSource(file);
  if (!extracted || extracted.length < 3) {
    throw new Error(
      `No readable text detected in ${file.name}. For complex diagrams or handwriting, paste the image directly into chat for Vision AI.`
    );
  }

  const firstLine =
    extracted
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length >= 3) ?? file.name;

  return {
    unitType: "page",
    units: [
      {
        unitNumber: 1,
        unitType: "page",
        title: firstLine.slice(0, 85),
        text: `[OCR Extracted from ${file.name}]\n${extracted}`,
      },
    ],
  };
}

async function parsePlainText(file: File): Promise<ParsedDocumentResult> {
  const raw = await file.text();
  const lines = raw.split(/\r?\n/);
  const units: ParsedUnit[] = [];

  let currentTitle = "Part 1";
  let buf: string[] = [];
  let unitNumber = 1;

  const flush = () => {
    const text = buf.join("\n").trim();
    if (!text) return;
    units.push({
      unitNumber,
      unitType: "section",
      title: currentTitle,
      text,
    });
    unitNumber += 1;
    buf = [];
  };

  for (const line of lines) {
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (headingMatch && buf.length > 0) {
      flush();
      currentTitle = headingMatch[1].trim().slice(0, 90);
    } else if (headingMatch && buf.length === 0) {
      currentTitle = headingMatch[1].trim().slice(0, 90);
    }
    buf.push(line);

    if (buf.join("\n").length > 2000) {
      flush();
      currentTitle = `Part ${unitNumber}`;
    }
  }
  flush();

  if (units.length === 0) {
    throw new Error("The text file is empty.");
  }

  return { unitType: "section", units };
}

export async function parseDocumentFile(
  file: File,
  onProgress?: ParseProgressCallback
): Promise<ParsedDocumentResult> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith(".pptx")) {
    return parsePptxBuffer(await file.arrayBuffer(), onProgress);
  }
  if (lowerName.endsWith(".pdf")) {
    return parsePdf(await file.arrayBuffer(), onProgress);
  }
  if (lowerName.endsWith(".docx")) {
    return parseDocx(await file.arrayBuffer());
  }
  if (
    lowerName.endsWith(".png") ||
    lowerName.endsWith(".jpg") ||
    lowerName.endsWith(".jpeg") ||
    lowerName.endsWith(".webp") ||
    file.type.startsWith("image/")
  ) {
    return parseImageFile(file, onProgress);
  }
  if (
    lowerName.endsWith(".txt") ||
    lowerName.endsWith(".md") ||
    lowerName.endsWith(".markdown") ||
    file.type.startsWith("text/")
  ) {
    return parsePlainText(file);
  }

  throw new Error(
    "Unsupported file type. Upload PPTX, PDF, DOCX, TXT, Markdown, or PNG/JPG images."
  );
}
