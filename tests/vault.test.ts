import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { GET as demoGet, POST as demoPost } from "../src/app/api/demo/route";
import { POST as streamPost } from "../src/app/api/chat/stream/route";
import { GET as modelsGet } from "../src/app/api/models/route";
import {
  decryptKeySecret,
  encryptKeySecret,
  ensureVaultReady,
  exportEncryptedVaultBackup,
  importEncryptedVaultBackup,
  KDF_ITERATIONS,
  lockVaultSession,
  switchToDeviceLocalMode,
  switchToPassphraseMode,
  unlockVaultWithPassphrase,
} from "../src/lib/crypto/vault";
import { invalidateLiveModelsCache } from "../src/lib/providers/live-models";
import { listDecryptedKeys, listKeyRecords, saveApiKey } from "../src/lib/db/repositories";
import { getByokDb } from "../src/lib/db/schema";
import {
  checkSlidingWindowRateLimit,
  resetRateLimiterForTests,
} from "../src/lib/router/server-rate-limit";
import {
  resetRouterSessionCachesForTests,
  runRoutedChatStream,
} from "../src/lib/router/smart-router";

async function clearVaultStores() {
  const db = await getByokDb();
  const tx = db.transaction(["vault_meta", "keys"], "readwrite");
  await tx.objectStore("vault_meta").clear();
  await tx.objectStore("keys").clear();
  await tx.done;
  lockVaultSession();
}

test("Priority 1: .byok vault export/import round-trip from device-local and passphrase modes", async () => {
  await clearVaultStores();
  await ensureVaultReady();

  await saveApiKey({
    provider: "groq",
    label: "Test Groq",
    apiKey: "gsk_test_secret_123456789",
  });
  await saveApiKey({
    provider: "gemini",
    label: "Test Gemini",
    apiKey: "AIzaSyTestSecretKey987654",
  });

  await assert.rejects(
    () => exportEncryptedVaultBackup(""),
    /backup passphrase/i
  );

  const exportedDeviceBackup = await exportEncryptedVaultBackup("backup-pass-1");
  const parsedBackup = JSON.parse(exportedDeviceBackup);
  assert.equal(parsedBackup.formatVersion, 1);
  assert.equal(parsedBackup.keys.length, 2);
  assert.equal(exportedDeviceBackup.includes("gsk_test_secret_123456789"), false);

  await clearVaultStores();

  await assert.rejects(
    () =>
      importEncryptedVaultBackup(
        JSON.stringify({ ...parsedBackup, formatVersion: 99 }),
        "backup-pass-1"
      ),
    /Invalid .byok format/i
  );

  await assert.rejects(
    () => importEncryptedVaultBackup(exportedDeviceBackup, "wrong-pass"),
    /Incorrect backup passphrase/i
  );

  const imported = await importEncryptedVaultBackup(
    exportedDeviceBackup,
    "backup-pass-1"
  );
  assert.equal(imported.importedCount, 2);
  assert.equal(imported.mode, "passphrase");

  const restoredKeys = await listDecryptedKeys();
  assert.equal(restoredKeys.length, 2);
  assert.equal(
    restoredKeys.find((k) => k.record.provider === "groq")?.apiKey,
    "gsk_test_secret_123456789"
  );

  const exportedPassBackup = await exportEncryptedVaultBackup();
  await clearVaultStores();

  const restoredLocal = await importEncryptedVaultBackup(
    exportedPassBackup,
    "backup-pass-1",
    { keepDeviceLocal: true }
  );
  assert.equal(restoredLocal.importedCount, 2);
  assert.equal(restoredLocal.mode, "device-local");
});

test("Priority 2: vault encrypt/decrypt round-trip, mode switches, wrong-passphrase, and verifier mismatch", async () => {
  await clearVaultStores();
  await ensureVaultReady();

  // encryptKeySecret / decryptKeySecret round-trip
  const secret = "sk-or-v1-roundtrip-secret-key-999";
  const enc = await encryptKeySecret(secret);
  assert.equal(enc.keyHint, "sk-or..._999".slice(0, 5) + "..." + secret.slice(-4));
  const dec = await decryptKeySecret({
    id: "k1",
    provider: "openrouter",
    label: "OR",
    ciphertext: enc.ciphertext,
    iv: enc.iv,
    keyHint: enc.keyHint,
    priority: 1,
    enabled: true,
    cooldownUntil: null,
    createdAt: Date.now(),
  });
  assert.equal(dec, secret);

  // Save a real key and switch to passphrase mode (verifies 600,000 PBKDF2 iterations)
  await saveApiKey({ provider: "groq", label: "Groq A", apiKey: "gsk_roundtrip_111" });
  await switchToPassphraseMode("strong-passphrase-1");

  const db = await getByokDb();
  const metaAfterPass = await db.get("vault_meta", "primary");
  assert.equal(metaAfterPass?.mode, "passphrase");
  assert.equal(metaAfterPass?.kdfIterations, 600_000);
  assert.equal(KDF_ITERATIONS, 600_000);

  // Wrong passphrase rejection
  lockVaultSession();
  const wrongOk = await unlockVaultWithPassphrase("wrong-passphrase");
  assert.equal(wrongOk, false);

  // Correct passphrase unlocks
  const rightOk = await unlockVaultWithPassphrase("strong-passphrase-1");
  assert.equal(rightOk, true);

  // Verifier mismatch handling (tampered verifierCiphertext)
  const currentMeta = await db.get("vault_meta", "primary");
  assert.ok(currentMeta);
  const tampered = new Uint8Array(currentMeta.verifierCiphertext.slice(0));
  tampered[0] ^= 0xff;
  await db.put("vault_meta", {
    ...currentMeta,
    verifierCiphertext: tampered.buffer,
  });
  lockVaultSession();
  const tamperedOk = await unlockVaultWithPassphrase("strong-passphrase-1");
  assert.equal(tamperedOk, false);

  // Restore valid verifier and test switchToDeviceLocalMode
  await db.put("vault_meta", currentMeta);
  assert.equal(await unlockVaultWithPassphrase("strong-passphrase-1"), true);
  await switchToDeviceLocalMode();
  const metaLocal = await db.get("vault_meta", "primary");
  assert.equal(metaLocal?.mode, "device-local");
  const keysAfterSwitch = await listDecryptedKeys();
  assert.equal(keysAfterSwitch[0]?.apiKey, "gsk_roundtrip_111");
});

test("Priority 2: legacy 210,000-iteration passphrase vault migrates automatically to 600,000 on unlock", async () => {
  await clearVaultStores();
  await ensureVaultReady();
  await saveApiKey({ provider: "mistral", label: "Legacy", apiKey: "mis_legacy_secret" });

  // Build an authentic 210k-iteration vault record and store it as legacy
  const legacyPass = "legacy-pass-210k";
  await switchToPassphraseMode(legacyPass);
  const db = await getByokDb();
  const meta600 = await db.get("vault_meta", "primary");
  assert.ok(meta600?.salt && meta600.wrapIv && meta600.wrappedMasterKey);

  // Re-wrap under 210k iterations to simulate a pre-upgrade vault
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(legacyPass),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  const wrapKey210 = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: meta600.salt, iterations: 210_000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"]
  );
  const wrapKey600 = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: meta600.salt, iterations: 600_000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"]
  );
  const rawMaster = await crypto.subtle.unwrapKey(
    "raw",
    meta600.wrappedMasterKey,
    wrapKey600,
    { name: "AES-GCM", iv: meta600.wrapIv },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
  const legacyWrapped = await crypto.subtle.wrapKey(
    "raw",
    rawMaster,
    wrapKey210,
    { name: "AES-GCM", iv: meta600.wrapIv }
  );

  await db.put("vault_meta", {
    ...meta600,
    kdfIterations: 210_000,
    wrappedMasterKey: legacyWrapped,
  });

  lockVaultSession();
  const migratedUnlock = await unlockVaultWithPassphrase(legacyPass);
  assert.equal(migratedUnlock, true);

  const upgradedMeta = await db.get("vault_meta", "primary");
  assert.equal(upgradedMeta?.kdfIterations, 600_000);

  // Confirm subsequent unlock works at 600,000 and keys remain readable
  lockVaultSession();
  assert.equal(await unlockVaultWithPassphrase(legacyPass), true);
  const decrypted = await listDecryptedKeys();
  assert.equal(decrypted[0]?.apiKey, "mis_legacy_secret");
});

test("Priority 2: sliding-window rate limiter and API routes return 429 with Retry-After on breach", async () => {
  resetRateLimiterForTests();

  // Unit check of sliding window reset after window expires
  for (let i = 0; i < 3; i += 1) {
    const r = checkSlidingWindowRateLimit({
      key: "unit:ip1",
      limit: 3,
      windowMs: 10_000,
      nowMs: 1_000 + i * 100,
    });
    assert.equal(r.allowed, true);
  }
  const blocked = checkSlidingWindowRateLimit({
    key: "unit:ip1",
    limit: 3,
    windowMs: 10_000,
    nowMs: 2_000,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  const afterWindow = checkSlidingWindowRateLimit({
    key: "unit:ip1",
    limit: 3,
    windowMs: 10_000,
    nowMs: 12_500,
  });
  assert.equal(afterWindow.allowed, true);

  // Route handler check: GET /api/models returns 429 + Retry-After after 30 hits
  resetRateLimiterForTests();
  for (let i = 0; i < 30; i += 1) {
    const res = await modelsGet(
      new Request("http://localhost/api/models?provider=groq", {
        headers: { "x-forwarded-for": "203.0.113.10" },
      })
    );
    assert.equal(res.status, 200);
  }
  const throttledModels = await modelsGet(
    new Request("http://localhost/api/models?provider=groq", {
      headers: { "x-forwarded-for": "203.0.113.10" },
    })
  );
  assert.equal(throttledModels.status, 429);
  assert.ok(Number(throttledModels.headers.get("Retry-After")) >= 1);

  // Route handler check: POST /api/chat/stream returns 429 + Retry-After after 60 hits
  resetRateLimiterForTests();
  for (let i = 0; i < 60; i += 1) {
    const res = await streamPost(
      new Request("http://localhost/api/chat/stream", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.7" },
      })
    );
    // Without x-byok-key header, allowed calls return 401 cleanly before rate limit breach
    assert.equal(res.status, 401);
  }
  const throttledStream = await streamPost(
    new Request("http://localhost/api/chat/stream", {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.7" },
    })
  );
  assert.equal(throttledStream.status, 429);
  assert.ok(Number(throttledStream.headers.get("Retry-After")) >= 1);
});

test("Router regression: OpenRouter per-model 429 failover keeps key alive & Groq unavailable models are cached", async () => {
  await clearVaultStores();
  await ensureVaultReady();
  invalidateLiveModelsCache();
  resetRouterSessionCachesForTests();

  await saveApiKey({
    provider: "openrouter",
    label: "openrouter #1",
    apiKey: "sk-or-v1-test1234567890",
  });
  await saveApiKey({
    provider: "groq",
    label: "groq #1",
    apiKey: "gsk_test1234567890",
  });

  const calledModels: string[] = [];
  const origFetch = globalThis.fetch;

  const makeSseResponse = (text: string) => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(`event: delta\ndata: ${JSON.stringify({ text })}\n\n`)
        );
        controller.enqueue(encoder.encode(`event: done\ndata: {}\n\n`));
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/models")) {
      // Simulate offline/default fallback so registry models run
      return new Response(JSON.stringify({ models: [], source: "defaults" }), { status: 200 });
    }
    if (url === "/api/chat/stream") {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        provider: string;
        model: string;
      };
      calledModels.push(`${payload.provider}:${payload.model}`);

      // First OpenRouter model hits upstream 429; second OpenRouter model succeeds
      if (payload.provider === "openrouter" && payload.model === "openrouter/free") {
        return new Response(
          JSON.stringify({ error: "Rate limit hit on upstream" }),
          { status: 429, headers: { "Retry-After": "45" } }
        );
      }
      if (payload.provider === "openrouter") {
        return makeSseResponse("OpenRouter sibling answered.");
      }

      // First 3 Groq defaults blocked; allam-2-7b succeeds
      if (payload.provider === "groq" && payload.model !== "allam-2-7b") {
        return new Response(
          JSON.stringify({
            error: `The model '${payload.model}' does not exist or you do not have access to it.`,
          }),
          { status: 404 }
        );
      }
      return makeSseResponse("Groq permitted model answered.");
    }
    throw new Error(`Unexpected fetch URL in test: ${url}`);
  }) as typeof fetch;

  try {
    // 1. OpenRouter hits 429 on model #1 -> stays on OpenRouter key and succeeds on sibling model #2
    const orRes = await runRoutedChatStream({
      preferredProvider: "openrouter",
      preferredModel: "openrouter/free",
      systemPrompt: "Be helpful",
      pinnedFacts: [],
      history: [{ role: "user", content: "List topics" }],
      onDelta: () => {},
    });
    assert.equal(orRes.answeredBy.provider, "openrouter");
    assert.notEqual(orRes.answeredBy.model, "openrouter/free");
    assert.equal(orRes.answeredBy.failovers, 1);

    // Key must NOT be put into full-key cooldown after single OpenRouter model 429
    const recordsAfterOr = await listKeyRecords();
    const orRec = recordsAfterOr.find((r) => r.provider === "openrouter");
    assert.equal(orRec?.cooldownUntil ?? null, null);

    // 2. Groq skips org-blocked models cleanly down to allam-2-7b, and remembers blocked models on next call
    calledModels.length = 0;
    const groqRes1 = await runRoutedChatStream({
      preferredProvider: "groq",
      systemPrompt: "Be helpful",
      pinnedFacts: [],
      history: [{ role: "user", content: "List topics" }],
      onDelta: () => {},
    });
    assert.equal(groqRes1.answeredBy.model, "allam-2-7b");
    const firstCallCount = calledModels.length;
    assert.ok(firstCallCount >= 4);

    calledModels.length = 0;
    const groqRes2 = await runRoutedChatStream({
      preferredProvider: "groq",
      systemPrompt: "Be helpful",
      pinnedFacts: [],
      history: [{ role: "user", content: "Second prompt" }],
      onDelta: () => {},
    });
    assert.equal(groqRes2.answeredBy.model, "allam-2-7b");
    assert.equal(calledModels.length, 1);
  } finally {
    globalThis.fetch = origFetch;
    invalidateLiveModelsCache();
    resetRouterSessionCachesForTests();
  }
});

test("Guest Demo API: disabled when env unset, and enforces 5/day IP cap when DEMO_GROQ_API_KEY is set", async () => {
  const prevGroq = process.env.DEMO_GROQ_API_KEY;
  const prevGem = process.env.DEMO_GEMINI_API_KEY;
  const prevOr = process.env.DEMO_OPENROUTER_API_KEY;
  delete process.env.DEMO_GROQ_API_KEY;
  delete process.env.DEMO_GEMINI_API_KEY;
  delete process.env.DEMO_OPENROUTER_API_KEY;

  try {
    const disabledRes = await demoGet(new Request("http://localhost/api/demo"));
    const disabledJson = (await disabledRes.json()) as { enabled: boolean };
    assert.equal(disabledJson.enabled, false);

    const postDisabled = await demoPost(
      new Request("http://localhost/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.55" },
        body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
      })
    );
    assert.equal(postDisabled.status, 503);

    process.env.DEMO_GROQ_API_KEY = "gsk_demo_test_key";
    resetRateLimiterForTests();

    const enabledRes = await demoGet(new Request("http://localhost/api/demo"));
    const enabledJson = (await enabledRes.json()) as {
      enabled: boolean;
      provider: string;
      limit: number;
    };
    assert.equal(enabledJson.enabled, true);
    assert.equal(enabledJson.provider, "groq");
    assert.equal(enabledJson.limit, 5);

    for (let i = 0; i < 5; i += 1) {
      const r = await demoPost(
        new Request("http://localhost/api/demo", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.55" },
          body: "not-json",
        })
      );
      // Rate limit passes (400 JSON error proves request passed rate limit check)
      assert.equal(r.status, 400);
    }

    const sixth = await demoPost(
      new Request("http://localhost/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.55" },
        body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
      })
    );
    assert.equal(sixth.status, 429);
    assert.ok(Number(sixth.headers.get("Retry-After")) >= 1);
  } finally {
    if (prevGroq !== undefined) process.env.DEMO_GROQ_API_KEY = prevGroq;
    else delete process.env.DEMO_GROQ_API_KEY;
    if (prevGem !== undefined) process.env.DEMO_GEMINI_API_KEY = prevGem;
    else delete process.env.DEMO_GEMINI_API_KEY;
    if (prevOr !== undefined) process.env.DEMO_OPENROUTER_API_KEY = prevOr;
    else delete process.env.DEMO_OPENROUTER_API_KEY;
    resetRateLimiterForTests();
  }
});
