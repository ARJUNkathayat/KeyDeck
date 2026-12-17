/// <reference lib="webworker" />

export type WorkerInboundMessage =
  | { id: string; type: "embed-batch"; texts: string[] }
  | { id: string; type: "embed-query"; text: string };

export type WorkerOutboundMessage =
  | { id: string; type: "progress"; completed: number; total: number; stage: string }
  | { id: string; type: "result"; embeddings: number[][] }
  | { id: string; type: "error"; message: string };

type ExtractorFn = (
  text: string | string[],
  options: { pooling: "mean"; normalize: boolean }
) => Promise<{ tolist: () => number[][] }>;

let extractorPromise: Promise<ExtractorFn> | null = null;

async function getExtractor(): Promise<ExtractorFn> {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.allowLocalModels = false;
      const pipe = await pipeline(
        "feature-extraction",
        "Xenova/all-MiniLM-L6-v2",
        { dtype: "q8" }
      );
      return pipe as unknown as ExtractorFn;
    })();
  }
  return extractorPromise;
}

self.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;

  try {
    if (msg.type === "embed-query") {
      const extractor = await getExtractor();
      const out = await extractor(msg.text, { pooling: "mean", normalize: true });
      const vectors = out.tolist();
      const reply: WorkerOutboundMessage = {
        id: msg.id,
        type: "result",
        embeddings: vectors,
      };
      self.postMessage(reply);
      return;
    }

    if (msg.type === "embed-batch") {
      const progressInit: WorkerOutboundMessage = {
        id: msg.id,
        type: "progress",
        completed: 0,
        total: msg.texts.length,
        stage: "Loading in-browser embedding model...",
      };
      self.postMessage(progressInit);

      const extractor = await getExtractor();
      const embeddings: number[][] = [];
      const batchSize = 8;

      for (let i = 0; i < msg.texts.length; i += batchSize) {
        const batch = msg.texts.slice(i, i + batchSize);
        const out = await extractor(batch, { pooling: "mean", normalize: true });
        const rows = out.tolist();
        for (const r of rows) {
          embeddings.push(r);
        }
        const progressUpdate: WorkerOutboundMessage = {
          id: msg.id,
          type: "progress",
          completed: Math.min(msg.texts.length, i + batch.length),
          total: msg.texts.length,
          stage: "Indexing document vectors locally...",
        };
        self.postMessage(progressUpdate);
      }

      const doneMsg: WorkerOutboundMessage = {
        id: msg.id,
        type: "result",
        embeddings,
      };
      self.postMessage(doneMsg);
    }
  } catch (err) {
    const errReply: WorkerOutboundMessage = {
      id: msg.id,
      type: "error",
      message:
        err instanceof Error ? err.message : "In-browser embedding worker failed.",
    };
    self.postMessage(errReply);
  }
};
