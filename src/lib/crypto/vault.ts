import { getByokDb } from "@/lib/db/schema";
import { ByokVaultExportSchema, type ByokVaultExport } from "@/lib/validation/schemas";
import type { EncryptedKeyRecord, VaultMetadata, VaultMode } from "@/types/domain";

const VERIFIER_TEXT = "BYOK_VAULT_OK_v1";
export const KDF_ITERATIONS = 600_000;
const LEGACY_KDF_ITERATIONS = 210_000;

let activeMasterKey: CryptoKey | null = null;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getRandomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(buf);
  return buf;
}

async function deriveWrappingKey(
  passphrase: string,
  salt: ArrayBuffer,
  iterations: number
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(enc.encode(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"]
  );
}

async function encryptText(
  key: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: ArrayBuffer; iv: ArrayBuffer }> {
  const iv = getRandomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded)
  );
  return { ciphertext, iv: toArrayBuffer(iv) };
}

async function decryptText(
  key: CryptoKey,
  ciphertext: ArrayBuffer,
  iv: ArrayBuffer
): Promise<string> {
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext
  );
  return new TextDecoder().decode(plainBuf);
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 10) {
    return `${trimmed.slice(0, 2)}...${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 5)}...${trimmed.slice(-4)}`;
}

export interface VaultStatus {
  initialized: boolean;
  mode: VaultMode;
  unlocked: boolean;
}

export async function getVaultStatus(): Promise<VaultStatus> {
  const db = await getByokDb();
  const meta = await db.get("vault_meta", "primary");

  if (!meta) {
    return { initialized: false, mode: "device-local", unlocked: false };
  }

  if (meta.mode === "device-local" && meta.deviceKey) {
    activeMasterKey = meta.deviceKey;
    return { initialized: true, mode: "device-local", unlocked: true };
  }

  return {
    initialized: true,
    mode: meta.mode,
    unlocked: activeMasterKey !== null,
  };
}

export async function ensureVaultReady(): Promise<VaultStatus> {
  const db = await getByokDb();
  const existing = await db.get("vault_meta", "primary");

  if (!existing) {
    // Default to zero-friction device-local non-extractable WebCrypto key
    const deviceKey = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    const verifier = await encryptText(deviceKey, VERIFIER_TEXT);
    const meta: VaultMetadata = {
      id: "primary",
      mode: "device-local",
      deviceKey,
      verifierCiphertext: verifier.ciphertext,
      verifierIv: verifier.iv,
      updatedAt: Date.now(),
    };
    await db.put("vault_meta", meta);
    activeMasterKey = deviceKey;
    return { initialized: true, mode: "device-local", unlocked: true };
  }

  if (existing.mode === "device-local" && existing.deviceKey) {
    activeMasterKey = existing.deviceKey;
    return { initialized: true, mode: "device-local", unlocked: true };
  }

  return {
    initialized: true,
    mode: existing.mode,
    unlocked: activeMasterKey !== null,
  };
}

export async function unlockVaultWithPassphrase(passphrase: string): Promise<boolean> {
  const db = await getByokDb();
  const meta = await db.get("vault_meta", "primary");
  if (!meta || meta.mode !== "passphrase") {
    throw new Error("Vault is not configured in passphrase mode.");
  }
  if (!meta.salt || !meta.wrappedMasterKey || !meta.wrapIv) {
    throw new Error("Vault metadata is incomplete.");
  }

  const currentIterations = meta.kdfIterations ?? LEGACY_KDF_ITERATIONS;
  const needsKdfUpgrade = currentIterations < KDF_ITERATIONS;

  try {
    const wrappingKey = await deriveWrappingKey(
      passphrase,
      meta.salt,
      currentIterations
    );
    const masterKey = await crypto.subtle.unwrapKey(
      "raw",
      meta.wrappedMasterKey,
      wrappingKey,
      { name: "AES-GCM", iv: meta.wrapIv },
      { name: "AES-GCM", length: 256 },
      needsKdfUpgrade,
      ["encrypt", "decrypt"]
    );
    const check = await decryptText(masterKey, meta.verifierCiphertext, meta.verifierIv);
    if (check !== VERIFIER_TEXT) {
      return false;
    }

    // Transparently migrate legacy <600k PBKDF2 vaults to OWASP 2023 600,000 iterations
    if (needsKdfUpgrade) {
      const newSalt = toArrayBuffer(getRandomBytes(16));
      const newWrapIv = toArrayBuffer(getRandomBytes(12));
      const newWrappingKey = await deriveWrappingKey(
        passphrase,
        newSalt,
        KDF_ITERATIONS
      );
      const newWrappedMasterKey = await crypto.subtle.wrapKey(
        "raw",
        masterKey,
        newWrappingKey,
        { name: "AES-GCM", iv: newWrapIv }
      );
      const nonExtractableKey = await crypto.subtle.unwrapKey(
        "raw",
        newWrappedMasterKey,
        newWrappingKey,
        { name: "AES-GCM", iv: newWrapIv },
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
      await db.put("vault_meta", {
        ...meta,
        salt: newSalt,
        kdfIterations: KDF_ITERATIONS,
        wrappedMasterKey: newWrappedMasterKey,
        wrapIv: newWrapIv,
        updatedAt: Date.now(),
      });
      activeMasterKey = nonExtractableKey;
      return true;
    }

    activeMasterKey = masterKey;
    return true;
  } catch {
    return false;
  }
}

export function lockVaultSession(): void {
  activeMasterKey = null;
}

export async function switchToPassphraseMode(passphrase: string): Promise<void> {
  if (passphrase.trim().length < 6) {
    throw new Error("Passphrase must be at least 6 characters.");
  }
  await ensureVaultReady();
  if (!activeMasterKey) {
    throw new Error("Unlock the current vault before changing lock mode.");
  }

  const db = await getByokDb();
  const existingKeys = await db.getAll("keys");
  const plaintextPairs: Array<{ record: EncryptedKeyRecord; plain: string }> = [];
  for (const rec of existingKeys) {
    const plain = await decryptText(activeMasterKey, rec.ciphertext, rec.iv);
    plaintextPairs.push({ record: rec, plain });
  }

  const newMasterKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
  const salt = toArrayBuffer(getRandomBytes(16));
  const wrapIv = toArrayBuffer(getRandomBytes(12));
  const wrappingKey = await deriveWrappingKey(passphrase, salt, KDF_ITERATIONS);
  const wrappedMasterKey = await crypto.subtle.wrapKey(
    "raw",
    newMasterKey,
    wrappingKey,
    { name: "AES-GCM", iv: wrapIv }
  );
  const verifier = await encryptText(newMasterKey, VERIFIER_TEXT);

  const reEncryptedRecords: EncryptedKeyRecord[] = [];
  for (const { record, plain } of plaintextPairs) {
    const reEncrypted = await encryptText(newMasterKey, plain);
    reEncryptedRecords.push({
      ...record,
      ciphertext: reEncrypted.ciphertext,
      iv: reEncrypted.iv,
    });
  }

  const tx = db.transaction(["vault_meta", "keys"], "readwrite");
  for (const rec of reEncryptedRecords) {
    await tx.objectStore("keys").put(rec);
  }
  await tx.objectStore("vault_meta").put({
    id: "primary",
    mode: "passphrase",
    salt,
    kdfIterations: KDF_ITERATIONS,
    wrappedMasterKey,
    wrapIv,
    verifierCiphertext: verifier.ciphertext,
    verifierIv: verifier.iv,
    updatedAt: Date.now(),
  });
  await tx.done;

  activeMasterKey = newMasterKey;
}

export async function switchToDeviceLocalMode(): Promise<void> {
  if (!activeMasterKey) {
    throw new Error("Unlock the vault before switching to device-local mode.");
  }
  const db = await getByokDb();
  const existingKeys = await db.getAll("keys");
  const plaintextPairs: Array<{ record: EncryptedKeyRecord; plain: string }> = [];
  for (const rec of existingKeys) {
    const plain = await decryptText(activeMasterKey, rec.ciphertext, rec.iv);
    plaintextPairs.push({ record: rec, plain });
  }

  const deviceKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const verifier = await encryptText(deviceKey, VERIFIER_TEXT);

  const reEncryptedRecords: EncryptedKeyRecord[] = [];
  for (const { record, plain } of plaintextPairs) {
    const reEncrypted = await encryptText(deviceKey, plain);
    reEncryptedRecords.push({
      ...record,
      ciphertext: reEncrypted.ciphertext,
      iv: reEncrypted.iv,
    });
  }

  const tx = db.transaction(["vault_meta", "keys"], "readwrite");
  for (const rec of reEncryptedRecords) {
    await tx.objectStore("keys").put(rec);
  }
  await tx.objectStore("vault_meta").put({
    id: "primary",
    mode: "device-local",
    deviceKey,
    verifierCiphertext: verifier.ciphertext,
    verifierIv: verifier.iv,
    updatedAt: Date.now(),
  });
  await tx.done;

  activeMasterKey = deviceKey;
}

export async function encryptKeySecret(apiKey: string): Promise<{
  ciphertext: ArrayBuffer;
  iv: ArrayBuffer;
  keyHint: string;
}> {
  const status = await ensureVaultReady();
  if (!status.unlocked || !activeMasterKey) {
    throw new Error("Vault is locked. Unlock it to save keys.");
  }
  const trimmed = apiKey.trim();
  const { ciphertext, iv } = await encryptText(activeMasterKey, trimmed);
  return {
    ciphertext,
    iv,
    keyHint: maskApiKey(trimmed),
  };
}

export async function decryptKeySecret(record: EncryptedKeyRecord): Promise<string> {
  const status = await ensureVaultReady();
  if (!status.unlocked || !activeMasterKey) {
    throw new Error("Vault is locked. Unlock it before sending requests.");
  }
  return decryptText(activeMasterKey, record.ciphertext, record.iv);
}

export async function requestPersistentStorage(): Promise<void> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Non-fatal on unsupported browsers
  }
}

export async function exportEncryptedVaultBackup(
  backupPassphrase?: string
): Promise<string> {
  const status = await ensureVaultReady();
  if (!status.unlocked || !activeMasterKey) {
    throw new Error("Unlock your vault before exporting a .byok backup.");
  }

  const db = await getByokDb();
  const meta = await db.get("vault_meta", "primary");
  if (!meta) {
    throw new Error("Vault metadata not found.");
  }
  const records = await db.getAll("keys");

  // Passphrase-mode vaults already wrap the master key and can serialize directly
  if (
    meta.mode === "passphrase" &&
    !backupPassphrase?.trim() &&
    meta.salt &&
    meta.wrappedMasterKey &&
    meta.wrapIv
  ) {
    const payload: ByokVaultExport = {
      formatVersion: 1,
      exportedAt: Date.now(),
      vaultMeta: {
        id: "primary",
        mode: "passphrase",
        salt: arrayBufferToBase64(meta.salt),
        kdfIterations: meta.kdfIterations ?? KDF_ITERATIONS,
        wrappedMasterKey: arrayBufferToBase64(meta.wrappedMasterKey),
        wrapIv: arrayBufferToBase64(meta.wrapIv),
        verifierCiphertext: arrayBufferToBase64(meta.verifierCiphertext),
        verifierIv: arrayBufferToBase64(meta.verifierIv),
        updatedAt: meta.updatedAt,
      },
      keys: records.map((r) => ({
        id: r.id,
        provider: r.provider,
        label: r.label,
        ciphertext: arrayBufferToBase64(r.ciphertext),
        iv: arrayBufferToBase64(r.iv),
        keyHint: r.keyHint,
        priority: r.priority,
        enabled: r.enabled,
        cooldownUntil: r.cooldownUntil,
        lastError: r.lastError,
        lastUsedAt: r.lastUsedAt,
        createdAt: r.createdAt,
      })),
    };
    return JSON.stringify(payload, null, 2);
  }

  // Device-local CryptoKeys are non-extractable and cannot survive clearing browser data,
  // so export into a portable passphrase-wrapped .byok bundle without altering the live vault.
  const pass = backupPassphrase?.trim() ?? "";
  if (pass.length < 6) {
    throw new Error(
      "Enter a backup passphrase (min 6 characters) to encrypt keys into a portable .byok file."
    );
  }

  const plaintextPairs: Array<{ record: EncryptedKeyRecord; plain: string }> = [];
  for (const rec of records) {
    const plain = await decryptText(activeMasterKey, rec.ciphertext, rec.iv);
    plaintextPairs.push({ record: rec, plain });
  }

  const exportMasterKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
  const salt = toArrayBuffer(getRandomBytes(16));
  const wrapIv = toArrayBuffer(getRandomBytes(12));
  const wrappingKey = await deriveWrappingKey(pass, salt, KDF_ITERATIONS);
  const wrappedMasterKey = await crypto.subtle.wrapKey(
    "raw",
    exportMasterKey,
    wrappingKey,
    { name: "AES-GCM", iv: wrapIv }
  );
  const verifier = await encryptText(exportMasterKey, VERIFIER_TEXT);

  const exportedKeys: ByokVaultExport["keys"] = [];
  for (const { record, plain } of plaintextPairs) {
    const enc = await encryptText(exportMasterKey, plain);
    exportedKeys.push({
      id: record.id,
      provider: record.provider,
      label: record.label,
      ciphertext: arrayBufferToBase64(enc.ciphertext),
      iv: arrayBufferToBase64(enc.iv),
      keyHint: record.keyHint,
      priority: record.priority,
      enabled: record.enabled,
      cooldownUntil: record.cooldownUntil,
      lastError: record.lastError,
      lastUsedAt: record.lastUsedAt,
      createdAt: record.createdAt,
    });
  }

  const payload: ByokVaultExport = {
    formatVersion: 1,
    exportedAt: Date.now(),
    vaultMeta: {
      id: "primary",
      mode: "passphrase",
      salt: arrayBufferToBase64(salt),
      kdfIterations: KDF_ITERATIONS,
      wrappedMasterKey: arrayBufferToBase64(wrappedMasterKey),
      wrapIv: arrayBufferToBase64(wrapIv),
      verifierCiphertext: arrayBufferToBase64(verifier.ciphertext),
      verifierIv: arrayBufferToBase64(verifier.iv),
      updatedAt: Date.now(),
    },
    keys: exportedKeys,
  };

  return JSON.stringify(payload, null, 2);
}

export async function importEncryptedVaultBackup(
  rawJson: string,
  passphrase?: string,
  options?: { keepDeviceLocal?: boolean }
): Promise<{ importedCount: number; mode: VaultMode }> {
  let json: unknown;
  try {
    json = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid .byok file: malformed JSON.");
  }

  const parsed = ByokVaultExportSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Invalid .byok format: ${parsed.error.issues[0]?.message ?? "unsupported schema or version."}`
    );
  }

  const backup = parsed.data;
  const db = await getByokDb();
  const verifierCiphertext = base64ToArrayBuffer(backup.vaultMeta.verifierCiphertext);
  const verifierIv = base64ToArrayBuffer(backup.vaultMeta.verifierIv);

  if (backup.vaultMeta.mode === "passphrase") {
    const pass = passphrase?.trim() ?? "";
    if (!pass) {
      throw new Error("Enter the passphrase used to protect this .byok backup.");
    }
    if (
      !backup.vaultMeta.salt ||
      !backup.vaultMeta.wrappedMasterKey ||
      !backup.vaultMeta.wrapIv
    ) {
      throw new Error("Corrupted .byok backup: missing passphrase key wrapping fields.");
    }

    const salt = base64ToArrayBuffer(backup.vaultMeta.salt);
    const wrapIv = base64ToArrayBuffer(backup.vaultMeta.wrapIv);
    const wrappedMasterKey = base64ToArrayBuffer(backup.vaultMeta.wrappedMasterKey);
    const iterations = backup.vaultMeta.kdfIterations ?? KDF_ITERATIONS;

    let masterKey: CryptoKey;
    try {
      const wrappingKey = await deriveWrappingKey(pass, salt, iterations);
      masterKey = await crypto.subtle.unwrapKey(
        "raw",
        wrappedMasterKey,
        wrappingKey,
        { name: "AES-GCM", iv: wrapIv },
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
      const check = await decryptText(masterKey, verifierCiphertext, verifierIv);
      if (check !== VERIFIER_TEXT) {
        throw new Error("Verifier mismatch");
      }
    } catch {
      throw new Error("Incorrect backup passphrase or corrupted .byok file.");
    }

    const decodedRecords: Array<{ record: EncryptedKeyRecord; plain: string }> = [];
    for (const k of backup.keys) {
      const ciphertext = base64ToArrayBuffer(k.ciphertext);
      const iv = base64ToArrayBuffer(k.iv);
      const plain = await decryptText(masterKey, ciphertext, iv);
      decodedRecords.push({
        record: {
          id: k.id,
          provider: k.provider,
          label: k.label,
          ciphertext,
          iv,
          keyHint: k.keyHint,
          priority: k.priority,
          enabled: k.enabled,
          cooldownUntil: k.cooldownUntil,
          lastError: k.lastError,
          lastUsedAt: k.lastUsedAt,
          createdAt: k.createdAt,
        },
        plain,
      });
    }

    if (options?.keepDeviceLocal) {
      const deviceKey = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
      const localVerifier = await encryptText(deviceKey, VERIFIER_TEXT);
      const reEncrypted: EncryptedKeyRecord[] = [];
      for (const { record, plain } of decodedRecords) {
        const enc = await encryptText(deviceKey, plain);
        reEncrypted.push({ ...record, ciphertext: enc.ciphertext, iv: enc.iv });
      }

      const tx = db.transaction(["vault_meta", "keys"], "readwrite");
      await tx.objectStore("keys").clear();
      for (const rec of reEncrypted) {
        await tx.objectStore("keys").put(rec);
      }
      await tx.objectStore("vault_meta").put({
        id: "primary",
        mode: "device-local",
        deviceKey,
        verifierCiphertext: localVerifier.ciphertext,
        verifierIv: localVerifier.iv,
        updatedAt: Date.now(),
      });
      await tx.done;

      activeMasterKey = deviceKey;
      return { importedCount: reEncrypted.length, mode: "device-local" };
    }

    const tx = db.transaction(["vault_meta", "keys"], "readwrite");
    await tx.objectStore("keys").clear();
    for (const { record } of decodedRecords) {
      await tx.objectStore("keys").put(record);
    }
    await tx.objectStore("vault_meta").put({
      id: "primary",
      mode: "passphrase",
      salt,
      kdfIterations: iterations,
      wrappedMasterKey,
      wrapIv,
      verifierCiphertext,
      verifierIv,
      updatedAt: Date.now(),
    });
    await tx.done;

    activeMasterKey = masterKey;
    return { importedCount: decodedRecords.length, mode: "passphrase" };
  }

  // Backup flagged as device-local: only unlockable if this browser still holds the matching deviceKey
  const currentMeta = await db.get("vault_meta", "primary");
  const deviceKey = currentMeta?.deviceKey;
  if (!deviceKey) {
    throw new Error(
      "This .byok backup uses a device-local key that is not present in this browser."
    );
  }
  try {
    const check = await decryptText(deviceKey, verifierCiphertext, verifierIv);
    if (check !== VERIFIER_TEXT) throw new Error("Verifier mismatch");
  } catch {
    throw new Error(
      "This browser's device key does not match the .byok backup."
    );
  }

  const restored: EncryptedKeyRecord[] = [];
  for (const k of backup.keys) {
    const ciphertext = base64ToArrayBuffer(k.ciphertext);
    const iv = base64ToArrayBuffer(k.iv);
    await decryptText(deviceKey, ciphertext, iv);
    restored.push({
      id: k.id,
      provider: k.provider,
      label: k.label,
      ciphertext,
      iv,
      keyHint: k.keyHint,
      priority: k.priority,
      enabled: k.enabled,
      cooldownUntil: k.cooldownUntil,
      lastError: k.lastError,
      lastUsedAt: k.lastUsedAt,
      createdAt: k.createdAt,
    });
  }

  const tx = db.transaction(["vault_meta", "keys"], "readwrite");
  await tx.objectStore("keys").clear();
  for (const rec of restored) {
    await tx.objectStore("keys").put(rec);
  }
  await tx.objectStore("vault_meta").put({
    id: "primary",
    mode: "device-local",
    deviceKey,
    verifierCiphertext,
    verifierIv,
    updatedAt: Date.now(),
  });
  await tx.done;

  activeMasterKey = deviceKey;
  return { importedCount: restored.length, mode: "device-local" };
}
