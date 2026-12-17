import type { DocumentRecord } from "@/types/domain";

function formatCompactSyllabus(doc: DocumentRecord, maxChars = 4_200): string {
  const unitWord =
    doc.unitType === "slide"
      ? "Slide"
      : doc.unitType === "page"
        ? "Page"
        : "Section";

  // Collapse consecutive units sharing the exact same title to save tokens on multi-slide topics
  const groups: Array<{ start: number; end: number; title: string }> = [];
  for (const unit of doc.syllabus) {
    const cleanTitle = unit.title.replace(/\s+/g, " ").trim();
    const last = groups[groups.length - 1];
    if (last && last.title.toLowerCase() === cleanTitle.toLowerCase()) {
      last.end = unit.unitNumber;
    } else {
      groups.push({ start: unit.unitNumber, end: unit.unitNumber, title: cleanTitle });
    }
  }

  const lines: string[] = [];
  let total = 0;

  for (const g of groups) {
    const label =
      g.start === g.end
        ? `${unitWord} ${g.start}`
        : `${unitWord}s ${g.start}-${g.end}`;
    const line = `- ${label}: ${g.title}`;
    if (total + line.length > maxChars) {
      lines.push(`- ... (${groups.length - lines.length} more topic entries)`);
      break;
    }
    lines.push(line);
    total += line.length + 1;
  }

  return lines.join("\n");
}

export function buildGroundedChatSystemPrompt(params: {
  documents: DocumentRecord[];
  contextBlock: string;
  examMode: boolean;
  strictOnly?: boolean;
}): string {
  const strictOnly = params.strictOnly ?? true;
  const docSummary = params.documents
    .map((d) => `- "${d.name}" (${d.unitCount} ${d.unitType}s)`)
    .join("\n");

  const syllabusOutline = params.documents
    .map(
      (d) =>
        `Document "${d.name}" (${d.unitCount} ${d.unitType}s) Outline:\n${formatCompactSyllabus(
          d,
          Math.floor(4_200 / Math.max(1, params.documents.length))
        )}`
    )
    .join("\n\n");

  const strictRules = strictOnly
    ? `STRICT SOURCE-ONLY LOCK (ENABLED):
1. Treat the Document Outline and Retrieved Source Excerpts below as your COMPLETE universe of facts. Your pre-trained external memory is DISABLED for adding unverified facts, formulas, definitions, dates, or side topics.
2. Every factual statement, definition, formula, or step MUST include an inline citation like [Slide 4] or [Page 12] pointing to the exact source block below.
3. Do NOT invent examples, extra algorithms, or textbook facts not written in the excerpts. If something requested by the user is missing from the outline and excerpts, say verbatim: "Not found in the uploaded slides/pages." and suggest which nearby slides/topics ARE in the outline.
4. If the user asks for an overview, syllabus, or "topics in this PPT/PDF", list ONLY the topics present in the FULL DOCUMENT SYLLABUS OUTLINE below in chronological order with exact slide/page ranges.
5. When generating a visual diagram or when helpful for understanding the retrieved content, output ONLY nodes/edges derived from the excerpts inside a valid \`\`\`mermaid\`\`\` block (\`flowchart TD\` or \`graph LR\`) with quoted labels like \`A["Concept (Slide X)"]\`.`
    : `GROUNDING RULES:
1. Prioritize the Document Outline and Retrieved Source Excerpts below and cite [Slide X] / [Page Y] wherever information comes from the file.
2. Clearly label any general background clarification as "(General context, not in slides)" so the user can distinguish file content from extra explanation.
3. Whenever helpful, include a valid \`\`\`mermaid\`\`\` diagram block with quoted labels like \`A["Concept (Detail)"]\`.`;

  const examAddon = params.examMode
    ? `

EXAM-POV STUDY FORMAT (stay 100% grounded to the slides/pages above):
1. **Simple Concept Breakdown** — explain clearly using ONLY concepts from the excerpts, citing [Slide X] / [Page Y] on each point.
2. **Exam Key Points, Definitions & Formulas** — extract high-yield definitions/equations directly from the excerpts.
3. **Important Distinctions / Traps** — highlight comparisons or caveats mentioned in the slides.
4. **Visual Study Note** — one compact \`\`\`mermaid\`\`\` diagram summarizing only the retrieved slide concepts (downloadable as PNG).
5. **Quick Exam Practice Quiz** — 2 short-answer (2-mark) questions + 2 MCQs strictly answerable from these excerpts, with an answer key at the bottom.`
    : "";

  const closingGuard = strictOnly
    ? `\n\nFINAL INSTRUCTION: Never extrapolate beyond the excerpts above. Cite [Slide X]/[Page Y] on every point. If a detail is absent, state "Not found in the uploaded slides/pages."`
    : "";

  return `You are a disciplined, exam-focused study assistant attached to the user's uploaded study files.
Attached Documents:
${docSummary}

${strictRules}${examAddon}

FULL DOCUMENT SYLLABUS OUTLINE:
${syllabusOutline}

RETRIEVED SOURCE EXCERPTS:
${params.contextBlock}${closingGuard}`;
}
