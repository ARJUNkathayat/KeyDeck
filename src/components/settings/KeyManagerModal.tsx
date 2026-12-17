"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Loader2,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react";
import {
  exportEncryptedVaultBackup,
  importEncryptedVaultBackup,
  lockVaultSession,
  switchToDeviceLocalMode,
  switchToPassphraseMode,
  type VaultStatus,
} from "@/lib/crypto/vault";
import {
  deleteKeyRecord,
  listDecryptedKeys,
  saveApiKey,
  updateKeyRecord,
} from "@/lib/db/repositories";
import {
  getLiveModelsForProvider,
  invalidateLiveModelsCache,
} from "@/lib/providers/live-models";
import {
  getProviderConfig,
  PROVIDER_ORDER,
} from "@/lib/providers/registry";
import type { EncryptedKeyRecord, ModelSpec, ProviderId } from "@/types/domain";

interface KeyManagerModalProps {
  open: boolean;
  onClose: () => void;
  keys: EncryptedKeyRecord[];
  vaultStatus: VaultStatus;
  onChanged: () => Promise<void>;
  onLocked: () => void;
  onSelectRoute?: (provider: ProviderId, modelId: string) => void;
}

export function KeyManagerModal({
  open,
  onClose,
  keys,
  vaultStatus,
  onChanged,
  onLocked,
  onSelectRoute,
}: KeyManagerModalProps) {
  const [provider, setProvider] = useState<ProviderId>("groq");
  const [label, setLabel] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showInputKey, setShowInputKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [verifiedMap, setVerifiedMap] = useState<Record<string, boolean>>({});
  const [statusMessage, setStatusMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [unlockedModels, setUnlockedModels] = useState<{
    provider: ProviderId;
    models: ModelSpec[];
  } | null>(null);

  const [newPassphrase, setNewPassphrase] = useState("");
  const [lockBusy, setLockBusy] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [importPassphrase, setImportPassphrase] = useState("");
  const [importKeepDeviceLocal, setImportKeepDeviceLocal] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const selectedCfg = getProviderConfig(provider);

  const verifyRemoteKey = async (prov: ProviderId, rawKey: string) => {
    const res = await fetch("/api/keys/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-byok-key": rawKey,
      },
      body: JSON.stringify({ provider: prov }),
    });
    return (await res.json()) as { valid: boolean; error?: string };
  };

  const handleAddKey = async (verifyFirst: boolean) => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setStatusMessage({ type: "err", text: "Paste an API key first." });
      return;
    }

    setSaving(true);
    setStatusMessage(null);
    try {
      if (verifyFirst) {
        const check = await verifyRemoteKey(provider, trimmed);
        if (!check.valid) {
          setStatusMessage({
            type: "err",
            text: check.error || "Key verification failed.",
          });
          setSaving(false);
          return;
        }
      }

      await saveApiKey({
        provider,
        label,
        apiKey: trimmed,
      });

      invalidateLiveModelsCache(provider);
      const discovered = await getLiveModelsForProvider(provider, trimmed, true);

      setApiKeyInput("");
      setLabel("");
      setUnlockedModels({ provider, models: discovered.models });
      setStatusMessage({
        type: "ok",
        text: verifyFirst
          ? `${selectedCfg.name} key verified! Loaded ${discovered.models.length} models.`
          : `${selectedCfg.name} key saved! Loaded ${discovered.models.length} models.`,
      });
      await onChanged();
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save key.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestExisting = async (record: EncryptedKeyRecord) => {
    setTestingId(record.id);
    setStatusMessage(null);
    try {
      const decrypted = await listDecryptedKeys(record.provider);
      const match = decrypted.find((d) => d.record.id === record.id);
      if (!match) throw new Error("Key not found in vault.");

      const check = await verifyRemoteKey(record.provider, match.apiKey);
      if (check.valid) {
        await updateKeyRecord(record.id, {
          enabled: true,
          cooldownUntil: null,
          lastError: undefined,
        });
        invalidateLiveModelsCache(record.provider);
        const discovered = await getLiveModelsForProvider(
          record.provider,
          match.apiKey,
          true
        );
        setUnlockedModels({ provider: record.provider, models: discovered.models });
        setStatusMessage({
          type: "ok",
          text: `${record.label} is active (${discovered.models.length} models loaded).`,
        });
      } else {
        await updateKeyRecord(record.id, {
          lastError: check.error || "Verification failed",
        });
        setVerifiedMap((prev) => ({ ...prev, [record.id]: false }));
        setStatusMessage({
          type: "err",
          text: check.error || "Verification failed.",
        });
      }
      await onChanged();
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Test failed.",
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleCheckAllKeys = async () => {
    if (keys.length === 0) return;
    setTestingAll(true);
    setStatusMessage(null);
    try {
      const decrypted = await listDecryptedKeys();
      let workingCount = 0;
      const nextVerified: Record<string, boolean> = {};

      await Promise.all(
        decrypted.map(async (entry) => {
          try {
            const check = await verifyRemoteKey(entry.record.provider, entry.apiKey);
            if (check.valid) {
              workingCount += 1;
              nextVerified[entry.record.id] = true;
              await updateKeyRecord(entry.record.id, {
                lastError: undefined,
                cooldownUntil: null,
              });
            } else {
              nextVerified[entry.record.id] = false;
              await updateKeyRecord(entry.record.id, {
                lastError: check.error || "Verification failed",
              });
            }
          } catch {
            nextVerified[entry.record.id] = false;
          }
        })
      );

      setVerifiedMap(nextVerified);
      await onChanged();
      setStatusMessage({
        type: workingCount > 0 ? "ok" : "err",
        text:
          workingCount > 0
            ? `Checked ${decrypted.length} key(s): ${workingCount} working. Only working providers are shown in chat.`
            : `Checked ${decrypted.length} key(s): none passed verification.`,
      });
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to verify keys.",
      });
    } finally {
      setTestingAll(false);
    }
  };

  const handleMovePriority = async (
    record: EncryptedKeyRecord,
    direction: "up" | "down"
  ) => {
    const siblings = keys.filter((k) => k.provider === record.provider);
    const idx = siblings.findIndex((k) => k.id === record.id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;

    const target = siblings[swapIdx];
    await updateKeyRecord(record.id, { priority: target.priority });
    await updateKeyRecord(target.id, { priority: record.priority });
    await onChanged();
  };

  const handleEnablePassphrase = async () => {
    if (newPassphrase.trim().length < 6) {
      setStatusMessage({
        type: "err",
        text: "Passphrase must be at least 6 characters.",
      });
      return;
    }
    setLockBusy(true);
    setStatusMessage(null);
    try {
      await switchToPassphraseMode(newPassphrase.trim());
      setNewPassphrase("");
      setStatusMessage({
        type: "ok",
        text: "Vault switched to Passphrase Lock mode.",
      });
      await onChanged();
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to set passphrase.",
      });
    } finally {
      setLockBusy(false);
    }
  };

  const handleSwitchDeviceLocal = async () => {
    setLockBusy(true);
    setStatusMessage(null);
    try {
      await switchToDeviceLocalMode();
      setStatusMessage({
        type: "ok",
        text: "Vault switched to Device-Local auto-unlock mode.",
      });
      await onChanged();
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to switch mode.",
      });
    } finally {
      setLockBusy(false);
    }
  };

  const handleExportVault = async () => {
    setBackupBusy(true);
    setStatusMessage(null);
    try {
      const jsonText = await exportEncryptedVaultBackup(
        exportPassphrase.trim() || undefined
      );
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `byok-vault-${dateStamp}.byok`;
      a.click();
      URL.revokeObjectURL(url);
      setExportPassphrase("");
      setStatusMessage({
        type: "ok",
        text: `Exported encrypted .byok backup (${keys.length} key${keys.length === 1 ? "" : "s"}). Keep this file and its passphrase safe.`,
      });
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Export failed.",
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportVaultFile = async (file: File) => {
    setBackupBusy(true);
    setStatusMessage(null);
    try {
      const rawText = await file.text();
      const result = await importEncryptedVaultBackup(
        rawText,
        importPassphrase.trim() || undefined,
        { keepDeviceLocal: importKeepDeviceLocal }
      );
      setImportPassphrase("");
      setStatusMessage({
        type: "ok",
        text: `Restored ${result.importedCount} encrypted key${result.importedCount === 1 ? "" : "s"} (${result.mode} mode).`,
      });
      await onChanged();
    } catch (err) {
      setStatusMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Import failed.",
      });
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#161614]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.09] bg-[#1D1D1A] text-[#C97856]">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#ECEAE4]">
                Browser Key Vault
              </h2>
              <p className="text-xs text-[#8E8B82]">
                Encrypted in IndexedDB via WebCrypto. Never saved on any server.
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

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Browser Data Loss Warning */}
          <div className="flex items-start gap-2.5 rounded-xl border border-[#D4A756]/25 bg-[#D4A756]/10 p-3 text-xs text-[#DFC48C]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D4A756]" />
            <span>
              Clearing browser data permanently deletes your keys unless exported.
              Download an encrypted <code className="text-[#F2E2BA]">.byok</code> backup below.
            </span>
          </div>

          {statusMessage && (
            <div
              className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                statusMessage.type === "ok"
                  ? "border-[#7FA68C]/30 bg-[#7FA68C]/10 text-[#A8C9B2]"
                  : "border-[#D47A7A]/30 bg-[#D47A7A]/10 text-[#E4AAAA]"
              }`}
            >
              {statusMessage.type === "ok" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#7FA68C]" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D47A7A]" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {unlockedModels && unlockedModels.models.length > 0 && (
            <div className="rounded-xl border border-white/[0.09] bg-[#1B1B18] p-3.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-[#ECEAE4]">
                  Available models on {getProviderConfig(unlockedModels.provider).name} (
                  {unlockedModels.models.length}) — click any to chat:
                </span>
                <button
                  type="button"
                  onClick={() => setUnlockedModels(null)}
                  className="text-[#6E6C64] hover:text-[#ECEAE4]"
                >
                  Hide
                </button>
              </div>
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {unlockedModels.models.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onSelectRoute?.(unlockedModels.provider, m.id);
                      onClose();
                    }}
                    className="rounded-lg border border-white/[0.09] bg-[#161614] px-2.5 py-1 text-[11px] text-[#DFDDD6] transition hover:border-white/[0.22] hover:bg-[#22221F] hover:text-white"
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 20-Second Free Key Quick Guide */}
          <div className="rounded-xl border border-white/[0.08] bg-[#1A1A18] p-3.5 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[#ECEAE4]">
                No API key yet? Get one free in ~20 seconds (no credit card):
              </span>
              <span className="font-mono text-[10.5px] text-[#7FA68C]">100% Free Tier</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                onClick={() => setProvider("gemini")}
                className="flex flex-col gap-0.5 rounded-lg border border-white/[0.08] bg-[#121210] px-3 py-2 transition hover:border-white/[0.2]"
              >
                <span className="font-medium text-[#ECEAE4]">1. Gemini AI Studio ↗</span>
                <span className="text-[10.5px] text-[#8E8B82]">Sign in with Google → Create API Key</span>
              </a>
              <a
                href="https://console.groq.com/keys"
                target="_blank"
                rel="noreferrer"
                onClick={() => setProvider("groq")}
                className="flex flex-col gap-0.5 rounded-lg border border-white/[0.08] bg-[#121210] px-3 py-2 transition hover:border-white/[0.2]"
              >
                <span className="font-medium text-[#ECEAE4]">2. Groq Console ↗</span>
                <span className="text-[10.5px] text-[#8E8B82]">Fastest inference → Create API Key</span>
              </a>
              <a
                href="https://openrouter.ai/keys"
                target="_blank"
                rel="noreferrer"
                onClick={() => setProvider("openrouter")}
                className="flex flex-col gap-0.5 rounded-lg border border-white/[0.08] bg-[#121210] px-3 py-2 transition hover:border-white/[0.2]"
              >
                <span className="font-medium text-[#ECEAE4]">3. OpenRouter (:free) ↗</span>
                <span className="text-[10.5px] text-[#8E8B82]">Access multiple free models</span>
              </a>
            </div>
          </div>

          {/* Add Key Form */}
          <div className="rounded-xl border border-white/[0.08] bg-[#1A1A18] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-medium text-[#ECEAE4]">
                Add New API Key
              </span>
              <a
                href={selectedCfg.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-[#D6D3CB] underline decoration-[#C97856]/60 underline-offset-3 hover:text-white"
              >
                Get free {selectedCfg.name} key ↗
              </a>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-[#8E8B82]">Provider</label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as ProviderId)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#121210] px-3 py-2 text-sm text-[#ECEAE4] focus:border-white/30 focus:outline-none"
                >
                  {PROVIDER_ORDER.map((pid) => {
                    const cfg = getProviderConfig(pid);
                    return (
                      <option key={pid} value={pid}>
                        {cfg.name}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#8E8B82]">
                  Label (optional)
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={`${selectedCfg.name} Personal #1`}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#121210] px-3 py-2 text-sm text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-3">
              <label className="mb-1 block text-xs text-[#8E8B82]">API Key</label>
              <div className="relative flex items-center">
                <input
                  type={showInputKey ? "text" : "password"}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={selectedCfg.keyPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#121210] py-2 pl-3 pr-10 font-mono text-sm text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowInputKey((v) => !v)}
                  className="absolute right-2.5 text-[#6E6C64] hover:text-[#ECEAE4]"
                  title={showInputKey ? "Hide key" : "Show key"}
                >
                  {showInputKey ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleAddKey(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#ECEAE4] px-3.5 py-2 text-xs font-medium text-[#141413] transition hover:bg-white disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Verify &amp; Save
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => handleAddKey(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161614] px-3.5 py-2 text-xs font-medium text-[#DFDDD6] transition hover:border-white/[0.2] hover:bg-[#1E1E1B] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Without Testing
              </button>
            </div>
          </div>

          {/* Saved Keys List */}
          <div>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-[#ECEAE4]">
                Saved Keys ({keys.length})
              </h3>
              <div className="flex items-center gap-2.5">
                {keys.length > 0 && (
                  <button
                    type="button"
                    disabled={testingAll}
                    onClick={() => void handleCheckAllKeys()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1A1A18] px-2.5 py-1 text-[11px] font-medium text-[#ECEAE4] transition hover:border-white/[0.2] hover:bg-[#22221F] disabled:opacity-50"
                  >
                    {testingAll ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3 w-3 text-[#7FA68C]" />
                    )}
                    {testingAll ? "Checking all..." : "Check All Keys"}
                  </button>
                )}
                <span className="hidden text-xs text-[#6E6C64] sm:inline">
                  Rotates on 429 automatically
                </span>
              </div>
            </div>

            {keys.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] p-6 text-center text-xs text-[#6E6C64]">
                No keys saved yet. Add at least one free key above to start chatting.
              </div>
            ) : (
              <div className="space-y-2">
                {keys.map((rec) => {
                  const cfg = getProviderConfig(rec.provider);
                  const cooldownLeftSec =
                    rec.cooldownUntil && rec.cooldownUntil > nowMs
                      ? Math.ceil((rec.cooldownUntil - nowMs) / 1000)
                      : 0;
                  const siblings = keys.filter((k) => k.provider === rec.provider);
                  const siblingIdx = siblings.findIndex((k) => k.id === rec.id);

                  return (
                    <div
                      key={rec.id}
                      className="flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-[#1A1A18] p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-white/[0.08] px-2 py-0.5 text-[11px] font-medium text-[#ECEAE4]">
                            {cfg.name}
                          </span>
                          <span className="truncate text-sm font-medium text-[#ECEAE4]">
                            {rec.label}
                          </span>
                          <span className="font-mono text-xs text-[#6E6C64]">
                            {rec.keyHint}
                          </span>
                          {verifiedMap[rec.id] === true && (
                            <span className="rounded bg-[#7FA68C]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#95B6A0]">
                              Working
                            </span>
                          )}
                          {!rec.enabled && (
                            <span className="rounded bg-[#D47A7A]/15 px-1.5 py-0.5 text-[10px] text-[#E4AAAA]">
                              Disabled
                            </span>
                          )}
                          {cooldownLeftSec > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#D4A756]/15 px-1.5 py-0.5 text-[10px] tabular-nums text-[#DFC48C]">
                              <Clock className="h-3 w-3" />
                              Cooldown {cooldownLeftSec}s
                            </span>
                          )}
                        </div>
                        {rec.lastError && (
                          <p className="truncate text-[11px] text-[#E4AAAA]">
                            {rec.lastError}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {siblings.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={siblingIdx <= 0}
                              onClick={() => handleMovePriority(rec, "up")}
                              className="rounded-lg border border-white/[0.09] p-1.5 text-[#8E8B82] hover:bg-white/[0.06] hover:text-[#ECEAE4] disabled:opacity-30"
                              title="Move priority up"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={siblingIdx >= siblings.length - 1}
                              onClick={() => handleMovePriority(rec, "down")}
                              className="rounded-lg border border-white/[0.09] p-1.5 text-[#8E8B82] hover:bg-white/[0.06] hover:text-[#ECEAE4] disabled:opacity-30"
                              title="Move priority down"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}

                        {cooldownLeftSec > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await updateKeyRecord(rec.id, {
                                cooldownUntil: null,
                                lastError: undefined,
                              });
                              await onChanged();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D4A756]/30 px-2 py-1 text-[11px] text-[#DFC48C] hover:bg-[#D4A756]/10"
                            title="Clear cooldown"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={async () => {
                            await updateKeyRecord(rec.id, {
                              enabled: !rec.enabled,
                              ...(rec.enabled ? {} : { lastError: undefined }),
                            });
                            await onChanged();
                          }}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                            rec.enabled
                              ? "border-[#7FA68C]/35 bg-[#7FA68C]/12 text-[#95B6A0]"
                              : "border-white/[0.09] bg-[#161614] text-[#8E8B82]"
                          }`}
                        >
                          {rec.enabled ? "Active" : "Enable"}
                        </button>

                        <button
                          type="button"
                          disabled={testingId === rec.id}
                          onClick={() => handleTestExisting(rec)}
                          className="rounded-lg border border-white/[0.09] px-2.5 py-1 text-[11px] text-[#D6D3CB] hover:bg-white/[0.06] disabled:opacity-50"
                        >
                          {testingId === rec.id ? "..." : "Test"}
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            await deleteKeyRecord(rec.id);
                            await onChanged();
                          }}
                          className="rounded-lg border border-white/[0.08] p-1.5 text-[#6E6C64] hover:border-[#D47A7A]/35 hover:bg-[#D47A7A]/10 hover:text-[#D47A7A]"
                          title="Delete key"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Vault Lock Mode */}
          <div className="rounded-xl border border-white/[0.08] bg-[#1A1A18] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {vaultStatus.mode === "passphrase" ? (
                  <Lock className="h-4 w-4 text-[#D4A756]" />
                ) : (
                  <Unlock className="h-4 w-4 text-[#7FA68C]" />
                )}
                <div>
                  <div className="text-sm font-medium text-[#ECEAE4]">
                    Vault Security:{" "}
                    {vaultStatus.mode === "passphrase"
                      ? "Passphrase Lock"
                      : "Device-Local Auto-Unlock"}
                  </div>
                  <div className="text-xs text-[#6E6C64]">
                    {vaultStatus.mode === "passphrase"
                      ? "Requires your passphrase after reload."
                      : "Encrypted on this browser without asking a passphrase every reload."}
                  </div>
                </div>
              </div>

              {vaultStatus.mode === "passphrase" && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      lockVaultSession();
                      onLocked();
                    }}
                    className="rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#DFDDD6] hover:bg-white/[0.06]"
                  >
                    Lock Now
                  </button>
                  <button
                    type="button"
                    disabled={lockBusy}
                    onClick={handleSwitchDeviceLocal}
                    className="rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#DFDDD6] hover:bg-white/[0.06]"
                  >
                    Remove Passphrase
                  </button>
                </div>
              )}
            </div>

            {vaultStatus.mode === "device-local" && (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  placeholder="Optional: set a master passphrase (min 6 chars)"
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#121210] px-3 py-1.5 text-xs text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={lockBusy}
                  onClick={handleEnablePassphrase}
                  className="rounded-lg border border-white/[0.1] bg-[#161614] px-3 py-1.5 text-xs font-medium text-[#ECEAE4] hover:border-white/[0.2] hover:bg-[#20201D] disabled:opacity-50"
                >
                  Enable Passphrase Lock
                </button>
              </div>
            )}
          </div>

          {/* Encrypted .byok Backup & Restore */}
          <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#1A1A18] p-4">
            <div>
              <div className="text-sm font-medium text-[#ECEAE4]">
                Encrypted Backup &amp; Restore (.byok)
              </div>
              <div className="text-xs text-[#6E6C64]">
                Export all keys into an encrypted .byok file or restore onto any device.
              </div>
            </div>

            {/* Export */}
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder={
                  vaultStatus.mode === "passphrase"
                    ? "Optional: new backup passphrase (or leave blank to reuse current)"
                    : "Backup passphrase (min 6 chars, required for portable .byok)"
                }
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#121210] px-3 py-1.5 text-xs text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
              />
              <button
                type="button"
                disabled={backupBusy || keys.length === 0}
                onClick={() => void handleExportVault()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#ECEAE4] px-3 py-1.5 text-xs font-medium text-[#141413] transition hover:bg-white disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Export .byok
              </button>
            </div>

            {/* Import */}
            <div className="space-y-2 border-t border-white/[0.07] pt-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  value={importPassphrase}
                  onChange={(e) => setImportPassphrase(e.target.value)}
                  placeholder="Backup passphrase for the .byok file"
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#121210] px-3 py-1.5 text-xs text-[#ECEAE4] placeholder:text-[#6E6C64] focus:border-white/30 focus:outline-none"
                />
                <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161614] px-3 py-1.5 text-xs font-medium text-[#ECEAE4] transition hover:border-white/[0.2] hover:bg-[#20201D]">
                  <Upload className="h-3.5 w-3.5" />
                  Import .byok
                  <input
                    type="file"
                    accept=".byok,application/json"
                    disabled={backupBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        void handleImportVaultFile(f);
                        e.target.value = "";
                      }
                    }}
                    className="hidden"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-[#8E8B82]">
                <input
                  type="checkbox"
                  checked={importKeepDeviceLocal}
                  onChange={(e) => setImportKeepDeviceLocal(e.target.checked)}
                  className="rounded border-white/20 bg-[#121210] accent-[#ECEAE4]"
                />
                Switch restored vault to Device-Local auto-unlock on this browser
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
