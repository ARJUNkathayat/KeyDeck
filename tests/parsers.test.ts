import assert from "node:assert/strict";
import test from "node:test";
import { DOMParser as XmlDomParser } from "@xmldom/xmldom";
import JSZip from "jszip";
import { buildDocumentAndChunks, splitTextWithOverlap } from "../src/lib/rag/chunker";
import { preprocessImagePixels } from "../src/lib/rag/ocr";
import {
  extractPptxSlideData,
  extractPptxSlideImages,
  parsePptxBuffer,
} from "../src/lib/rag/parsers";
import { groupPdfTextItemsByColumns } from "../src/lib/rag/pdf-layout";

// Provide DOMParser for Node test runs
(globalThis as unknown as { DOMParser: typeof XmlDomParser }).DOMParser = XmlDomParser;

test("Priority 3 (Items 5 & 6): extracts PPTX tables (<a:tbl>) and nested grouped shapes (<p:grpSp>)", () => {
  const slideXml = `<?xml version="1.0" encoding="UTF-8"?>
  <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/main">
    <p:cSld>
      <p:spTree>
        <p:sp>
          <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
          <p:txBody><a:p><a:r><a:t>Architecture Comparison</a:t></a:r></a:p></p:txBody>
        </p:sp>
        <p:grpSp>
          <p:sp>
            <p:txBody><a:p><a:r><a:t>Outer group note</a:t></a:r></a:p></p:txBody>
          </p:sp>
          <p:grpSp>
            <p:sp>
              <p:txBody><a:p><a:r><a:t>Deep nested group point</a:t></a:r></a:p></p:txBody>
            </p:sp>
          </p:grpSp>
        </p:grpSp>
        <p:graphicFrame>
          <a:graphic><a:graphicData>
            <a:tbl>
              <a:tr>
                <a:tc><a:txBody><a:p><a:r><a:t>Model</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:p><a:r><a:t>Memory</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
              <a:tr>
                <a:tc><a:txBody><a:p><a:r><a:t>LSTM</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:p><a:r><a:t>3 Gates</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
            </a:tbl>
          </a:graphicData></a:graphic>
        </p:graphicFrame>
      </p:spTree>
    </p:cSld>
  </p:sld>`;

  const data = extractPptxSlideData(slideXml, 1);
  assert.equal(data.title, "Architecture Comparison");
  assert.ok(data.lines.includes("Outer group note"));
  assert.ok(data.lines.includes("Deep nested group point"));
  assert.deepEqual(data.tableLines, ["Model | Memory", "LSTM | 3 Gates"]);
  assert.equal(data.runCount, 7);
});

test("Priority 3 (Item 7): short valid 3-run slide skips OCR while <3-run image slide triggers OCR path", async () => {
  const zip = new JSZip();
  // Slide 1: short bullet slide with 3 <a:t> runs (< 25 total chars, yet >= 3 runs -> must NOT trigger OCR)
  zip.file(
    "ppt/slides/slide1.xml",
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/main">
      <p:cSld><p:spTree>
        <p:sp><p:txBody>
          <a:p><a:r><a:t>AI</a:t></a:r></a:p>
          <a:p><a:r><a:t>CNN</a:t></a:r></a:p>
          <a:p><a:r><a:t>RNN</a:t></a:r></a:p>
        </p:txBody></p:sp>
      </p:spTree></p:cSld>
    </p:sld>`
  );
  zip.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `<Relationships><Relationship Target="../media/image1.png"/></Relationships>`
  );
  // Slide 2: only 1 run + linked image -> attempts OCR progress callback
  zip.file(
    "ppt/slides/slide2.xml",
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/main">
      <p:cSld><p:spTree>
        <p:sp><p:txBody><a:p><a:r><a:t>Diagram</a:t></a:r></a:p></p:txBody></p:sp>
      </p:spTree></p:cSld>
    </p:sld>`
  );
  zip.file(
    "ppt/slides/_rels/slide2.xml.rels",
    `<Relationships><Relationship Target="../media/image2.png"/></Relationships>`
  );
  // Intentionally minimal dummy buffers (slide2 OCR catches invalid PNG gracefully after reporting progress)
  zip.file("ppt/media/image1.png", new Uint8Array([1, 2, 3]));
  zip.file("ppt/media/image2.png", new Uint8Array([1, 2, 3]));

  const buf = await zip.generateAsync({ type: "arraybuffer" });
  const stages: string[] = [];
  const ocrCalledFor: number[] = [];
  const parsed = await parsePptxBuffer(
    buf,
    (stage) => stages.push(stage),
    async () => {
      ocrCalledFor.push(1);
      return "OCR extracted diagram text";
    }
  );

  assert.equal(parsed.units.length, 2);
  assert.equal(ocrCalledFor.length, 1);
  assert.equal(stages.some((s) => s.includes("Slide 1")), false);
  assert.equal(stages.some((s) => s.includes("Slide 2")), true);
  assert.ok(parsed.units[1].text.includes("OCR extracted diagram text"));
});

test("Priority 3 (Item 8): preprocessImagePixels upscales <800px images 2x, converts to grayscale, and stretches contrast", () => {
  // 4x2 low-contrast colored buffer (R/G/B clustered tightly around 100..130)
  const w = 4;
  const h = 2;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const base = i < 4 ? 100 : 140;
    rgba[i * 4] = base;
    rgba[i * 4 + 1] = base + 5;
    rgba[i * 4 + 2] = base - 5;
    rgba[i * 4 + 3] = 255;
  }

  const out = preprocessImagePixels(rgba, w, h);
  assert.equal(out.width, 8);
  assert.equal(out.height, 4);

  // Grayscale check: R === G === B for all pixels and contrast stretched close to [0, 255]
  let minVal = 255;
  let maxVal = 0;
  for (let i = 0; i < out.width * out.height; i += 1) {
    const r = out.data[i * 4];
    const g = out.data[i * 4 + 1];
    const b = out.data[i * 4 + 2];
    assert.equal(r, g);
    assert.equal(g, b);
    minVal = Math.min(minVal, r);
    maxVal = Math.max(maxVal, r);
  }
  assert.equal(minVal, 0);
  assert.equal(maxVal, 255);
});

test("Priority 3 (Item 9): PDF multi-column X clustering preserves left column before right column without scrambling", () => {
  // Simulate a 600px wide two-column academic page with a full-width header and 4 rows per column interleaved in PDF stream order
  const items = [
    { str: "Paper Title: Vision Transformers", x: 120, y: 740, width: 320 },
    { str: "Left line one", x: 40, y: 680, width: 180 },
    { str: "Right line one", x: 330, y: 680, width: 180 },
    { str: "Left line two", x: 40, y: 650, width: 180 },
    { str: "Right line two", x: 330, y: 650, width: 180 },
    { str: "Left line three", x: 40, y: 620, width: 180 },
    { str: "Right line three", x: 330, y: 620, width: 180 },
    { str: "Left line four", x: 40, y: 590, width: 180 },
    { str: "Right line four", x: 330, y: 590, width: 180 },
    { str: "Page 1 Footer", x: 220, y: 40, width: 140 },
  ];

  const lines = groupPdfTextItemsByColumns(items, 600);
  assert.deepEqual(lines, [
    "Paper Title: Vision Transformers",
    "Left line one",
    "Left line two",
    "Left line three",
    "Left line four",
    "Right line one",
    "Right line two",
    "Right line three",
    "Right line four",
    "Page 1 Footer",
  ]);
});

test("Priority 4 (Item 10): sentence-boundary-aware chunking never splits mid-sentence and preserves overlap", () => {
  const sentences = Array.from(
    { length: 24 },
    (_, i) => `Sentence number ${i + 1} explains neural network backpropagation step ${i + 1}.`
  );
  const full = sentences.join(" ");
  const chunks = splitTextWithOverlap(full);

  assert.ok(chunks.length >= 2);
  // Every chunk except possibly an ultra-long forced split ends at sentence punctuation
  for (const ch of chunks) {
    assert.ok(ch.endsWith("."), `Chunk did not end on sentence boundary: "${ch.slice(-30)}"`);
  }
  // Consecutive chunks share at least one overlapping complete sentence
  const firstTailMatch = chunks[0].match(/Sentence number \d+ explains[^.]+\./g)?.pop();
  assert.ok(firstTailMatch && chunks[1].includes(firstTailMatch));
});

test("Priority 4 (Item 11): boilerplate lines repeated in >50% of slides are stripped from chunks", () => {
  const units = Array.from({ length: 6 }, (_, i) => ({
    unitNumber: i + 1,
    unitType: "slide" as const,
    title: `Topic ${i + 1}`,
    text: `CS401 Machine Learning Fall 2026\nUnique slide content for topic ${i + 1}.\nUniversity Copyright Notice`,
  }));

  const { chunks } = buildDocumentAndChunks({
    fileName: "ml.pptx",
    mimeType: "application/octet-stream",
    sizeBytes: 3000,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    parsed: { unitType: "slide", units },
  });

  assert.equal(chunks.length, 6);
  for (let i = 0; i < chunks.length; i += 1) {
    assert.equal(chunks[i].text.includes("CS401 Machine Learning Fall 2026"), false);
    assert.equal(chunks[i].text.includes("University Copyright Notice"), false);
    assert.ok(chunks[i].text.includes(`Unique slide content for topic ${i + 1}.`));
  }
});

test("extractPptxSlideImages extracts slide diagrams >= 2.5KB and skips tiny icons", async () => {
  const zip = new JSZip();
  zip.file(
    "ppt/slides/slide1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>LSTM Diagram</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
  );
  zip.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="../media/image1.png"/><Relationship Id="rId2" Target="../media/image2.jpg"/></Relationships>`
  );
  // Tiny 100-byte bullet icon (must be skipped)
  zip.file("ppt/media/image1.png", new Uint8Array(100));
  // Real 3.2 KB diagram image (must be extracted)
  zip.file("ppt/media/image2.jpg", new Uint8Array(3200).fill(7));

  const buf = await zip.generateAsync({ type: "arraybuffer" });
  const media = await extractPptxSlideImages(buf);

  assert.equal(media.length, 1);
  assert.equal(media[0].slideNumber, 1);
  assert.equal(media[0].title, "LSTM Diagram");
  assert.equal(media[0].images.length, 1);
  assert.ok(media[0].images[0].startsWith("data:image/jpeg;base64,"));
});
