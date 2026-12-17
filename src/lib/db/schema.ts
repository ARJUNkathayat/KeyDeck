import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  ChatMessage,
  Conversation,
  DocumentChunk,
  DocumentRecord,
  EncryptedKeyRecord,
  VaultMetadata,
} from "@/types/domain";

export interface ByokDBSchema extends DBSchema {
  vault_meta: {
    key: "primary";
    value: VaultMetadata;
  };
  keys: {
    key: string;
    value: EncryptedKeyRecord;
    indexes: {
      "by-provider": string;
    };
  };
  conversations: {
    key: string;
    value: Conversation;
    indexes: {
      "by-updated": number;
    };
  };
  messages: {
    key: string;
    value: ChatMessage;
    indexes: {
      "by-conversation": string;
    };
  };
  documents: {
    key: string;
    value: DocumentRecord;
    indexes: {
      "by-created": number;
    };
  };
  chunks: {
    key: string;
    value: DocumentChunk;
    indexes: {
      "by-document": string;
    };
  };
}

const DB_NAME = "byok-chat-local";
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<ByokDBSchema>> | null = null;

export function getByokDb(): Promise<IDBPDatabase<ByokDBSchema>> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is only available in the browser."));
  }
  if (!dbPromise) {
    dbPromise = openDB<ByokDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("vault_meta")) {
          db.createObjectStore("vault_meta", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("keys")) {
          const keysStore = db.createObjectStore("keys", { keyPath: "id" });
          keysStore.createIndex("by-provider", "provider");
        }
        if (!db.objectStoreNames.contains("conversations")) {
          const convStore = db.createObjectStore("conversations", { keyPath: "id" });
          convStore.createIndex("by-updated", "updatedAt");
        }
        if (!db.objectStoreNames.contains("messages")) {
          const msgStore = db.createObjectStore("messages", { keyPath: "id" });
          msgStore.createIndex("by-conversation", "conversationId");
        }
        if (!db.objectStoreNames.contains("documents")) {
          const docStore = db.createObjectStore("documents", { keyPath: "id" });
          docStore.createIndex("by-created", "createdAt");
        }
        if (!db.objectStoreNames.contains("chunks")) {
          const chunkStore = db.createObjectStore("chunks", { keyPath: "id" });
          chunkStore.createIndex("by-document", "documentId");
        }
      },
    });
  }
  return dbPromise;
}
