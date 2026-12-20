"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import {
  AlertCircle,
  BookOpen,
  Brain,
  Check,
  CheckCheck,
  Copy,
  Download,
  FileCode2,
  GraduationCap,
  Image as ImageIcon,
  ImagePlus,
  KeyRound,
  Lock,
  Menu,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  ScanText,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
  X,
  Zap,
} from "lucide-react";
import { MemoryModal } from "@/components/chat/MemoryModal";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { SyllabusDrawer } from "@/components/rag/SyllabusDrawer";
import { KeyManagerModal } from "@/components/settings/KeyManagerModal";
import {
  ensureVaultReady,
  getVaultStatus,
  unlockVaultWithPassphrase,
  type VaultStatus,
} from "@/lib/crypto/vault";
import {
  createConversation,
  deleteConversation,
  deleteDocument,
  listChunksForDocuments,
  listConversations,
  listDecryptedKeys,
  listDocuments,
  listKeyRecords,
  listMessages,
  saveDocumentWithChunks,
  saveMessage,
  updateConversation,
  updateDocumentEmbeddings,
} from "@/lib/db/repositories";
import { estimateTokens } from "@/lib/memory/token-budgeter";
import {
  invalidateLiveModelsCache,
  loadModelsForConfiguredKeys,
} from "@/lib/providers/live-models";
import { getProviderConfig, isVisionCapableModel, PROVIDER_ORDER } from "@/lib/providers/registry";
import { buildDocumentAndChunks } from "@/lib/rag/chunker";
import {
  EMBEDDING_MODEL_ID,
  embedQueryInWorker,
  embedTextsInWorker,
} from "@/lib/rag/embedder";
import { compressImageToDataUrl, ocrImageSource } from "@/lib/rag/ocr";
import { parseDocumentFile } from "@/lib/rag/parsers";
import { buildGroundedChatSystemPrompt } from "@/lib/rag/prompts";
import {
  buildUnitRangeContext,
  retrieveRelevantChunks,
  verifyCitationsAgainstChunks,
} from "@/lib/rag/retriever";
import { reconstructUnitsFromChunks } from "@/lib/rag/text-export";
import { runRoutedChatStream, type StreamChatResult } from "@/lib/router/smart-router";
import type {
  ChatMessage,
  CitationRef,
  Conversation,
  DocumentChunk,
  DocumentRecord,
  EncryptedKeyRecord,
  ModelSpec,
  ProviderId,
} from "@/types/domain";

export function ChatWorkspace() {
  const [booting, setBooting] = useState(true);
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>({
    initialized: false,
    mode: "device-local",
    unlocked: false,
  });
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [unlockError, setUnlockError] = useState("");

  const [keys, setKeys] = useState<EncryptedKeyRecord[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeRouteLabel, setActiveRouteLabel] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [syllabusOpen, setSyllabusOpen] = useState(false);
  const [syllabusTab, setSyllabusTab] = useState<"syllabus" | "extract">("syllabus");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [qualityMode, setQualityMode] = useState(false);

  const [allDocuments, setAllDocuments] = useState<DocumentRecord[]>([]);
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [extractingOcr, setExtractingOcr] = useState(false);
  const [uploadingState, setUploadingState] = useState({
    active: false,
    stage: "",
    progressPct: 0,
  });
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [preferredProvider, setPreferredProvider] = useState<"auto" | ProviderId>(
    "auto"
  );
  const [preferredModel, setPreferredModel] = useState<string>("");
  const [demoInfo, setDemoInfo] = useState<{
    enabled: boolean;
    provider?: ProviderId;
    model?: string;
    limit: number;
    remaining: number;
  }>({ enabled: false, limit: 5, remaining: 5 });
  const [modelsByProvider, setModelsByProvider] = useState<
    Partial<Record<ProviderId, ModelSpec[]>>
  >({});
  const [workingProviders, setWorkingProviders] = useState<
    Partial<Record<ProviderId, boolean>>
  >({});
  const [loadingModels, setLoadingModels] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [dropSuccessName, setDropSuccessName] = useState<string | null>(null);
  const [quickCopiedDocId, setQuickCopiedDocId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const conversationsRef = useRef<Conversation[]>([]);
  const isStreamingRef = useRef(false);
  const dragCounterRef = useRef(0);
  const dropOverlayRef = useRef<HTMLDivElement | null>(null);
  const dropRingRef = useRef<HTMLDivElement | null>(null);
  const dropToastRef = useRef<HTMLDivElement | null>(null);
  const sessionFilesRef = useRef<Map<string, File>>(new Map());

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  useEffect(() => {
    if (!isDraggingFiles || !dropOverlayRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        dropOverlayRef.current,
        { opacity: 0, scale: 0.96 },
        { opacity: 1, scale: 1, duration: 0.22, ease: "power3.out" }
      );
      if (dropRingRef.current) {
        gsap.to(dropRingRef.current, {
          scale: 1.14,
          opacity: 0.35,
          duration: 1.1,
          repeat: -1,
          yoyo: true,
          ease: "sine.inOut",
        });
      }
    });
    return () => ctx.revert();
  }, [isDraggingFiles]);

  useEffect(() => {
    if (!dropSuccessName || !dropToastRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        dropToastRef.current,
        { y: 14, opacity: 0, scale: 0.95 },
        { y: 0, opacity: 1, scale: 1, duration: 0.28, ease: "back.out(1.6)" }
      );
    });
    const timer = setTimeout(() => setDropSuccessName(null), 1800);
    return () => {
      clearTimeout(timer);
      ctx.revert();
    };
  }, [dropSuccessName]);

  const refreshConfiguredModels = useCallback(async (force = false) => {
    setLoadingModels(true);
    try {
      if (force) invalidateLiveModelsCache();
      const decrypted = await listDecryptedKeys();
      const enabledEntries = decrypted.filter((d) => d.record.enabled);

      // Verify each enabled key so only genuinely working providers appear in chat routes
      const nextWorking: Partial<Record<ProviderId, boolean>> = {};
      await Promise.all(
        enabledEntries.map(async (entry) => {
          const pid = entry.record.provider;
          try {
            const res = await fetch("/api/keys/verify", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-byok-key": entry.apiKey,
              },
              body: JSON.stringify({ provider: pid }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              valid?: boolean;
            };
            if (data.valid) {
              nextWorking[pid] = true;
            } else if (nextWorking[pid] === undefined) {
              nextWorking[pid] = false;
            }
          } catch {
            if (nextWorking[pid] === undefined) {
              nextWorking[pid] = false;
            }
          }
        })
      );
      setWorkingProviders(nextWorking);

      const workingEntries = enabledEntries.filter(
        (d) => nextWorking[d.record.provider] === true
      );
      const map = await loadModelsForConfiguredKeys(workingEntries, force);
      setModelsByProvider(map);
    } catch {
      // Vault might be locked in passphrase mode
    } finally {
      setLoadingModels(false);
    }
  }, []);

  const refreshData = useCallback(async () => {
    const status = await ensureVaultReady();
    setVaultStatus(status);

    const [loadedKeys, loadedConvs, loadedDocs] = await Promise.all([
      listKeyRecords(),
      listConversations(),
      listDocuments(),
    ]);
    setKeys(loadedKeys);
    setConversations(loadedConvs);
    setAllDocuments(loadedDocs);

    if (status.unlocked) {
      void refreshConfiguredModels(false);
    }

    if (loadedConvs.length > 0) {
      setActiveConversationId((prev) =>
        prev && loadedConvs.some((c) => c.id === prev) ? prev : loadedConvs[0].id
      );
    } else {
      const created = await createConversation();
      setConversations([created]);
      setActiveConversationId(created.id);
    }
  }, [refreshConfiguredModels]);

  useEffect(() => {
    (async () => {
      try {
        await refreshData();
        fetch("/api/demo")
          .then((r) => (r.ok ? r.json() : null))
          .then(
            (
              d: {
                enabled?: boolean;
                provider?: ProviderId;
                model?: string;
                limit?: number;
              } | null
            ) => {
              if (d?.enabled) {
                setDemoInfo({
                  enabled: true,
                  provider: d.provider,
                  model: d.model,
                  limit: d.limit ?? 5,
                  remaining: d.limit ?? 5,
                });
              }
            }
          )
          .catch(() => {});
      } finally {
        setBooting(false);
      }
    })();
  }, [refreshData]);

  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return;
    }
    if (isStreamingRef.current) return;
    const conv = conversationsRef.current.find((c) => c.id === activeConversationId);
    if (conv) {
      setPreferredProvider(conv.preferredProvider);
      setPreferredModel(conv.preferredModel ?? "");
    }
    listMessages(activeConversationId).then(setMessages);
  }, [activeConversationId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, isStreaming]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const attachedDocIds = useMemo(
    () => activeConv?.documentIds ?? [],
    [activeConv]
  );

  const attachedDocuments = useMemo(
    () => allDocuments.filter((d) => attachedDocIds.includes(d.id)),
    [allDocuments, attachedDocIds]
  );

  const examMode = activeConv?.studyMode === "exam-explain";
  const strictGrounding = activeConv?.strictGrounding !== false;

  const handleQuickExportDoc = async (
    doc: DocumentRecord,
    mode: "download" | "copy"
  ) => {
    const chunks = await listChunksForDocuments([doc.id]);
    const units = reconstructUnitsFromChunks(chunks);
    const fullText = units.map((u) => u.text).join("\n\n");
    if (!fullText.trim()) return;

    if (mode === "download") {
      const blob = new Blob([fullText], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const baseName = doc.name.replace(/\.[^.]+$/, "");
      a.href = url;
      a.download = `${baseName}-full-text.txt`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    try {
      await navigator.clipboard.writeText(fullText);
      setQuickCopiedDocId(doc.id);
      setTimeout(() => setQuickCopiedDocId(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const openSyllabusDrawer = (tab: "syllabus" | "extract" = "syllabus") => {
    setSyllabusTab(tab);
    setSyllabusOpen(true);
  };

  const activeKeyCount = useMemo(
    () => keys.filter((k) => k.enabled).length,
    [keys]
  );

  const inputTokenCount = useMemo(() => estimateTokens(input), [input]);

  const configuredProviders = useMemo(() => {
    const activeSet = new Set(
      keys.filter((k) => k.enabled).map((k) => k.provider)
    );
    const hasChecked = Object.keys(workingProviders).length > 0;
    return PROVIDER_ORDER.filter((p) => {
      if (!activeSet.has(p)) return false;
      return hasChecked ? workingProviders[p] === true : true;
    });
  }, [keys, workingProviders]);

  const selectedRouteValue =
    preferredProvider === "auto"
      ? "auto"
      : `${preferredProvider}::${preferredModel}`;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError("");
    const ok = await unlockVaultWithPassphrase(unlockPassphrase);
    if (!ok) {
      setUnlockError("Incorrect passphrase. Try again.");
      return;
    }
    setUnlockPassphrase("");
    const status = await getVaultStatus();
    setVaultStatus(status);
    if (status.unlocked) {
      void refreshConfiguredModels(false);
    }
  };

  const handleNewChat = async () => {
    const conv = await createConversation({
      preferredProvider,
      preferredModel: preferredModel || undefined,
    });
    setConversations((prev) => [conv, ...prev]);
    setActiveConversationId(conv.id);
    setMessages([]);
    setSidebarOpen(false);
  };

  const handleDeleteChat = async (id: string) => {
    await deleteConversation(id);
    const remaining = conversations.filter((c) => c.id !== id);
    if (remaining.length === 0) {
      const fresh = await createConversation();
      setConversations([fresh]);
      setActiveConversationId(fresh.id);
      setMessages([]);
    } else {
      setConversations(remaining);
      if (activeConversationId === id) {
        setActiveConversationId(remaining[0].id);
      }
    }
  };

  const handleRouteChange = async (
    nextProvider: "auto" | ProviderId,
    nextModel: string
  ) => {
    setPreferredProvider(nextProvider);
    setPreferredModel(nextModel);
    if (activeConversationId) {
      await updateConversation(activeConversationId, {
        preferredProvider: nextProvider,
        preferredModel: nextModel || undefined,
      });
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversationId
            ? {
                ...c,
                preferredProvider: nextProvider,
                preferredModel: nextModel || undefined,
              }
            : c
        )
      );
    }
  };

  const handleToggleExamMode = async () => {
    if (!activeConversationId || !activeConv) return;
    const nextMode = examMode ? "chat" : "exam-explain";
    await updateConversation(activeConversationId, { studyMode: nextMode });
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, studyMode: nextMode } : c
      )
    );
  };

  const handleToggleStrictGrounding = async () => {
    if (!activeConversationId || !activeConv) return;
    const nextStrict = !strictGrounding;
    await updateConversation(activeConversationId, { strictGrounding: nextStrict });
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, strictGrounding: nextStrict } : c
      )
    );
  };

  const handleToggleAttachDoc = async (docId: string) => {
    if (!activeConversationId || !activeConv) return;
    const currentIds = activeConv.documentIds ?? [];
    const nextIds = currentIds.includes(docId)
      ? currentIds.filter((id) => id !== docId)
      : [...currentIds, docId];
    await updateConversation(activeConversationId, { documentIds: nextIds });
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, documentIds: nextIds } : c
      )
    );
  };

  const handleDeleteDoc = async (docId: string) => {
    await deleteDocument(docId);
    setAllDocuments((prev) => prev.filter((d) => d.id !== docId));
    setConversations((prev) =>
      prev.map((c) => ({
        ...c,
        documentIds: (c.documentIds ?? []).filter((id) => id !== docId),
      }))
    );
  };

  const markUnitsCovered = async (docId: string, unitNumbers: number[]) => {
    if (!activeConversationId || !activeConv || unitNumbers.length === 0) return;
    const prevMap = activeConv.coveredUnits ?? {};
    const merged = Array.from(
      new Set([...(prevMap[docId] ?? []), ...unitNumbers])
    ).sort((a, b) => a - b);
    const nextCovered = { ...prevMap, [docId]: merged };
    await updateConversation(activeConversationId, { coveredUnits: nextCovered });
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, coveredUnits: nextCovered } : c
      )
    );
  };

  const handleToggleUnitCovered = async (docId: string, unitNumber: number) => {
    if (!activeConversationId || !activeConv) return;
    const prevMap = activeConv.coveredUnits ?? {};
    const currentList = prevMap[docId] ?? [];
    const nextList = currentList.includes(unitNumber)
      ? currentList.filter((n) => n !== unitNumber)
      : [...currentList, unitNumber].sort((a, b) => a - b);
    const nextCovered = { ...prevMap, [docId]: nextList };
    await updateConversation(activeConversationId, { coveredUnits: nextCovered });
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, coveredUnits: nextCovered } : c
      )
    );
  };

  const GUEST_MAX_FILES = 2;

  const handleUploadFiles = async (fileList: FileList) => {
    setUploadError(null);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (activeKeyCount === 0 && allDocuments.length + files.length > GUEST_MAX_FILES) {
      setUploadError(
        `Guest mode allows up to ${GUEST_MAX_FILES} files total so the shared free API key stays fast for everyone. Add your own free API key in Key Manager for unlimited files.`
      );
      setKeyModalOpen(true);
      return;
    }

    for (const file of files) {
      try {
        setUploadingState({
          active: true,
          stage: `Parsing ${file.name}...`,
          progressPct: 12,
        });
        const parsed = await parseDocumentFile(file, (stage, pct) => {
          setUploadingState({ active: true, stage, progressPct: pct });
        });
        const { document, chunks } = buildDocumentAndChunks({
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          parsed,
          embeddingModel: EMBEDDING_MODEL_ID,
        });

        await saveDocumentWithChunks(document, chunks);
        sessionFilesRef.current.set(document.id, file);
        setAllDocuments((prev) => [document, ...prev]);

        if (activeConversationId) {
          const currentIds =
            conversationsRef.current.find((c) => c.id === activeConversationId)
              ?.documentIds ?? [];
          if (!currentIds.includes(document.id)) {
            const nextIds = [...currentIds, document.id];
            await updateConversation(activeConversationId, {
              documentIds: nextIds,
            });
            setConversations((prev) =>
              prev.map((c) =>
                c.id === activeConversationId ? { ...c, documentIds: nextIds } : c
              )
            );
          }
        }

        // Index embeddings in Web Worker (falls back cleanly to BM25 if unavailable)
        setUploadingState({
          active: true,
          stage: `Indexing ${chunks.length} chunks in browser...`,
          progressPct: 35,
        });

        const vectors = await embedTextsInWorker(
          chunks.map((c) => c.text),
          (completed, total, stage) => {
            const pct = 35 + Math.round((completed / Math.max(1, total)) * 65);
            setUploadingState({ active: true, stage, progressPct: pct });
          }
        );

        const vecMap = new Map<string, number[]>();
        if (vectors && vectors.length === chunks.length) {
          chunks.forEach((ch, idx) => vecMap.set(ch.id, vectors[idx]));
        }
        const finalStatus =
          vecMap.size > 0 ? "ready" : "bm25-fallback";
        await updateDocumentEmbeddings(document.id, finalStatus, vecMap);
        setAllDocuments((prev) =>
          prev.map((d) =>
            d.id === document.id ? { ...d, embeddingStatus: finalStatus } : d
          )
        );
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : `Failed to process ${file.name}`
        );
      }
    }

    setUploadingState({ active: false, stage: "", progressPct: 0 });
  };

  const handleAttachImages = async (files: File[]) => {
    setUploadError(null);
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;
    const room = Math.max(0, 3 - pendingImages.length);
    if (room === 0) {
      setUploadError("You can attach up to 3 images per message.");
      return;
    }
    try {
      const converted = await Promise.all(
        imageFiles.slice(0, room).map((f) => compressImageToDataUrl(f))
      );
      setPendingImages((prev) => [...prev, ...converted]);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to load image."
      );
    }
  };

  const handleExtractPendingImagesOcr = async () => {
    if (pendingImages.length === 0 || extractingOcr) return;
    setExtractingOcr(true);
    setUploadError(null);
    try {
      const blocks: string[] = [];
      for (let i = 0; i < pendingImages.length; i += 1) {
        const text = await ocrImageSource(pendingImages[i]);
        if (text) {
          blocks.push(
            pendingImages.length > 1 ? `[Image ${i + 1} OCR]\n${text}` : text
          );
        }
      }
      if (blocks.length === 0) {
        setUploadError(
          "No readable text found by local OCR. Send the image directly so Vision AI (Gemini/OpenRouter) can read diagrams."
        );
      } else {
        const ocrJoined = blocks.join("\n\n");
        setInput((prev) =>
          prev.trim() ? `${prev.trim()}\n\n${ocrJoined}` : ocrJoined
        );
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Local OCR failed.");
    } finally {
      setExtractingOcr(false);
    }
  };

  const executePrompt = async (params: {
    promptText: string;
    images?: string[];
    clearInput?: boolean;
    forceExamMode?: boolean;
    explicitRange?: {
      doc: DocumentRecord;
      unitNumbers: number[];
    };
  }) => {
    const rawImages = params.images ?? [];
    const promptText =
      params.promptText.trim() ||
      (rawImages.length > 0
        ? "Extract and explain all content, formulas, and key points from this image clearly."
        : "");
    if (!promptText || isStreaming || !activeConversationId) return;

    const useGuestDemo =
      activeKeyCount === 0 &&
      demoInfo.enabled &&
      demoInfo.remaining > 0 &&
      rawImages.length === 0 &&
      attachedDocuments.length <= GUEST_MAX_FILES;

    if (activeKeyCount === 0 && !useGuestDemo) {
      setKeyModalOpen(true);
      return;
    }

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId: activeConversationId,
      role: "user",
      content: promptText,
      ...(rawImages.length > 0 ? { images: rawImages } : {}),
      tokenCount: estimateTokens(promptText),
      createdAt: Date.now(),
    };

    const assistantId = crypto.randomUUID();
    const placeholderAssistant: ChatMessage = {
      id: assistantId,
      conversationId: activeConversationId,
      role: "assistant",
      content: "",
      tokenCount: 0,
      createdAt: Date.now() + 1,
    };

    const priorHistory = messages
      .filter((m) => !m.error && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.images?.length ? { images: m.images } : {}),
      }));

    if (params.clearInput) {
      setInput("");
      setPendingImages([]);
    }
    setMessages((prev) => [...prev, userMsg, placeholderAssistant]);
    setIsStreaming(true);
    setActiveRouteLabel("Searching attached study material...");

    await saveMessage(userMsg);
    if (messages.length === 0) {
      const newTitle = promptText.replace(/\s+/g, " ").slice(0, 48);
      await updateConversation(activeConversationId, { title: newTitle });
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversationId
            ? { ...c, title: newTitle, updatedAt: Date.now() }
            : c
        )
      );
    }

    let systemPrompt = "";
    let citations: CitationRef[] = [];
    let retrievedChunks: DocumentChunk[] = [];

    if (params.explicitRange) {
      const chunks = await listChunksForDocuments([params.explicitRange.doc.id]);
      const rangeCtx = buildUnitRangeContext({
        document: params.explicitRange.doc,
        chunks,
        unitNumbers: params.explicitRange.unitNumbers,
      });
      citations = rangeCtx.citations;
      retrievedChunks = rangeCtx.selectedChunks;
      if (rangeCtx.contextBlock) {
        systemPrompt = buildGroundedChatSystemPrompt({
          documents: [params.explicitRange.doc],
          contextBlock: rangeCtx.contextBlock,
          examMode: true,
          strictOnly: strictGrounding,
        });
      }
    } else if (attachedDocuments.length > 0) {
      const chunks = await listChunksForDocuments(
        attachedDocuments.map((d) => d.id)
      );
      const hasVectors = attachedDocuments.some(
        (d) => d.embeddingStatus === "ready"
      );
      const queryVec = hasVectors
        ? await embedQueryInWorker(promptText, 4_000)
        : null;
      const docsById = new Map(attachedDocuments.map((d) => [d.id, d]));
      const retrieved = retrieveRelevantChunks({
        query: promptText,
        chunks,
        docsById,
        queryEmbedding: queryVec,
        topK: 8,
        maxTokens: 3_600,
      });
      citations = retrieved.citations;
      retrievedChunks = retrieved.selectedChunks;
      if (retrieved.contextBlock) {
        systemPrompt = buildGroundedChatSystemPrompt({
          documents: attachedDocuments,
          contextBlock: retrieved.contextBlock,
          examMode: params.forceExamMode ?? examMode,
          strictOnly: strictGrounding,
        });
      }
    }

    let effectivePromptForModel = promptText;
    if (rawImages.length > 0) {
      const hasAnyVisionKey = configuredProviders.some((pid) => {
        const list = modelsByProvider[pid] ?? getProviderConfig(pid).defaultModels;
        return list.some(
          (m) => m.supportsVision || isVisionCapableModel(pid, m.id)
        );
      });
      const explicitNonVision =
        preferredProvider !== "auto" &&
        preferredModel &&
        !isVisionCapableModel(preferredProvider, preferredModel);

      // If no vision key or user pinned a text-only model, run local Tesseract OCR as automatic context
      if (!hasAnyVisionKey || explicitNonVision) {
        setActiveRouteLabel("Running local OCR on attached image...");
        const ocrTexts: string[] = [];
        for (const img of rawImages) {
          try {
            const t = await ocrImageSource(img);
            if (t) ocrTexts.push(t);
          } catch {
            // Skip unreadable image
          }
        }
        if (ocrTexts.length > 0) {
          effectivePromptForModel = `${promptText}\n\n[Extracted Image Text via Local OCR]:\n${ocrTexts.join("\n\n")}`;
        }
      }
    }

    const isGrounded = Boolean(systemPrompt);
    const temperature = isGrounded ? (strictGrounding ? 0.15 : 0.35) : 0.5;
    setActiveRouteLabel("Selecting route...");

    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = "";
    let accumulatedThinking = "";

    const upsertAssistant = (nextMsg: ChatMessage) => {
      setMessages((prev) =>
        prev.some((m) => m.id === assistantId)
          ? prev.map((m) => (m.id === assistantId ? nextMsg : m))
          : [...prev, nextMsg]
      );
    };

    try {
      const result: StreamChatResult = useGuestDemo
        ? await (async (): Promise<StreamChatResult> => {
            const demoStart = performance.now();
            setActiveRouteLabel(
              `Guest Trial: ${demoInfo.provider ?? "demo"} / ${demoInfo.model ?? "free"}...`
            );
            const demoMessages = [
              ...(systemPrompt
                ? [{ role: "system" as const, content: systemPrompt.slice(0, 18_000) }]
                : []),
              ...priorHistory.slice(-4).map((m) => ({
                role: m.role,
                content: m.content.slice(0, 3_500),
              })),
              { role: "user" as const, content: effectivePromptForModel.slice(0, 3_500) },
            ];
            const res = await fetch("/api/demo", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ messages: demoMessages }),
              signal: controller.signal,
            });
            const remainingHdr = res.headers.get("X-Demo-Remaining");
            if (remainingHdr !== null && !Number.isNaN(Number(remainingHdr))) {
              setDemoInfo((prev) => ({ ...prev, remaining: Number(remainingHdr) }));
            }
            if (!res.ok) {
              const errJson = (await res.json().catch(() => ({}))) as { error?: string };
              if (res.status === 429) {
                setDemoInfo((prev) => ({ ...prev, remaining: 0 }));
              }
              throw new Error(
                errJson.error ??
                  "Guest trial limit reached. Add your own free API key in Key Manager (20s)."
              );
            }
            if (!res.body) {
              throw new Error("Empty response stream from guest demo.");
            }

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const frames = buffer.split("\n\n");
              buffer = frames.pop() ?? "";
              for (const frame of frames) {
                let evType = "message";
                const dataLines: string[] = [];
                for (const line of frame.split("\n")) {
                  if (line.startsWith("event:")) evType = line.slice(6).trim();
                  else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
                }
                if (dataLines.length === 0) continue;
                const rawData = dataLines.join("\n");
                if (evType === "delta") {
                  const parsed = JSON.parse(rawData) as { text: string };
                  if (parsed.text) {
                    accumulated += parsed.text;
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === assistantId ? { ...m, content: accumulated } : m
                      )
                    );
                  }
                } else if (evType === "error") {
                  const parsed = JSON.parse(rawData) as { message?: string };
                  throw new Error(parsed.message ?? "Guest demo interrupted.");
                }
              }
            }
            return {
              text: accumulated,
              answeredBy: {
                provider: demoInfo.provider ?? "gemini",
                model: demoInfo.model ?? "guest-trial",
                keyId: "guest-demo",
                keyLabel: "Guest Trial",
                latencyMs: Math.round(performance.now() - demoStart),
                failovers: 0,
                attempts: [],
              },
            };
          })()
        : await runRoutedChatStream({
            preferredProvider,
            preferredModel: preferredModel || undefined,
            systemPrompt,
            pinnedFacts: activeConv?.pinnedFacts ?? [],
            rollingSummary: activeConv?.rollingSummary,
            history: [
              ...priorHistory,
              {
                role: "user",
                content: effectivePromptForModel,
                ...(rawImages.length > 0 ? { images: rawImages } : {}),
              },
            ],
            temperature,
            signal: controller.signal,
            onAttempt: (info) => {
              setActiveRouteLabel(
                info.attemptNumber > 1
                  ? `Failover #${info.attemptNumber}: ${info.provider} / ${info.model}`
                  : `${qualityMode ? "Pass 1/2 Draft" : "Connecting"}: ${info.provider} / ${info.model}...`
              );
            },
            onThinking: (chunk) => {
              accumulatedThinking += chunk;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, thinking: accumulatedThinking } : m
                )
              );
            },
            onDelta: (chunk) => {
              accumulated += chunk;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: accumulated } : m
                )
              );
            },
          });

      let finalResult = result;

      // Optional 2-Pass Quality Critique: checks grounding/completeness and refines
      if (qualityMode && !controller.signal.aborted) {
        let refined = "";
        try {
          setActiveRouteLabel("Pass 2/2: Critiquing & polishing answer...");
          const critiquePrompt = `Review the draft answer below against the user's question and any provided source excerpts. Fix any missing key points, inaccuracies, or unsupported outside claims, and output ONLY the improved final answer (keep all valid [Slide X]/[Page Y] citations and Mermaid diagrams if helpful).\n\nUSER QUESTION:\n${promptText}\n\nDRAFT ANSWER:\n${result.text}`;

          const pass2 = await runRoutedChatStream({
            preferredProvider,
            preferredModel: preferredModel || undefined,
            systemPrompt,
            pinnedFacts: activeConv?.pinnedFacts ?? [],
            rollingSummary: activeConv?.rollingSummary,
            history: [{ role: "user", content: critiquePrompt }],
            temperature,
            signal: controller.signal,
            onAttempt: (info) => {
              setActiveRouteLabel(
                `Pass 2/2 Refine: ${info.provider} / ${info.model}...`
              );
            },
            onDelta: (chunk) => {
              refined += chunk;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: refined } : m
                )
              );
            },
          });
          if (pass2.text.trim()) {
            finalResult = pass2;
          }
        } catch {
          // Keep Pass 1 draft intact if Pass 2 hits rate limits or aborts
          upsertAssistant({
            ...placeholderAssistant,
            content: result.text,
            ...(result.thinking ? { thinking: result.thinking } : {}),
          });
        }
      }

      const verification =
        citations.length > 0
          ? verifyCitationsAgainstChunks(
              finalResult.text,
              citations,
              retrievedChunks
            )
          : { verifiedCitations: [], unverifiedCount: 0, hallucinatedRefs: [] };

      const finalAssistant: ChatMessage = {
        ...placeholderAssistant,
        content: finalResult.text,
        ...(finalResult.thinking ? { thinking: finalResult.thinking } : {}),
        ...(verification.verifiedCitations.length > 0
          ? { citations: verification.verifiedCitations }
          : {}),
        ...(verification.unverifiedCount > 0
          ? { unverifiedCitationsCount: verification.unverifiedCount }
          : {}),
        ...(verification.hallucinatedRefs.length > 0
          ? { hallucinatedRefs: verification.hallucinatedRefs }
          : {}),
        groundedOnly: isGrounded && strictGrounding,
        tokenCount: estimateTokens(finalResult.text),
        answeredBy: finalResult.answeredBy,
      };
      upsertAssistant(finalAssistant);
      await saveMessage(finalAssistant);

      if (params.explicitRange) {
        await markUnitsCovered(
          params.explicitRange.doc.id,
          params.explicitRange.unitNumbers
        );
      } else {
        await updateConversation(activeConversationId, { updatedAt: Date.now() });
      }
    } catch (err) {
      const isAbort = controller.signal.aborted;
      const errMsg = isAbort
        ? "Generation stopped by user."
        : err instanceof Error
          ? err.message
          : "Request failed.";

      const failedAssistant: ChatMessage = {
        ...placeholderAssistant,
        content: accumulated,
        ...(accumulatedThinking ? { thinking: accumulatedThinking } : {}),
        ...(citations.length > 0 ? { citations } : {}),
        groundedOnly: isGrounded && strictGrounding,
        tokenCount: estimateTokens(accumulated),
        error: errMsg,
      };
      upsertAssistant(failedAssistant);
      await saveMessage(failedAssistant);
    } finally {
      setIsStreaming(false);
      setActiveRouteLabel(null);
      abortRef.current = null;
      const updatedKeys = await listKeyRecords();
      setKeys(updatedKeys);
    }
  };

  const handleSend = () =>
    executePrompt({
      promptText: input,
      images: pendingImages,
      clearInput: true,
    });

  const handleRetryMessage = async (assistantMsg: ChatMessage) => {
    if (isStreaming) return;
    const idx = messages.findIndex((m) => m.id === assistantMsg.id);
    if (idx <= 0) return;
    for (let i = idx - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") {
        await executePrompt({
          promptText: messages[i].content,
          images: messages[i].images,
        });
        return;
      }
    }
  };

  const handleStudyRange = async (
    doc: DocumentRecord,
    unitNumbers: number[],
    mode: "exam" | "visual-note"
  ) => {
    const label =
      doc.unitType === "slide"
        ? "Slides"
        : doc.unitType === "page"
          ? "Pages"
          : "Sections";
    const rangeStr =
      unitNumbers.length === 1
        ? `${label.slice(0, -1)} ${unitNumbers[0]}`
        : `${label} ${unitNumbers[0]}–${unitNumbers[unitNumbers.length - 1]}`;

    const promptText =
      mode === "visual-note"
        ? `Create a clear, exam-focused Visual Study Note (Mermaid flowchart or mind-map diagram + bullet cheat-sheet) covering ${rangeStr} of "${doc.name}". Cite exact slide/page numbers.`
        : `Teach me ${rangeStr} of "${doc.name}" strictly from an exam point of view (concept explanation, exam key points/formulas, visual diagram note, and practice quiz).`;

    await executePrompt({
      promptText,
      forceExamMode: true,
      explicitRange: { doc, unitNumbers },
    });
  };

  if (booting) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#08090a] text-[#8a8f98]">
        <div className="flex items-center gap-2.5 text-sm">
          <Sparkles className="h-4 w-4 animate-pulse text-[#c97856]" />
          <span>Initializing encrypted browser vault...</span>
        </div>
      </div>
    );
  }

  if (vaultStatus.mode === "passphrase" && !vaultStatus.unlocked) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#08090a] p-4">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-sm space-y-4 rounded-2xl border border-white/[0.09] bg-[#0d0e11] p-6"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#d4a756]/25 bg-[#d4a756]/10 text-[#d4a756]">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-[#f7f8f8]">
                Unlock Key Vault
              </h1>
              <p className="text-xs text-[#8a8f98]">
                Enter your master passphrase to decrypt local keys.
              </p>
            </div>
          </div>

          <input
            type="password"
            value={unlockPassphrase}
            onChange={(e) => setUnlockPassphrase(e.target.value)}
            placeholder="Master passphrase"
            autoFocus
            className="w-full rounded-xl border border-white/[0.1] bg-[#08090a] px-3.5 py-2.5 text-sm text-[#f7f8f8] placeholder:text-[#5e646e] focus:border-white/30 focus:outline-none"
          />

          {unlockError && (
            <p className="text-xs text-[#d47a7a]">{unlockError}</p>
          )}

          <button
            type="submit"
            className="w-full rounded-xl bg-[#f7f8f8] py-2.5 text-sm font-medium text-[#08090a] transition hover:bg-white"
          >
            Unlock Vault
          </button>
        </form>
      </div>
    );
  }

  const handleWorkspaceDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleWorkspaceDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleWorkspaceDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleWorkspaceDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.files?.length) {
      dragCounterRef.current = 0;
      setIsDraggingFiles(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);

    const dropped = Array.from(e.dataTransfer.files);
    const images = dropped.filter((f) =>
      ["image/png", "image/jpeg", "image/webp"].includes(f.type)
    );
    const docs = dropped.filter(
      (f) => !["image/png", "image/jpeg", "image/webp"].includes(f.type)
    );

    const summary =
      dropped.length === 1 ? dropped[0].name : `${dropped.length} files`;
    setDropSuccessName(summary);

    if (images.length > 0) {
      void handleAttachImages(images);
    }
    if (docs.length > 0) {
      const dt = new DataTransfer();
      docs.forEach((d) => dt.items.add(d));
      void handleUploadFiles(dt.files);
    }
  };

  return (
    <div
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
      className="relative flex h-dvh w-full overflow-hidden bg-[#08090a] text-[#f7f8f8]"
    >
      {/* GSAP Full-Screen Drag & Drop Overlay */}
      {isDraggingFiles && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#08090a]/85 backdrop-blur-md">
          <div
            ref={dropOverlayRef}
            className="relative flex max-w-md flex-col items-center rounded-2xl border border-white/[0.16] bg-[#111215] px-10 py-9 text-center"
          >
            <div className="relative mb-5 flex h-16 w-16 items-center justify-center">
              <div
                ref={dropRingRef}
                className="absolute inset-0 rounded-full border border-[#c97856]/50 bg-[#c97856]/10"
              />
              <div className="relative flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.12] bg-[#17181c] text-[#f7f8f8]">
                <UploadCloud className="h-6 w-6 text-[#c97856]" />
              </div>
            </div>
            <h2 className="text-base font-semibold tracking-tight text-[#f7f8f8]">
              Drop to index into Study Deck
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#8a8f98]">
              Parsed, OCR&apos;d, and embedded locally in your browser — zero
              upload cost.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5 font-mono text-[10px] text-[#a3a8b3]">
              {["PPTX", "PDF", "DOCX", "TXT", "PNG / JPG"].map((ext) => (
                <span
                  key={ext}
                  className="rounded border border-white/[0.09] bg-[#16171b] px-2 py-0.5"
                >
                  {ext}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* GSAP Drop Confirmation Toast */}
      {dropSuccessName && (
        <div
          ref={dropToastRef}
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-[#7fa68c]/40 bg-[#121316] px-3.5 py-2 text-xs font-medium text-[#a8c9b2]"
        >
          Added <span className="text-[#f7f8f8]">{dropSuccessName}</span>
        </div>
      )}
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
        />
      )}

      {/* Left Sidebar Rail (Linear-inspired) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-white/[0.07] bg-[#0d0e11] transition-transform duration-200 md:static md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-11 items-center justify-between border-b border-white/[0.06] px-3.5">
          <Link href="/" className="flex items-center gap-2 transition hover:opacity-85">
            <span className="flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.1] bg-[#141518] text-[#f7f8f8]">
              <Zap className="h-3.5 w-3.5" />
            </span>
            <span className="text-[13px] font-semibold tracking-tight text-[#f7f8f8]">
              Keydeck
            </span>
          </Link>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleNewChat}
              className="flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.09] bg-[#141518] text-[#a3a8b3] transition hover:border-white/[0.18] hover:text-[#f7f8f8]"
              title="New conversation"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-md p-1 text-[#8a8f98] hover:bg-white/[0.06] hover:text-[#f7f8f8] md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
          {/* Attached Study Files */}
          {attachedDocuments.length > 0 && (
            <div className="space-y-1">
              <div className="px-2 text-[10px] font-medium uppercase tracking-wider text-[#5e646e]">
                Study Files
              </div>
              {attachedDocuments.map((doc) => {
                const covered = (activeConv?.coveredUnits?.[doc.id] ?? []).length;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => openSyllabusDrawer("syllabus")}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-white/[0.06] bg-white/[0.04] px-2.5 py-1.5 text-left text-xs text-[#f7f8f8] transition hover:border-white/[0.14]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#c97856]" />
                      <span className="truncate">{doc.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#8a8f98]">
                      {covered}/{doc.unitCount}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Conversation History */}
          <div className="space-y-0.5">
            <div className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-[#5e646e]">
              History
            </div>
            {conversations.map((conv) => {
              const active = conv.id === activeConversationId;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] transition ${
                    active
                      ? "border border-white/[0.08] bg-white/[0.06] text-[#f7f8f8]"
                      : "border border-transparent text-[#8a8f98] hover:bg-white/[0.03] hover:text-[#d6d9df]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveConversationId(conv.id);
                      setSidebarOpen(false);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#5e646e]" />
                    <span className="truncate">{conv.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteChat(conv.id)}
                    className="ml-1 rounded p-0.5 text-[#5e646e] opacity-0 transition hover:bg-white/[0.08] hover:text-[#d47a7a] group-hover:opacity-100"
                    title="Delete chat"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom Key Vault Trigger */}
        <div className="border-t border-white/[0.06] p-2.5">
          <button
            type="button"
            onClick={() => setKeyModalOpen(true)}
            className="flex w-full items-center justify-between rounded-lg border border-white/[0.08] bg-[#121316] px-2.5 py-2 text-left transition hover:border-white/[0.16] hover:bg-[#17181c]"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] bg-[#0d0e11]">
                <KeyRound
                  className={`h-3.5 w-3.5 ${
                    activeKeyCount > 0 ? "text-[#7fa68c]" : "text-[#d4a756]"
                  }`}
                />
              </div>
              <div>
                <div className="text-xs font-medium text-[#f7f8f8]">
                  Key Manager
                </div>
                <div className="text-[11px] tabular-nums text-[#696f7a]">
                  {activeKeyCount > 0
                    ? `${activeKeyCount} active key${activeKeyCount === 1 ? "" : "s"}`
                    : "Add free API keys"}
                </div>
              </div>
            </div>
            <Shield className="h-3.5 w-3.5 text-[#5e646e]" />
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <main className="flex min-w-0 flex-1 flex-col bg-[#08090a]">
        {/* Row 1: Breadcrumb Header */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-md p-1 text-[#8a8f98] hover:bg-white/[0.06] hover:text-[#f7f8f8] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="hidden text-[#5e646e] sm:inline">Workspace</span>
            <span className="hidden text-[#5e646e] sm:inline">›</span>
            <span className="truncate font-medium text-[#f7f8f8]">
              {activeConv?.title || "New Chat"}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {activeRouteLabel && (
              <span className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#121316] px-2 py-1 text-[11px] text-[#b4b9c2] lg:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-[#c97856]" />
                {activeRouteLabel}
              </span>
            )}
            <button
              type="button"
              onClick={() => openSyllabusDrawer("syllabus")}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#121316] px-2.5 py-1 text-[11.5px] font-medium text-[#d6d9df] transition hover:border-white/[0.18] hover:text-[#f7f8f8]"
              title="Upload PPT/PDF, view Syllabus Map, or extract text"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#c97856]" />
              <span>Study Deck</span>
              {attachedDocuments.length > 0 && (
                <span className="rounded bg-white/[0.09] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#f7f8f8]">
                  {attachedDocuments.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setKeyModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#121316] px-2.5 py-1 text-[11.5px] font-medium text-[#d6d9df] transition hover:border-white/[0.18] hover:text-[#f7f8f8]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#8a8f98]" />
              <span className="hidden sm:inline">Keys</span>
              <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#d6d9df]">
                {activeKeyCount}
              </span>
            </button>
          </div>
        </header>

        {/* Row 2: Segmented Controls Strip (Modeled after Reference Image 1) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#090a0c] px-3 py-1.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {attachedDocuments.length > 0 && (
              <button
                type="button"
                onClick={() => void handleToggleStrictGrounding()}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                  strictGrounding
                    ? "border-[#7fa68c]/40 bg-[#7fa68c]/12 text-[#a8c9b2]"
                    : "border-white/[0.08] bg-[#121316] text-[#8a8f98] hover:border-white/[0.15] hover:text-[#f7f8f8]"
                }`}
                title="When ON: answers come strictly from your uploaded PPT/PDF only"
              >
                <ShieldCheck className="h-3 w-3" />
                <span>PPT-Only: {strictGrounding ? "ON" : "OFF"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleToggleExamMode()}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                examMode
                  ? "border-white/[0.16] bg-white/[0.08] text-[#f7f8f8]"
                  : "border-white/[0.07] bg-transparent text-[#8a8f98] hover:border-white/[0.14] hover:text-[#f7f8f8]"
              }`}
              title="Format answers for exams (key points, quiz, visual diagram)"
            >
              <GraduationCap className="h-3 w-3 text-[#c97856]" />
              <span>Exam POV</span>
            </button>

            <button
              type="button"
              onClick={() => setQualityMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                qualityMode
                  ? "border-white/[0.16] bg-white/[0.08] text-[#f7f8f8]"
                  : "border-white/[0.07] bg-transparent text-[#8a8f98] hover:border-white/[0.14] hover:text-[#f7f8f8]"
              }`}
              title="2-Pass Self-Critique: Draft -> Refine (uses 2 calls)"
            >
              <CheckCheck className="h-3 w-3 text-[#c97856]" />
              <span>Quality 2x</span>
            </button>

            <button
              type="button"
              onClick={() => setMemoryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-transparent px-2.5 py-1 text-[11px] font-medium text-[#8a8f98] transition hover:border-white/[0.14] hover:text-[#f7f8f8]"
              title="Pinned Facts & Rolling Chat Summary"
            >
              <Brain className="h-3 w-3 text-[#c97856]" />
              <span>Memory</span>
              {((activeConv?.pinnedFacts?.length ?? 0) > 0 ||
                Boolean(activeConv?.rollingSummary)) && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#c97856]" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {attachedDocuments.map((doc) => {
              const covered = (activeConv?.coveredUnits?.[doc.id] ?? []).length;
              const remaining = doc.syllabus
                .filter(
                  (u) => !(activeConv?.coveredUnits?.[doc.id] ?? []).includes(u.unitNumber)
                )
                .slice(0, 5)
                .map((u) => u.unitNumber);

              return (
                <div
                  key={doc.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#121316] px-2 py-0.5 text-[11px] text-[#d6d9df]"
                >
                  <button
                    type="button"
                    onClick={() => openSyllabusDrawer("syllabus")}
                    className="flex items-center gap-1.5 hover:text-white"
                  >
                    <span className="max-w-[120px] truncate">{doc.name}</span>
                    <span className="font-mono text-[10px] tabular-nums text-[#696f7a]">
                      {covered}/{doc.unitCount}
                    </span>
                  </button>
                  {remaining.length > 0 && (
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => void handleStudyRange(doc, remaining, "exam")}
                      className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-[#f7f8f8] transition hover:bg-white/[0.15] disabled:opacity-40"
                    >
                      Study Next {remaining.length}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleQuickExportDoc(doc, "download")}
                    className="inline-flex items-center gap-1 rounded bg-[#f7f8f8] px-2 py-0.5 text-[10px] font-medium text-[#08090a] transition hover:bg-white"
                    title="Download entire file as one clean .txt file"
                  >
                    <Download className="h-2.5 w-2.5" />
                    .txt
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickExportDoc(doc, "copy")}
                    className="inline-flex items-center gap-1 rounded border border-white/[0.09] px-1.5 py-0.5 text-[10px] text-[#d6d9df] transition hover:border-white/[0.2] hover:text-white"
                    title="Copy entire extracted text to clipboard"
                  >
                    {quickCopiedDocId === doc.id ? (
                      <>
                        <Check className="h-2.5 w-2.5 text-[#7fa68c]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-2.5 w-2.5" />
                        Copy All
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openSyllabusDrawer("extract")}
                    className="rounded border border-white/[0.09] px-1.5 py-0.5 text-[10px] text-[#8a8f98] transition hover:border-white/[0.2] hover:text-[#f7f8f8]"
                    title="Split in 3.5k/6.5k parts or run AI Vision on slide images"
                  >
                    Split / Vision
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-5 py-8 text-center">
              {attachedDocuments.length > 0 ? (
                <div className="w-full space-y-5 rounded-2xl border border-white/[0.09] bg-[#0d0e11] p-5 text-left sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.09] bg-[#141518] text-[#c97856]">
                        <BookOpen className="h-4 w-4" />
                      </div>
                      <div>
                        <h2 className="text-sm font-semibold text-[#f7f8f8]">
                          {attachedDocuments[0].name}
                          {attachedDocuments.length > 1
                            ? ` +${attachedDocuments.length - 1} more`
                            : ""}
                        </h2>
                        <p className="mt-0.5 text-xs text-[#8a8f98]">
                          {attachedDocuments[0].unitCount}{" "}
                          {attachedDocuments[0].unitType}s indexed ·{" "}
                          <span
                            className={
                              strictGrounding ? "text-[#95b6a0]" : "text-[#8a8f98]"
                            }
                          >
                            {strictGrounding
                              ? "PPT-Only Lock ON"
                              : "Standard Grounding"}
                          </span>
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleQuickExportDoc(attachedDocuments[0], "download")
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#f7f8f8] px-3 py-1.5 text-xs font-medium text-[#08090a] transition hover:bg-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Full .txt
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleQuickExportDoc(attachedDocuments[0], "copy")
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#141518] px-3 py-1.5 text-xs font-medium text-[#f7f8f8] transition hover:border-white/[0.22]"
                      >
                        {quickCopiedDocId === attachedDocuments[0].id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#7fa68c]" />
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
                        onClick={() => openSyllabusDrawer("extract")}
                        className="rounded-lg border border-white/[0.1] bg-[#141518] px-3 py-1.5 text-xs font-medium text-[#a3a8b3] transition hover:border-white/[0.2] hover:text-[#f7f8f8]"
                      >
                        Split / AI Vision
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() =>
                        void executePrompt({
                          promptText:
                            "List all topics and slide/page ranges covered in this document in chronological order.",
                        })
                      }
                      className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-[#111215] p-3.5 text-left transition hover:border-white/[0.16]"
                    >
                      <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[#c97856]" />
                      <div>
                        <div className="text-xs font-semibold text-[#f7f8f8]">
                          List All Topics (Syllabus)
                        </div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-[#8a8f98]">
                          Full slide-by-slide index without missing topics
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => {
                        const doc = attachedDocuments[0];
                        const covered = activeConv?.coveredUnits?.[doc.id] ?? [];
                        const next = doc.syllabus
                          .filter((u) => !covered.includes(u.unitNumber))
                          .slice(0, 5)
                          .map((u) => u.unitNumber);
                        if (next.length > 0) {
                          void handleStudyRange(doc, next, "exam");
                        }
                      }}
                      className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-[#111215] p-3.5 text-left transition hover:border-white/[0.16]"
                    >
                      <GraduationCap className="mt-0.5 h-4 w-4 shrink-0 text-[#c97856]" />
                      <div>
                        <div className="text-xs font-semibold text-[#f7f8f8]">
                          Study Next 5 (Exam POV)
                        </div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-[#8a8f98]">
                          Key points, formulas, likely exam questions &amp; quiz
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => {
                        const doc = attachedDocuments[0];
                        const covered = activeConv?.coveredUnits?.[doc.id] ?? [];
                        const next = doc.syllabus
                          .filter((u) => !covered.includes(u.unitNumber))
                          .slice(0, 5)
                          .map((u) => u.unitNumber);
                        if (next.length > 0) {
                          void handleStudyRange(doc, next, "visual-note");
                        }
                      }}
                      className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-[#111215] p-3.5 text-left transition hover:border-white/[0.16]"
                    >
                      <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-[#c97856]" />
                      <div>
                        <div className="text-xs font-semibold text-[#f7f8f8]">
                          Visual Mind-Map Note (PNG)
                        </div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-[#8a8f98]">
                          Generate diagram &amp; download as study PNG image
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => openSyllabusDrawer("extract")}
                      className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-[#111215] p-3.5 text-left transition hover:border-white/[0.16]"
                    >
                      <FileCode2 className="mt-0.5 h-4 w-4 shrink-0 text-[#c97856]" />
                      <div>
                        <div className="text-xs font-semibold text-[#f7f8f8]">
                          Extract &amp; Split Text
                        </div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-[#8a8f98]">
                          Copy clean text in 3.5k/6.5k parts or export .txt
                        </div>
                      </div>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="w-full max-w-lg space-y-6">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.09] bg-[#121316] text-[#c97856]">
                    <Zap className="h-5 w-5" />
                  </div>
                  <div className="space-y-2">
                    <h1 className="text-3xl font-medium tracking-[-0.025em] text-[#f7f8f8] sm:text-4xl">
                      Quiet workspace, your own keys.
                    </h1>
                    <p className="mx-auto max-w-md text-sm leading-relaxed text-[#8a8f98]">
                      Encrypted IndexedDB vault, automatic 429 failover across free
                      providers, and grounded PPT/PDF retrieval with verified
                      citations.
                    </p>
                  </div>

                  {activeKeyCount === 0 ? (
                    <button
                      type="button"
                      onClick={() => setKeyModalOpen(true)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#f7f8f8] px-4 py-2.5 text-sm font-medium text-[#08090a] transition hover:bg-white"
                    >
                      <KeyRound className="h-4 w-4" />
                      Add Your First Free API Key
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => openSyllabusDrawer("syllabus")}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#f7f8f8] px-4 py-2 text-xs font-medium text-[#08090a] transition hover:bg-white"
                      >
                        <Paperclip className="h-3.5 w-3.5" />
                        Upload PPTX / PDF Study File
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setInput(
                            "Explain TCP vs UDP from an exam point of view with a comparison table and mermaid diagram."
                          )
                        }
                        className="rounded-lg border border-white/[0.1] bg-[#121316] px-3.5 py-2 text-xs font-medium text-[#d6d9df] transition hover:border-white/[0.2]"
                      >
                        Try Sample Exam Prompt
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-5 text-[11px] text-[#5e646e]">
                    <div>AES-GCM Browser Vault</div>
                    <div>Zero-Log SSE Proxy</div>
                    <div>Verified Slide Citations</div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-3xl pb-6 pt-2">
              {messages.map((msg, idx) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  isStreaming={isStreaming && idx === messages.length - 1}
                  streamStatus={
                    isStreaming && idx === messages.length - 1
                      ? activeRouteLabel
                      : null
                  }
                  onRetry={
                    msg.role === "assistant" && !isStreaming
                      ? (m) => void handleRetryMessage(m)
                      : undefined
                  }
                />
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Bottom Floating Command Composer (Modeled after Reference Image 1) */}
        <div className="px-3 pb-3 pt-1 sm:px-5 sm:pb-4">
          <div className="mx-auto mb-2 flex max-w-3xl flex-col gap-2">
            {uploadError && (
              <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#d47a7a]/30 bg-[#d47a7a]/10 px-3 py-2 text-xs text-[#e4aaaa]">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 text-[#d47a7a]" />
                  {uploadError}
                </span>
                <button
                  type="button"
                  onClick={() => setUploadError(null)}
                  className="text-[#d47a7a] hover:text-[#f7f8f8]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {uploadingState.active && (
              <div className="flex w-fit items-center gap-2 rounded-md border border-white/[0.09] bg-[#121316] px-2.5 py-1 text-[11px] text-[#d6d9df]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#c97856]" />
                {uploadingState.stage} ({uploadingState.progressPct}%)
              </div>
            )}

            {activeKeyCount === 0 && demoInfo.enabled && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#111215] px-3 py-1.5 text-[11px] text-[#a3a8b3]">
                <span>
                  Guest Trial ·{" "}
                  <span className="font-mono text-[#f7f8f8] tabular-nums">
                    {demoInfo.remaining}/{demoInfo.limit}
                  </span>{" "}
                  free messages left today
                </span>
                <button
                  type="button"
                  onClick={() => setKeyModalOpen(true)}
                  className="font-medium text-[#f7f8f8] underline decoration-white/30 underline-offset-2 hover:decoration-white"
                >
                  Add free key (20s) for unlimited study
                </button>
              </div>
            )}

            {pendingImages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#111215] p-2">
                {pendingImages.map((src, idx) => (
                  <div key={idx} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={src}
                      alt={`Pending ${idx + 1}`}
                      className="h-14 w-14 rounded-lg border border-white/[0.1] object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPendingImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-white/[0.12] bg-[#1a1b1f] text-[#f7f8f8] hover:bg-[#d47a7a] hover:text-[#08090a]"
                      title="Remove image"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={extractingOcr}
                  onClick={() => void handleExtractPendingImagesOcr()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#17181c] px-2.5 py-1.5 text-[11px] font-medium text-[#f7f8f8] transition hover:border-white/[0.2] disabled:opacity-50"
                  title="Extract text locally via Tesseract OCR so even text-only models can read it"
                >
                  <ScanText className="h-3.5 w-3.5 text-[#c97856]" />
                  {extractingOcr ? "Running OCR..." : "Extract Text (OCR)"}
                </button>
              </div>
            )}
          </div>

          <div className="mx-auto max-w-3xl rounded-xl border border-white/[0.11] bg-[#111215] p-2.5 transition focus-within:border-white/[0.22]">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const imageFiles = items
                  .filter((item) => item.type.startsWith("image/"))
                  .map((item) => item.getAsFile())
                  .filter((f): f is File => f !== null);
                if (imageFiles.length > 0) {
                  e.preventDefault();
                  void handleAttachImages(imageFiles);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                activeKeyCount === 0
                  ? demoInfo.enabled && demoInfo.remaining > 0
                    ? "Guest trial active — ask anything, or add a free key (20s) for unlimited PPT/PDF study..."
                    : "Add an API key first to start chatting..."
                  : pendingImages.length > 0
                    ? "Ask about this image (or click Extract Text OCR above)..."
                    : attachedDocuments.length > 0
                      ? "Ask about your attached slides/notes (or paste screenshot)..."
                      : "Ask anything, attach PPTX/PDF, or paste screenshot (Ctrl+V)..."
              }
              className="max-h-40 min-h-[44px] w-full resize-none bg-transparent px-1.5 py-1 text-sm text-[#f7f8f8] placeholder:text-[#5e646e] focus:outline-none"
            />

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
              {/* Bottom-left selector pills (Model / Refresh) */}
              <div className="flex min-w-0 items-center gap-1.5">
                <select
                  value={selectedRouteValue}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "auto") {
                      void handleRouteChange("auto", "");
                      return;
                    }
                    const sep = val.indexOf("::");
                    if (sep > 0) {
                      const prov = val.slice(0, sep) as ProviderId;
                      const modelId = val.slice(sep + 2);
                      void handleRouteChange(prov, modelId);
                    }
                  }}
                  className="max-w-[200px] truncate rounded-md border border-white/[0.09] bg-[#16171b] px-2 py-1 text-[11.5px] font-medium text-[#f7f8f8] transition hover:border-white/[0.18] focus:border-white/30 focus:outline-none sm:max-w-[300px]"
                >
                  <option value="auto">Smart Router (Auto Failover)</option>
                  {configuredProviders.map((pid) => {
                    const cfg = getProviderConfig(pid);
                    const models = modelsByProvider[pid] ?? cfg.defaultModels;
                    return (
                      <optgroup
                        key={pid}
                        label={`${cfg.name} (${models.length} models)`}
                      >
                        <option value={`${pid}::`}>
                          {cfg.name}: Auto (Best Available)
                        </option>
                        {models.map((m) => (
                          <option key={`${pid}::${m.id}`} value={`${pid}::${m.id}`}>
                            {cfg.name}: {m.name}
                            {m.supportsVision ? " [Vision]" : ""}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>

                {activeKeyCount > 0 && (
                  <button
                    type="button"
                    disabled={loadingModels}
                    onClick={() => void refreshConfiguredModels(true)}
                    className="rounded-md border border-white/[0.09] bg-[#16171b] p-1 text-[#8a8f98] transition hover:border-white/[0.18] hover:text-[#f7f8f8] disabled:opacity-50"
                    title="Refresh live models from your keys"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingModels ? "animate-spin text-[#c97856]" : ""}`}
                    />
                  </button>
                )}
              </div>

              {/* Bottom-right actions (Attach, Image, Token Count, Send) */}
              <div className="flex items-center gap-1.5">
                {input.trim().length > 0 && (
                  <span
                    className={`mr-1 font-mono text-[10.5px] tabular-nums ${
                      inputTokenCount > 6000 ? "text-[#d4a756]" : "text-[#696f7a]"
                    }`}
                  >
                    ~{inputTokenCount.toLocaleString()} tok
                  </span>
                )}

                <label
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#8a8f98] transition hover:bg-white/[0.06] hover:text-[#f7f8f8]"
                  title="Upload PPTX, PDF, DOCX, TXT, or Image"
                >
                  <input
                    type="file"
                    accept=".pptx,.pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
                    multiple
                    disabled={uploadingState.active}
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        void handleUploadFiles(e.target.files);
                        e.target.value = "";
                      }
                    }}
                    className="hidden"
                  />
                  <Paperclip className="h-3.5 w-3.5" />
                </label>

                <label
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#8a8f98] transition hover:bg-white/[0.06] hover:text-[#f7f8f8]"
                  title="Attach screenshot or photo for Vision AI / OCR"
                >
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        void handleAttachImages(Array.from(e.target.files));
                        e.target.value = "";
                      }
                    }}
                    className="hidden"
                  />
                  <ImagePlus className="h-3.5 w-3.5" />
                </label>

                {isStreaming ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-[#d47a7a] text-[#08090a] transition hover:bg-[#e09292]"
                    title="Stop generation"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!input.trim() && pendingImages.length === 0}
                    onClick={() => void handleSend()}
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-[#f7f8f8] text-[#08090a] transition hover:bg-white disabled:bg-[#23252b] disabled:text-[#5e646e]"
                    title="Send message"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="mx-auto mt-1.5 flex max-w-3xl items-center justify-between px-1 text-[10.5px] text-[#5e646e]">
            <span>Local-first IndexedDB vault · Stateless SSE proxy</span>
            <span>AES-GCM-256</span>
          </div>
        </div>
      </main>

      <KeyManagerModal
        open={keyModalOpen}
        onClose={() => setKeyModalOpen(false)}
        keys={keys}
        vaultStatus={vaultStatus}
        onChanged={refreshData}
        onLocked={() => {
          setKeyModalOpen(false);
          setVaultStatus((prev) => ({ ...prev, unlocked: false }));
        }}
        onSelectRoute={(prov, modelId) => {
          void handleRouteChange(prov, modelId);
        }}
      />

      <SyllabusDrawer
        open={syllabusOpen}
        initialTab={syllabusTab}
        onClose={() => setSyllabusOpen(false)}
        allDocuments={allDocuments}
        attachedDocIds={attachedDocIds}
        coveredUnits={activeConv?.coveredUnits ?? {}}
        uploadingState={uploadingState}
        onUploadFiles={handleUploadFiles}
        onToggleAttachDoc={handleToggleAttachDoc}
        onDeleteDoc={handleDeleteDoc}
        onToggleUnitCovered={handleToggleUnitCovered}
        onStudyRange={handleStudyRange}
        onPasteTextToComposer={(text) => setInput(text)}
        getDocFile={(docId) => sessionFilesRef.current.get(docId)}
        preferredProvider={preferredProvider}
        preferredModel={preferredModel || undefined}
        activeKeyCount={activeKeyCount}
      />

      <MemoryModal
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        pinnedFacts={activeConv?.pinnedFacts ?? []}
        rollingSummary={activeConv?.rollingSummary ?? ""}
        messages={messages}
        preferredProvider={preferredProvider}
        preferredModel={preferredModel || undefined}
        activeKeyCount={activeKeyCount}
        onSavePinnedFacts={async (facts) => {
          if (!activeConversationId) return;
          await updateConversation(activeConversationId, { pinnedFacts: facts });
          setConversations((prev) =>
            prev.map((c) =>
              c.id === activeConversationId ? { ...c, pinnedFacts: facts } : c
            )
          );
        }}
        onSaveSummary={async (summary) => {
          if (!activeConversationId) return;
          await updateConversation(activeConversationId, {
            rollingSummary: summary,
          });
          setConversations((prev) =>
            prev.map((c) =>
              c.id === activeConversationId
                ? { ...c, rollingSummary: summary }
                : c
            )
          );
        }}
      />
    </div>
  );
}
