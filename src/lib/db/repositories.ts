import {
  decryptKeySecret,
  encryptKeySecret,
  requestPersistentStorage,
} from "@/lib/crypto/vault";
import { getByokDb } from "@/lib/db/schema";
import type {
  ChatMessage,
  Conversation,
  DecryptedKeyEntry,
  DocumentChunk,
  DocumentRecord,
  EncryptedKeyRecord,
  ProviderId,
} from "@/types/domain";

export async function listKeyRecords(): Promise<EncryptedKeyRecord[]> {
  const db = await getByokDb();
  const all = await db.getAll("keys");
  return all.sort((a, b) => {
    if (a.provider !== b.provider) return a.provider.localeCompare(b.provider);
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.createdAt - b.createdAt;
  });
}

export async function listDecryptedKeys(
  provider?: ProviderId
): Promise<DecryptedKeyEntry[]> {
  const records = await listKeyRecords();
  const filtered = provider
    ? records.filter((r) => r.provider === provider)
    : records;

  const entries: DecryptedKeyEntry[] = [];
  for (const record of filtered) {
    const apiKey = await decryptKeySecret(record);
    entries.push({ record, apiKey });
  }
  return entries;
}

export async function saveApiKey(input: {
  provider: ProviderId;
  label: string;
  apiKey: string;
}): Promise<EncryptedKeyRecord> {
  const trimmedKey = input.apiKey.trim();
  if (!trimmedKey) {
    throw new Error("API key cannot be empty.");
  }

  await requestPersistentStorage();
  const encrypted = await encryptKeySecret(trimmedKey);
  const existing = await listKeyRecords();
  const providerCount = existing.filter((k) => k.provider === input.provider).length;

  const record: EncryptedKeyRecord = {
    id: crypto.randomUUID(),
    provider: input.provider,
    label: input.label.trim() || `${input.provider} #${providerCount + 1}`,
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    keyHint: encrypted.keyHint,
    priority: providerCount + 1,
    enabled: true,
    cooldownUntil: null,
    createdAt: Date.now(),
  };

  const db = await getByokDb();
  await db.put("keys", record);
  return record;
}

export async function updateKeyRecord(
  id: string,
  patch: Partial<
    Pick<
      EncryptedKeyRecord,
      "label" | "priority" | "enabled" | "cooldownUntil" | "lastError" | "lastUsedAt"
    >
  >
): Promise<EncryptedKeyRecord | null> {
  const db = await getByokDb();
  const current = await db.get("keys", id);
  if (!current) return null;
  const updated: EncryptedKeyRecord = { ...current, ...patch };
  await db.put("keys", updated);
  return updated;
}

export async function deleteKeyRecord(id: string): Promise<void> {
  const db = await getByokDb();
  await db.delete("keys", id);
}

export async function listConversations(): Promise<Conversation[]> {
  const db = await getByokDb();
  const all = await db.getAll("conversations");
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createConversation(
  partial?: Partial<
    Pick<
      Conversation,
      "title" | "preferredProvider" | "preferredModel" | "documentIds" | "studyMode"
    >
  >
): Promise<Conversation> {
  const now = Date.now();
  const conv: Conversation = {
    id: crypto.randomUUID(),
    title: partial?.title?.trim() || "New Chat",
    preferredProvider: partial?.preferredProvider ?? "auto",
    preferredModel: partial?.preferredModel,
    pinnedFacts: [],
    documentIds: partial?.documentIds ?? [],
    studyMode: partial?.studyMode ?? "chat",
    strictGrounding: true,
    coveredUnits: {},
    createdAt: now,
    updatedAt: now,
  };
  const db = await getByokDb();
  await db.put("conversations", conv);
  return conv;
}

export async function updateConversation(
  id: string,
  patch: Partial<
    Pick<
      Conversation,
      | "title"
      | "preferredProvider"
      | "preferredModel"
      | "pinnedFacts"
      | "rollingSummary"
      | "documentIds"
      | "studyMode"
      | "strictGrounding"
      | "coveredUnits"
      | "updatedAt"
    >
  >
): Promise<Conversation | null> {
  const db = await getByokDb();
  const current = await db.get("conversations", id);
  if (!current) return null;
  const updated: Conversation = {
    ...current,
    ...patch,
    updatedAt: patch.updatedAt ?? Date.now(),
  };
  await db.put("conversations", updated);
  return updated;
}

export async function deleteConversation(id: string): Promise<void> {
  const db = await getByokDb();
  const msgs = await db.getAllFromIndex("messages", "by-conversation", id);
  const tx = db.transaction(["conversations", "messages"], "readwrite");
  for (const m of msgs) {
    await tx.objectStore("messages").delete(m.id);
  }
  await tx.objectStore("conversations").delete(id);
  await tx.done;
}

export async function listMessages(conversationId: string): Promise<ChatMessage[]> {
  const db = await getByokDb();
  const msgs = await db.getAllFromIndex("messages", "by-conversation", conversationId);
  return msgs.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveMessage(message: ChatMessage): Promise<void> {
  const db = await getByokDb();
  await db.put("messages", message);
}

export async function deleteMessage(id: string): Promise<void> {
  const db = await getByokDb();
  await db.delete("messages", id);
}

// --- Document & Chunk RAG Store ---

export async function listDocuments(): Promise<DocumentRecord[]> {
  const db = await getByokDb();
  const all = await db.getAll("documents");
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getDocument(id: string): Promise<DocumentRecord | undefined> {
  const db = await getByokDb();
  return db.get("documents", id);
}

export async function saveDocumentWithChunks(
  doc: DocumentRecord,
  chunks: DocumentChunk[]
): Promise<void> {
  await requestPersistentStorage();
  const db = await getByokDb();
  const tx = db.transaction(["documents", "chunks"], "readwrite");
  await tx.objectStore("documents").put(doc);
  for (const ch of chunks) {
    await tx.objectStore("chunks").put(ch);
  }
  await tx.done;
}

export async function updateDocumentEmbeddings(
  documentId: string,
  status: DocumentRecord["embeddingStatus"],
  embeddingsByChunkId: Map<string, number[]>
): Promise<void> {
  const db = await getByokDb();
  const existingChunks = await db.getAllFromIndex("chunks", "by-document", documentId);
  const doc = await db.get("documents", documentId);
  const tx = db.transaction(["documents", "chunks"], "readwrite");
  if (doc) {
    await tx.objectStore("documents").put({
      ...doc,
      embeddingStatus: status,
    });
  }
  for (const ch of existingChunks) {
    const vec = embeddingsByChunkId.get(ch.id);
    if (vec) {
      await tx.objectStore("chunks").put({ ...ch, embedding: vec });
    }
  }
  await tx.done;
}

export async function listChunksForDocuments(
  documentIds: string[]
): Promise<DocumentChunk[]> {
  if (documentIds.length === 0) return [];
  const db = await getByokDb();
  const nested = await Promise.all(
    documentIds.map((docId) => db.getAllFromIndex("chunks", "by-document", docId))
  );
  return nested.flat().sort((a, b) => a.chunkIndex - b.chunkIndex);
}

export async function appendUnitVisionDescription(
  documentId: string,
  unitNumber: number,
  descriptionText: string
): Promise<void> {
  const clean = descriptionText.trim();
  if (!clean) return;
  const db = await getByokDb();
  const chunks = await db.getAllFromIndex("chunks", "by-document", documentId);
  const unitChunks = chunks
    .filter((c) => c.unitNumber === unitNumber)
    .sort((a, b) => a.chunkIndex - b.chunkIndex);
  if (unitChunks.length === 0) return;

  const target = unitChunks[unitChunks.length - 1];
  if (target.text.includes("[AI Visual Description]:")) return;
  const updatedText = `${target.text}\n\n[AI Visual Description]:\n${clean}`;
  await db.put("chunks", {
    ...target,
    text: updatedText,
    tokenCount: Math.ceil(updatedText.length / 3.5) + 4,
  });
}

export async function deleteDocument(documentId: string): Promise<void> {
  const db = await getByokDb();
  const chunks = await db.getAllFromIndex("chunks", "by-document", documentId);
  const convs = await db.getAll("conversations");
  const tx = db.transaction(["documents", "chunks", "conversations"], "readwrite");
  for (const ch of chunks) {
    await tx.objectStore("chunks").delete(ch.id);
  }
  await tx.objectStore("documents").delete(documentId);
  for (const c of convs) {
    if (c.documentIds?.includes(documentId)) {
      const nextCovered = { ...(c.coveredUnits ?? {}) };
      delete nextCovered[documentId];
      await tx.objectStore("conversations").put({
        ...c,
        documentIds: c.documentIds.filter((id) => id !== documentId),
        coveredUnits: nextCovered,
      });
    }
  }
  await tx.done;
}
