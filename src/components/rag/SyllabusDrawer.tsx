"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  ClipboardPaste,
  Copy,
  Download,
  FileCode2,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  appendUnitVisionDescription,
  listChunksForDocuments,
} from "@/lib/db/repositories";
import { extractPptxSlideImages } from "@/lib/rag/parsers";
import {
  reconstructUnitsFromChunks,
  splitUnitsIntoPasteParts,
  type TextExportPart,
} from "@/lib/rag/text-export";
import { runRoutedChatStream } from "@/lib/router/smart-router";
import type { DocumentChunk, DocumentRecord, ProviderId } from "@/types/domain";

interface SyllabusDrawerProps {
  open: boolean;
  initialTab?: "syllabus" | "extract";
  onClose: () => void;
  allDocuments: DocumentRecord[];
  attachedDocIds: string[];
  coveredUnits: Record<string, number[]>;
  uploadingState: {
    active: boolean;
    stage: string;
    progressPct: number;
  };
  onUploadFiles: (files: FileList) => Promise<void>;
  onToggleAttachDoc: (docId: string) => Promise<void>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onToggleUnitCovered: (docId: string, unitNumber: number) => Promise<void>;
  onStudyRange: (
    doc: DocumentRecord,
    unitNumbers: number[],
    mode: "exam" | "visual-note"
  ) => Promise<void>;
  onPasteTextToComposer: (text: string) => void;
  getDocFile?: (docId: string) => File | undefined;
  preferredProvider?: "auto" | ProviderId;
  preferredModel?: string;
  activeKeyCount?: number;
}

export function SyllabusDrawer({
  open,
  initialTab = "syllabus",
  onClose,
  allDocuments,
  attachedDocIds,
  coveredUnits,
  uploadingState,
  onUploadFiles,
  onToggleAttachDoc,
  onDeleteDoc,
  onToggleUnitCovered,
  onStudyRange,
  onPasteTextToComposer,
  getDocFile,
  preferredProvider = "auto",
  preferredModel,
  activeKeyCount = 0,
}: SyllabusDrawerProps) {
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"syllabus" | "extract">(initialTab);
  const [searchQuery, setSearchQuery] = useState("");
  const [studyFrom, setStudyFrom] = useState<number>(1);
  const [studyTo, setStudyTo] = useState<number>(5);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  const [docChunks, setDocChunks] = useState<DocumentChunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);
  const [fromUnit, setFromUnit] = useState<number>(1);
  const [toUnit, setToUnit] = useState<number>(1);
  const [maxTokensPerPart, setMaxTokensPerPart] = useState<number>(3500);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewPartNum, setPreviewPartNum] = useState<number | null>(null);
  const [visionBusy, setVisionBusy] = useState(false);
  const [visionStatus, setVisionStatus] = useState<string | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);

  const attachedDocs = allDocuments.filter((d) => attachedDocIds.includes(d.id));
  const activeDoc =
    allDocuments.find((d) => d.id === selectedDocId) ??
    attachedDocs[0] ??
    allDocuments[0] ??
    null;

  useEffect(() => {
    if (!activeDoc) {
      setDocChunks([]);
      return;
    }
    setFromUnit(1);
    setToUnit(activeDoc.unitCount);
    setStudyFrom(1);
    setStudyTo(Math.min(5, activeDoc.unitCount));
    setSearchQuery("");
    setPreviewPartNum(null);
  }, [activeDoc?.id, activeDoc?.unitCount]);

  useEffect(() => {
    if (!open || activeTab !== "extract" || !activeDoc) return;
    let cancelled = false;
    setLoadingChunks(true);
    listChunksForDocuments([activeDoc.id])
      .then((chunks) => {
        if (!cancelled) setDocChunks(chunks);
      })
      .finally(() => {
        if (!cancelled) setLoadingChunks(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, activeDoc]);

  const reconstructedUnits = useMemo(
    () => reconstructUnitsFromChunks(docChunks, fromUnit, toUnit),
    [docChunks, fromUnit, toUnit]
  );

  const exportParts: TextExportPart[] = useMemo(
    () => splitUnitsIntoPasteParts(reconstructedUnits, maxTokensPerPart),
    [reconstructedUnits, maxTokensPerPart]
  );

  const fullExtractedText = useMemo(
    () => reconstructedUnits.map((u) => u.text).join("\n\n"),
    [reconstructedUnits]
  );

  const totalExtractedTokens = useMemo(
    () => reconstructedUnits.reduce((acc, u) => acc + u.tokenCount, 0),
    [reconstructedUnits]
  );

  if (!open) return null;

  const coveredSet = new Set(activeDoc ? coveredUnits[activeDoc.id] ?? [] : []);
  const uncoveredUnits = activeDoc
    ? activeDoc.syllabus.filter((u) => !coveredSet.has(u.unitNumber))
    : [];
  const nextBatch = uncoveredUnits.slice(0, 5).map((u) => u.unitNumber);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const downloadTxt = () => {
    if (!activeDoc || !fullExtractedText) return;
    const blob = new Blob([fullExtractedText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const baseName = activeDoc.name.replace(/\.[^.]+$/, "");
    a.href = url;
    a.download = `${baseName}-extracted.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sessionDocFile = activeDoc ? getDocFile?.(activeDoc.id) : undefined;

  const handleEnrichImagesWithAi = async (fileOverride?: File) => {
    if (!activeDoc) return;
    const targetFile = fileOverride ?? sessionDocFile;
    if (!targetFile) {
      setVisionError("Select the .pptx file to extract embedded slide images.");
      return;
    }
    if (activeKeyCount <= 0) {
      setVisionError("Add a working Vision API key (e.g. Gemini or OpenRouter) first.");
      return;
    }

    setVisionBusy(true);
    setVisionError(null);
    setVisionStatus("Scanning slides for diagrams and images...");

    try {
      const buf = await targetFile.arrayBuffer();
      const mediaSlides = await extractPptxSlideImages(buf, fromUnit, toUnit);
      const existingByUnit = new Map(
        reconstructedUnits.map((u) => [u.unitNumber, u.text])
      );
      const pending = mediaSlides.filter((s) => {
        const currentText = existingByUnit.get(s.slideNumber) ?? "";
        return !currentText.includes("[AI Visual Description]:");
      });

      if (pending.length === 0) {
        setVisionStatus(
          mediaSlides.length === 0
            ? "No large diagrams or slide images found in this range."
            : "All slide images in this range are already described."
        );
        return;
      }

      let describedCount = 0;
      for (let i = 0; i < pending.length; i += 1) {
        const item = pending[i];
        setVisionStatus(
          `Explaining Slide ${item.slideNumber} images (${i + 1}/${pending.length})...`
        );

        const res = await runRoutedChatStream({
          preferredProvider,
          preferredModel,
          systemPrompt:
            "You convert presentation slide diagrams, charts, screenshots, and formulas into concise, structured study text so a text-only AI can understand the slide completely. Describe only what is shown in the images.",
          pinnedFacts: [],
          history: [
            {
              role: "user",
              content: `Describe the embedded diagram(s)/image(s) on Slide ${item.slideNumber} ("${item.title}") clearly in bullet points or concise equations.`,
              images: item.images,
            },
          ],
          temperature: 0.2,
          onDelta: () => {},
        });

        if (res.text.trim()) {
          await appendUnitVisionDescription(
            activeDoc.id,
            item.slideNumber,
            res.text.trim()
          );
          describedCount += 1;
        }
      }

      const refreshed = await listChunksForDocuments([activeDoc.id]);
      setDocChunks(refreshed);
      setVisionStatus(
        `Added AI image descriptions to ${describedCount} slide(s). Ready to copy or download.`
      );
    } catch (err) {
      setVisionError(
        err instanceof Error ? err.message : "Failed to explain slide images."
      );
    } finally {
      setVisionBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-white/[0.08] bg-[#161614]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.09] bg-[#1D1D1A] text-[#C97856]">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#ECEAE4]">
                Study Deck, Syllabus &amp; Text Extractor
              </h2>
              <p className="text-xs text-[#8E8B82]">
                Upload PPTX, PDF, DOCX, TXT — study by slide or extract/split into pasteable text.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8E8B82] transition hover:bg-white/[0.06] hover:text-[#ECEAE4]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Upload Zone */}
        <div className="border-b border-white/[0.07] p-4">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/[0.12] bg-[#121210] px-4 py-3.5 text-center transition hover:border-white/[0.25] hover:bg-[#191917]">
              <input
                type="file"
                accept=".pptx,.pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
                multiple
                disabled={uploadingState.active}
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void onUploadFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
                className="hidden"
              />
              {uploadingState.active ? (
                <div className="w-full space-y-2">
                  <div className="flex items-center justify-center gap-2 text-xs font-medium text-[#ECEAE4]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#C97856]" />
                    <span>{uploadingState.stage}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full bg-[#ECEAE4] transition-all duration-300"
                      style={{ width: `${uploadingState.progressPct}%` }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <Paperclip className="h-4 w-4 text-[#C97856]" />
                  <span className="text-xs font-medium text-[#ECEAE4]">
                    Upload PPTX, PDF, DOCX, TXT, or Scanned Image
                  </span>
                  <span className="text-[11px] text-[#6E6C64]">
                    Parsed &amp; OCR&apos;d locally in browser — zero server cost
                  </span>
                </>
              )}
          </label>
        </div>

        {/* Document Library */}
        {allDocuments.length > 0 && (
          <div className="border-b border-white/[0.07] px-4 py-3">
            <div className="mb-2 text-[10.5px] font-medium uppercase tracking-wider text-[#6E6C64]">
              Your Study Files ({allDocuments.length})
            </div>
            <div className="max-h-32 space-y-1.5 overflow-y-auto">
              {allDocuments.map((doc) => {
                const isAttached = attachedDocIds.includes(doc.id);
                const isSelected = activeDoc?.id === doc.id;
                const docCovered = (coveredUnits[doc.id] ?? []).length;

                return (
                  <div
                    key={doc.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                      isSelected
                        ? "border-[#C97856]/45 bg-[#201E1C]"
                        : "border-white/[0.07] bg-[#1A1A18]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedDocId(doc.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <FileText className="h-4 w-4 shrink-0 text-[#C97856]" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#ECEAE4]">
                          {doc.name}
                        </div>
                        <div className="text-[10.5px] text-[#8E8B82]">
                          {doc.unitCount} {doc.unitType}s · {docCovered}/{doc.unitCount}{" "}
                          covered ·{" "}
                          {doc.embeddingStatus === "ready"
                            ? "Vector + BM25"
                            : doc.embeddingStatus === "pending"
                              ? "Indexing vectors..."
                              : "BM25 Search"}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onToggleAttachDoc(doc.id)}
                        className={`rounded-lg border px-2 py-1 text-[10.5px] font-medium transition ${
                          isAttached
                            ? "border-[#7FA68C]/35 bg-[#7FA68C]/12 text-[#95B6A0]"
                            : "border-white/[0.09] bg-[#161614] text-[#8E8B82] hover:text-[#ECEAE4]"
                        }`}
                      >
                        {isAttached ? "Attached" : "Attach"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteDoc(doc.id)}
                        className="rounded-lg p-1 text-[#6E6C64] transition hover:bg-white/[0.07] hover:text-[#D47A7A]"
                        title="Delete document"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Mode Tabs when a doc is selected */}
        {activeDoc && (
          <div className="flex border-b border-white/[0.07] px-4 pt-2">
            <button
              type="button"
              onClick={() => setActiveTab("syllabus")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
                activeTab === "syllabus"
                  ? "border-[#ECEAE4] text-[#ECEAE4]"
                  : "border-transparent text-[#8E8B82] hover:text-[#DFDDD6]"
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Syllabus Map ({activeDoc.unitCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("extract")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
                activeTab === "extract"
                  ? "border-[#ECEAE4] text-[#ECEAE4]"
                  : "border-transparent text-[#8E8B82] hover:text-[#DFDDD6]"
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Extract &amp; Copy Text
            </button>
          </div>
        )}

        {/* Main Scroll Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {!activeDoc ? (
            <div className="py-10 text-center text-xs text-[#6E6C64]">
              Upload a PPTX, PDF, DOCX, or TXT above to browse its Syllabus Map or extract clean text to paste.
            </div>
          ) : activeTab === "syllabus" ? (
            <div className="space-y-3">
              <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#1B1B18] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#ECEAE4]">
                      Syllabus Progress: {coveredSet.size} / {activeDoc.unitCount}{" "}
                      {activeDoc.unitType}s
                    </div>
                    <div className="text-[11px] text-[#8E8B82]">
                      Progress saves locally even if AI providers switch mid-chat.
                    </div>
                  </div>
                  <span className="rounded-md border border-white/[0.08] bg-[#161614] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#ECEAE4]">
                    {Math.round(
                      (coveredSet.size / Math.max(1, activeDoc.unitCount)) * 100
                    )}
                    %
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full bg-[#ECEAE4] transition-all duration-300"
                    style={{
                      width: `${Math.round(
                        (coveredSet.size / Math.max(1, activeDoc.unitCount)) * 100
                      )}%`,
                    }}
                  />
                </div>

                {nextBatch.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void onStudyRange(activeDoc, nextBatch, "exam");
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#ECEAE4] px-3 py-1.5 text-xs font-medium text-[#141413] transition hover:bg-white"
                    >
                      <GraduationCap className="h-3.5 w-3.5" />
                      Study Next {nextBatch.length} (Exam POV)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void onStudyRange(activeDoc, nextBatch, "visual-note");
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#161614] px-2.5 py-1.5 text-xs font-medium text-[#ECEAE4] transition hover:border-white/[0.2]"
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-[#C97856]" />
                      Visual Note
                    </button>
                  </div>
                )}

                {/* Study Custom Range */}
                <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-2.5 text-[11px]">
                  <span className="text-[#8E8B82]">Custom range:</span>
                  <input
                    type="number"
                    min={1}
                    max={activeDoc.unitCount}
                    value={studyFrom}
                    onChange={(e) =>
                      setStudyFrom(
                        Math.max(1, Math.min(activeDoc.unitCount, Number(e.target.value) || 1))
                      )
                    }
                    className="w-16 rounded-lg border border-white/[0.1] bg-[#121210] px-2 py-1 text-xs tabular-nums text-[#ECEAE4] focus:border-white/30 focus:outline-none"
                  />
                  <span className="text-[#6E6C64]">to</span>
                  <input
                    type="number"
                    min={1}
                    max={activeDoc.unitCount}
                    value={studyTo}
                    onChange={(e) =>
                      setStudyTo(
                        Math.max(1, Math.min(activeDoc.unitCount, Number(e.target.value) || 1))
                      )
                    }
                    className="w-16 rounded-lg border border-white/[0.1] bg-[#121210] px-2 py-1 text-xs tabular-nums text-[#ECEAE4] focus:border-white/30 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const start = Math.min(studyFrom, studyTo);
                      const end = Math.min(Math.max(studyFrom, studyTo), start + 9);
                      const list = Array.from(
                        { length: end - start + 1 },
                        (_, idx) => start + idx
                      );
                      void onStudyRange(activeDoc, list, "exam");
                      onClose();
                    }}
                    className="rounded-lg border border-white/[0.1] bg-[#161614] px-2.5 py-1 text-[11px] font-medium text-[#DFDDD6] transition hover:border-white/[0.2] hover:text-[#ECEAE4]"
                  >
                    Teach Range (max 10)
                  </button>
                </div>
              </div>

              {/* Filter Search */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#6E6C64]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search ${activeDoc.unitCount} ${activeDoc.unitType}s by topic or number...`}
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121210] py-2 pl-8 pr-3 text-xs text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/25 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                {activeDoc.syllabus
                  .filter((unit) => {
                    const q = searchQuery.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      unit.title.toLowerCase().includes(q) ||
                      String(unit.unitNumber).includes(q)
                    );
                  })
                  .map((unit) => {
                  const isCovered = coveredSet.has(unit.unitNumber);
                  return (
                    <div
                      key={unit.unitNumber}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#1A1A18] px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            void onToggleUnitCovered(activeDoc.id, unit.unitNumber)
                          }
                          className="shrink-0 text-[#8E8B82] transition hover:text-[#ECEAE4]"
                          title={isCovered ? "Mark uncovered" : "Mark covered"}
                        >
                          {isCovered ? (
                            <CheckCircle2 className="h-4 w-4 text-[#7FA68C]" />
                          ) : (
                            <Circle className="h-4 w-4 text-[#52504A]" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <div
                            className={`truncate font-medium ${
                              isCovered ? "text-[#6E6C64] line-through" : "text-[#DFDDD6]"
                            }`}
                          >
                            {unit.unitType === "slide"
                              ? "Slide"
                              : unit.unitType === "page"
                                ? "Page"
                                : "Sec"}{" "}
                            {unit.unitNumber}: {unit.title}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          void onStudyRange(activeDoc, [unit.unitNumber], "exam");
                          onClose();
                        }}
                        className="shrink-0 rounded-lg border border-white/[0.09] bg-[#161614] px-2 py-1 text-[10.5px] font-medium text-[#B8B4A9] transition hover:border-white/[0.2] hover:text-[#ECEAE4]"
                      >
                        Teach This
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Controls */}
              <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#1B1B18] p-3.5">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[10px] text-[#8E8B82]">
                      From {activeDoc.unitType}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={activeDoc.unitCount}
                      value={fromUnit}
                      onChange={(e) =>
                        setFromUnit(
                          Math.max(1, Math.min(activeDoc.unitCount, Number(e.target.value) || 1))
                        )
                      }
                      className="w-full rounded-lg border border-white/[0.1] bg-[#121210] px-2.5 py-1.5 text-xs tabular-nums text-[#ECEAE4] focus:border-white/30 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[#8E8B82]">
                      To {activeDoc.unitType}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={activeDoc.unitCount}
                      value={toUnit}
                      onChange={(e) =>
                        setToUnit(
                          Math.max(1, Math.min(activeDoc.unitCount, Number(e.target.value) || 1))
                        )
                      }
                      className="w-full rounded-lg border border-white/[0.1] bg-[#121210] px-2.5 py-1.5 text-xs tabular-nums text-[#ECEAE4] focus:border-white/30 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="mb-1 block text-[10px] text-[#8E8B82]">
                      Split size (for model limits)
                    </label>
                    <select
                      value={maxTokensPerPart}
                      onChange={(e) => setMaxTokensPerPart(Number(e.target.value))}
                      className="w-full rounded-lg border border-white/[0.1] bg-[#121210] px-2 py-1.5 text-xs text-[#ECEAE4] focus:border-white/30 focus:outline-none"
                    >
                      <option value={3500}>~3.5k tokens (Small free)</option>
                      <option value={6500}>~6.5k tokens (Medium)</option>
                      <option value={12000}>~12k tokens (Large)</option>
                      <option value={0}>No split (Full text)</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-2.5">
                  <span className="text-[11px] tabular-nums text-[#8E8B82]">
                    {reconstructedUnits.length} {activeDoc.unitType}s · ~
                    {totalExtractedTokens.toLocaleString()} tokens total
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={!fullExtractedText}
                      onClick={() => void copyText("all", fullExtractedText)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#161614] px-2.5 py-1.5 text-[11px] font-medium text-[#ECEAE4] transition hover:border-white/[0.2] disabled:opacity-40"
                    >
                      {copiedId === "all" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#7FA68C]" />
                          Copied All
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy Full Text
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={!fullExtractedText}
                      onClick={downloadTxt}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#ECEAE4] px-2.5 py-1.5 text-[11px] font-medium text-[#141413] transition hover:bg-white disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download .txt
                    </button>
                  </div>
                </div>

                {activeDoc.unitType === "slide" && (
                  <div className="space-y-2 border-t border-white/[0.07] pt-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[#8E8B82]">
                        Have diagrams/screenshots inside slides? Convert them to text with Vision AI:
                      </span>
                      {sessionDocFile ? (
                        <button
                          type="button"
                          disabled={visionBusy}
                          onClick={() => void handleEnrichImagesWithAi()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#c97856]/40 bg-[#c97856]/15 px-2.5 py-1 text-[11px] font-medium text-[#e8c5b5] transition hover:bg-[#c97856]/25 disabled:opacity-50"
                        >
                          {visionBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          {visionBusy ? "Analyzing Images..." : "Explain Slide Images (AI)"}
                        </button>
                      ) : (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161614] px-2.5 py-1 text-[11px] font-medium text-[#ECEAE4] transition hover:border-white/[0.2]">
                          <Sparkles className="h-3.5 w-3.5 text-[#c97856]" />
                          <span>Select .pptx for AI Image Scan</span>
                          <input
                            type="file"
                            accept=".pptx"
                            disabled={visionBusy}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) {
                                void handleEnrichImagesWithAi(f);
                                e.target.value = "";
                              }
                            }}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                    {visionStatus && (
                      <p className="text-[11px] text-[#95B6A0]">{visionStatus}</p>
                    )}
                    {visionError && (
                      <p className="text-[11px] text-[#D47A7A]">{visionError}</p>
                    )}
                  </div>
                )}
              </div>

              {loadingChunks ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#8E8B82]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#C97856]" />
                  Extracting clean text...
                </div>
              ) : (
                <div className="space-y-2.5">
                  {exportParts.map((part) => {
                    const partKey = `part-${part.partNumber}`;
                    const unitWord =
                      part.unitType === "slide"
                        ? "Slides"
                        : part.unitType === "page"
                          ? "Pages"
                          : "Sections";
                    const isPreviewing = previewPartNum === part.partNumber;

                    return (
                      <div
                        key={part.partNumber}
                        className="rounded-xl border border-white/[0.08] bg-[#1A1A18] p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[#ECEAE4]">
                              Part {part.partNumber}: {unitWord} {part.startUnit}–
                              {part.endUnit}
                            </div>
                            <div className="text-[11px] tabular-nums text-[#8E8B82]">
                              ~{part.tokenCount.toLocaleString()} tokens ·{" "}
                              {part.charCount.toLocaleString()} chars
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPartNum(isPreviewing ? null : part.partNumber)
                              }
                              className="rounded-lg border border-white/[0.09] px-2 py-1 text-[11px] text-[#B8B4A9] transition hover:border-white/[0.18] hover:text-[#ECEAE4]"
                            >
                              {isPreviewing ? "Hide" : "Preview"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void copyText(partKey, part.text)}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.09] bg-[#161614] px-2.5 py-1 text-[11px] font-medium text-[#ECEAE4] transition hover:border-white/[0.2]"
                            >
                              {copiedId === partKey ? (
                                <>
                                  <Check className="h-3 w-3 text-[#7FA68C]" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  Copy Part
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onPasteTextToComposer(
                                  `Explain this content from an exam point of view:\n\n${part.text}`
                                );
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#ECEAE4] px-2.5 py-1 text-[11px] font-medium text-[#141413] transition hover:bg-white"
                            >
                              <ClipboardPaste className="h-3 w-3" />
                              Paste to Chat
                            </button>
                          </div>
                        </div>

                        {isPreviewing && (
                          <pre className="mt-2.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/[0.08] bg-[#121210] p-2.5 font-mono text-[11px] text-[#C7C4BA]">
                            {part.text}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
