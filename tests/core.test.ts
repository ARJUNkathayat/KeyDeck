import assert from "node:assert/strict";
import test from "node:test";
import { buildBudgetedMessages, estimateTokens } from "../src/lib/memory/token-budgeter";
import { geminiAdapter } from "../src/lib/providers/gemini";
import { openAiCompatAdapter } from "../src/lib/providers/openai-compat";
import { buildDocumentAndChunks, splitTextWithOverlap } from "../src/lib/rag/chunker";
import { buildGroundedChatSystemPrompt } from "../src/lib/rag/prompts";
import { buildUnitRangeContext, retrieveRelevantChunks } from "../src/lib/rag/retriever";
import { reconstructUnitsFromChunks, splitUnitsIntoPasteParts } from "../src/lib/rag/text-export";
import { classifyProviderError, sanitizeErrorText } from "../src/lib/router/error-classifier";
import { ProxyStreamRequestSchema } from "../src/lib/validation/schemas";

test("ProxyStreamRequestSchema validates valid payload and rejects empty messages", () => {
  const ok = ProxyStreamRequestSchema.safeParse({
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    messages: [{ role: "user", content: "Hello" }],
  });
  assert.equal(ok.success, true);

  const bad = ProxyStreamRequestSchema.safeParse({
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    messages: [],
  });
  assert.equal(bad.success, false);
});

test("sanitizeErrorText strips Bearer tokens and API key prefixes", () => {
  const cleaned = sanitizeErrorText(
    "Auth failed with Bearer gsk_1234567890abcdef and key AIzaSyD-9999999999999"
  );
  assert.equal(cleaned.includes("gsk_123456"), false);
  assert.equal(cleaned.includes("AIzaSyD"), false);
  assert.equal(cleaned.includes("[REDACTED]"), true);
});

test("classifyProviderError maps 401/403/429 cleanly", () => {
  const c401 = classifyProviderError("groq", 401, "Invalid API key");
  assert.equal(c401.category, "invalid_key");
  assert.equal(c401.disableKey, true);

  const c429 = classifyProviderError("gemini", 429, "Rate limit exceeded", 30_000);
  assert.equal(c429.category, "rate_limit");
  assert.equal(c429.disableKey, false);
  assert.equal(c429.cooldownMs, 30_000);
});

test("openAiCompatAdapter builds request and parses SSE delta/done", () => {
  const spec = openAiCompatAdapter.buildStreamRequest("groq", "test-key", {
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    messages: [{ role: "user", content: "Hi" }],
  });
  assert.equal(spec.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(spec.headers.Authorization, "Bearer test-key");

  const delta = openAiCompatAdapter.parseSseDataLine(
    JSON.stringify({ choices: [{ delta: { content: "Hello" }, finish_reason: null }] })
  );
  assert.deepEqual(delta, [{ type: "delta", text: "Hello" }]);

  const thinking = openAiCompatAdapter.parseSseDataLine(
    JSON.stringify({ choices: [{ delta: { reasoning: "step 1" }, finish_reason: null }] })
  );
  assert.deepEqual(thinking, [{ type: "thinking", text: "step 1" }]);

  const done = openAiCompatAdapter.parseSseDataLine("[DONE]");
  assert.deepEqual(done, [{ type: "done" }]);
});

test("geminiAdapter extracts systemInstruction and parses Gemini SSE", () => {
  const spec = geminiAdapter.buildStreamRequest("gemini", "gem-key", {
    provider: "gemini",
    model: "gemini-2.5-flash",
    messages: [
      { role: "system", content: "Be concise." },
      { role: "user", content: "Explain TCP" },
    ],
  });
  assert.equal(
    spec.url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
  );
  assert.equal(spec.headers["x-goog-api-key"], "gem-key");
  const parsedBody = JSON.parse(spec.body);
  assert.equal(parsedBody.systemInstruction.parts[0].text, "Be concise.");
  assert.equal(parsedBody.contents[0].role, "user");

  const evs = geminiAdapter.parseSseDataLine(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: "TCP is reliable" }] }, finishReason: "STOP" }],
    })
  );
  assert.deepEqual(evs, [
    { type: "delta", text: "TCP is reliable" },
    { type: "done", finishReason: "STOP" },
  ]);
});

test("buildBudgetedMessages keeps system + pinned facts + latest turn within budget", () => {
  const history = Array.from({ length: 40 }, (_, i) => ({
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `Turn ${i}: ` + "word ".repeat(120),
  }));
  const fitted = buildBudgetedMessages({
    systemBase: "System base",
    pinnedFacts: ["Exam is tomorrow"],
    history,
    contextWindow: 4_000,
    maxOutputTokens: 1_000,
  });
  assert.equal(fitted[0].role, "system");
  assert.ok(fitted[0].content.includes("Exam is tomorrow"));
  assert.ok(fitted[fitted.length - 1].content.startsWith("Turn 39:"));
  const total = fitted.reduce((acc, m) => acc + estimateTokens(m.content), 0);
  assert.ok(total <= 3_000);
});

test("splitTextWithOverlap + buildDocumentAndChunks + BM25 retriever find exact slide", () => {
  const longText = "LSTM uses forget, input, and output gates to handle vanishing gradients. ".repeat(30);
  const slices = splitTextWithOverlap(longText);
  assert.ok(slices.length >= 2);

  const { document, chunks } = buildDocumentAndChunks({
    fileName: "dl-100.pptx",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    sizeBytes: 12000,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    parsed: {
      unitType: "slide",
      units: [
        { unitNumber: 1, unitType: "slide", title: "Course Intro", text: "Syllabus and grading policy." },
        { unitNumber: 2, unitType: "slide", title: "LSTM Gates", text: "LSTM solves vanishing gradient via cell state and forget gate." },
        { unitNumber: 3, unitType: "slide", title: "CNN Pooling", text: "Max pooling reduces spatial dimensions in feature maps." },
      ],
    },
  });

  assert.equal(document.unitCount, 3);
  assert.equal(document.syllabus[1].title, "LSTM Gates");

  const docsById = new Map([[document.id, document]]);
  const res = retrieveRelevantChunks({
    query: "How does LSTM prevent vanishing gradient with forget gate?",
    chunks,
    docsById,
    topK: 2,
  });

  assert.equal(res.citations[0].unitNumber, 2);
  assert.ok(res.contextBlock.includes("[Slide 2]"));

  const rangeRes = buildUnitRangeContext({
    document,
    chunks,
    unitNumbers: [1, 3],
  });
  assert.deepEqual(
    rangeRes.citations.map((c) => c.unitNumber),
    [1, 3]
  );

  const sys = buildGroundedChatSystemPrompt({
    documents: [document],
    contextBlock: rangeRes.contextBlock,
    examMode: true,
    strictOnly: true,
  });
  assert.ok(sys.includes("STRICT SOURCE-ONLY LOCK"));
  assert.ok(sys.includes("Not found in the uploaded slides/pages."));
  assert.ok(sys.includes("EXAM-POV STUDY FORMAT"));
  assert.ok(sys.includes("FULL DOCUMENT SYLLABUS OUTLINE"));
  assert.ok(sys.includes("Slide 2: LSTM Gates"));
  assert.ok(sys.includes("mermaid"));
});

test("overview query samples evenly across multi-slide deck", () => {
  const units = Array.from({ length: 20 }, (_, i) => ({
    unitNumber: i + 1,
    unitType: "slide" as const,
    title: `Topic ${i + 1}`,
    text: `Content for topic ${i + 1} in computer vision.`,
  }));
  const { document, chunks } = buildDocumentAndChunks({
    fileName: "cv.pptx",
    mimeType: "application/octet-stream",
    sizeBytes: 5000,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    parsed: { unitType: "slide", units },
  });
  const docsById = new Map([[document.id, document]]);
  const overview = retrieveRelevantChunks({
    query: "topics in this ppt",
    chunks,
    docsById,
    topK: 4,
  });
  const nums = overview.citations.map((c) => c.unitNumber);
  assert.equal(nums[0], 1);
  assert.ok(nums[nums.length - 1] >= 15);
});

test("reconstructUnitsFromChunks deduplicates overlap and splits into pasteable parts", () => {
  const longSlide =
    "Backpropagation through time unfolds the recurrent neural network across timesteps. ".repeat(22);
  const { chunks } = buildDocumentAndChunks({
    fileName: "rnn.pptx",
    mimeType: "application/octet-stream",
    sizeBytes: 4000,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    parsed: {
      unitType: "slide",
      units: [
        { unitNumber: 1, unitType: "slide", title: "RNN Basics", text: longSlide },
        { unitNumber: 2, unitType: "slide", title: "LSTM", text: "LSTM adds gating mechanisms." },
        { unitNumber: 3, unitType: "slide", title: "GRU", text: "GRU merges forget and input gates." },
      ],
    },
  });

  const units = reconstructUnitsFromChunks(chunks, 1, 3);
  assert.equal(units.length, 3);
  assert.ok(units[0].text.includes("=== Slide 1: RNN Basics ==="));

  const parts = splitUnitsIntoPasteParts(units, 250);
  assert.ok(parts.length >= 2);
  assert.equal(parts[0].startUnit, 1);

  const budgeted = buildBudgetedMessages({
    systemBase: "Base",
    pinnedFacts: ["Pin A"],
    rollingSummary: "Earlier we covered RNN basics.",
    history: [{ role: "user", content: "Next?" }],
    contextWindow: 4000,
    maxOutputTokens: 1000,
  });
  assert.ok(budgeted[0].content.includes("Earlier we covered RNN basics."));
});

test("multimodal image turns serialize cleanly for OpenAI-compat and Gemini", () => {
  const sampleImg = "data:image/png;base64,iVBORw0KGgo=";
  const valid = ProxyStreamRequestSchema.safeParse({
    provider: "gemini",
    model: "gemini-2.5-flash",
    messages: [{ role: "user", content: "Read formula", images: [sampleImg] }],
  });
  assert.equal(valid.success, true);

  const gemSpec = geminiAdapter.buildStreamRequest("gemini", "k", {
    provider: "gemini",
    model: "gemini-2.5-flash",
    messages: [{ role: "user", content: "Read formula", images: [sampleImg] }],
  });
  const gemBody = JSON.parse(gemSpec.body);
  assert.equal(gemBody.contents[0].parts[1].inlineData.mimeType, "image/png");
  assert.equal(gemBody.contents[0].parts[1].inlineData.data, "iVBORw0KGgo=");

  const oaiSpec = openAiCompatAdapter.buildStreamRequest("openrouter", "k", {
    provider: "openrouter",
    model: "google/gemma-4-31b-it:free",
    messages: [{ role: "user", content: "Read formula", images: [sampleImg] }],
  });
  const oaiBody = JSON.parse(oaiSpec.body);
  assert.equal(oaiBody.messages[0].content[1].type, "image_url");
  assert.equal(oaiBody.messages[0].content[1].image_url.url, sampleImg);
});

test("buildBudgetedMessages strips empty failed turns and passes ProxyStreamRequestSchema", () => {
  const budgeted = buildBudgetedMessages({
    systemBase: "System base",
    pinnedFacts: [],
    history: [
      { role: "user", content: "First question" },
      { role: "assistant", content: "" },
      { role: "assistant", content: "   \n  " },
      { role: "user", content: "Follow-up question" },
    ],
    contextWindow: 8_192,
    maxOutputTokens: 1_024,
  });

  assert.equal(
    budgeted.every((m) => m.content.trim().length > 0),
    true
  );
  assert.equal(budgeted.length, 3);

  const schemaCheck = ProxyStreamRequestSchema.safeParse({
    provider: "groq",
    model: "allam-2-7b",
    messages: budgeted,
  });
  assert.equal(schemaCheck.success, true);
});

test("classifyProviderError treats model access errors as model_unavailable without disabling keys", () => {
  const groqBlocked = classifyProviderError(
    "groq",
    403,
    "The model 'llama-3.3-70b-versatile' does not exist or you do not have access to it."
  );
  assert.equal(groqBlocked.category, "model_unavailable");
  assert.equal(groqBlocked.disableKey, false);
  assert.equal(groqBlocked.cooldownMs, 0);

  const badReq = classifyProviderError(
    "groq",
    400,
    "String must contain at least 1 character(s)"
  );
  assert.equal(badReq.cooldownMs, 0);
  assert.equal(badReq.disableKey, false);
});
