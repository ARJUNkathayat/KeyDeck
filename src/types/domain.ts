export type BuiltInProviderId =
  | "openrouter"
  | "groq"
  | "gemini"
  | "cerebras"
  | "mistral";

export type ProviderId = BuiltInProviderId;

export type VaultMode = "device-local" | "passphrase";

export interface VaultMetadata {
  id: "primary";
  mode: VaultMode;
  /** Non-extractable AES-GCM CryptoKey when mode === "device-local" */
  deviceKey?: CryptoKey;
  /** PBKDF2 salt when mode === "passphrase" */
  salt?: ArrayBuffer;
  kdfIterations?: number;
  /** Master AES-GCM key wrapped with PBKDF2-derived wrapping key */
  wrappedMasterKey?: ArrayBuffer;
  wrapIv?: ArrayBuffer;
  /** Known plaintext encrypted under master key to verify passphrase */
  verifierCiphertext: ArrayBuffer;
  verifierIv: ArrayBuffer;
  updatedAt: number;
}

export interface EncryptedKeyRecord {
  id: string;
  provider: ProviderId;
  label: string;
  ciphertext: ArrayBuffer;
  iv: ArrayBuffer;
  /** Masked hint like "gsk_...4a9f" for display without decrypting */
  keyHint: string;
  priority: number;
  enabled: boolean;
  cooldownUntil: number | null;
  lastError?: string;
  lastUsedAt?: number;
  createdAt: number;
}

export interface DecryptedKeyEntry {
  record: EncryptedKeyRecord;
  apiKey: string;
}

export interface ModelSpec {
  id: string;
  name: string;
  contextWindow: number;
  maxOutputTokens: number;
  supportsVision?: boolean;
  notes?: string;
}

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  protocol: "openai-compat" | "gemini";
  baseUrl: string;
  docsUrl: string;
  keyPlaceholder: string;
  defaultModels: ModelSpec[];
}

export interface AnsweredByMeta {
  provider: ProviderId;
  model: string;
  keyId: string;
  keyLabel: string;
  latencyMs: number;
  failovers: number;
  attempts: Array<{
    provider: ProviderId;
    model: string;
    keyLabel: string;
    reason: string;
  }>;
}

export type DocumentUnitType = "slide" | "page" | "section" | "lines";

export interface SyllabusUnit {
  unitNumber: number;
  unitType: DocumentUnitType;
  title: string;
  charCount: number;
}

export interface DocumentRecord {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  unitType: DocumentUnitType;
  unitCount: number;
  chunkCount: number;
  embeddingModel: string;
  embeddingStatus: "pending" | "ready" | "bm25-fallback";
  syllabus: SyllabusUnit[];
  createdAt: number;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  unitType: DocumentUnitType;
  unitNumber: number;
  unitTitle: string;
  text: string;
  tokenCount: number;
  embedding?: number[];
}

export interface CitationRef {
  documentId: string;
  fileName: string;
  unitType: DocumentUnitType;
  unitNumber: number;
  unitTitle: string;
  score: number;
  snippet: string;
}

export type StudyMode = "chat" | "exam-explain";

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  images?: string[];
  thinking?: string;
  tokenCount: number;
  citations?: CitationRef[];
  unverifiedCitationsCount?: number;
  hallucinatedRefs?: number[];
  groundedOnly?: boolean;
  answeredBy?: AnsweredByMeta;
  error?: string;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  preferredProvider: "auto" | ProviderId;
  preferredModel?: string;
  pinnedFacts: string[];
  rollingSummary?: string;
  documentIds?: string[];
  studyMode?: StudyMode;
  strictGrounding?: boolean;
  coveredUnits?: Record<string, number[]>;
  createdAt: number;
  updatedAt: number;
}

export type ErrorCategory =
  | "invalid_key"
  | "expired_key"
  | "rate_limit"
  | "quota_exhausted"
  | "model_unavailable"
  | "context_too_long"
  | "network"
  | "provider_error";

export interface ClassifiedProviderError {
  category: ErrorCategory;
  status: number;
  userMessage: string;
  retryable: boolean;
  disableKey: boolean;
  cooldownMs: number;
}

export type NormalizedStreamEvent =
  | { type: "delta"; text: string }
  | { type: "thinking"; text: string }
  | { type: "done"; finishReason?: string }
  | { type: "error"; status: number; message: string; code?: string };
