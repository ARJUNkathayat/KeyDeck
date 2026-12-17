import type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "@/lib/rag/rag.worker";

export const EMBEDDING_MODEL_ID = "Xenova/all-MiniLM-L6-v2";

let workerInstance: Worker | null = null;
let workerFailed = false;

function getWorker(): Worker | null {
  if (typeof window === "undefined" || workerFailed) return null;
  if (!workerInstance) {
    try {
      workerInstance = new Worker(
        new URL("./rag.worker.ts", import.meta.url),
        { type: "module" }
      );
      workerInstance.onerror = () => {
        workerFailed = true;
        workerInstance = null;
      };
    } catch {
      workerFailed = true;
      return null;
    }
  }
  return workerInstance;
}

export async function embedTextsInWorker(
  texts: string[],
  onProgress?: (completed: number, total: number, stage: string) => void
): Promise<number[][] | null> {
  const worker = getWorker();
  if (!worker || texts.length === 0) return null;

  return new Promise((resolve) => {
    const reqId = crypto.randomUUID();

    const handleMessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
      const msg = ev.data;
      if (msg.id !== reqId) return;

      if (msg.type === "progress") {
        onProgress?.(msg.completed, msg.total, msg.stage);
      } else if (msg.type === "result") {
        worker.removeEventListener("message", handleMessage);
        resolve(msg.embeddings);
      } else if (msg.type === "error") {
        worker.removeEventListener("message", handleMessage);
        resolve(null);
      }
    };

    worker.addEventListener("message", handleMessage);
    const payload: WorkerInboundMessage = {
      id: reqId,
      type: "embed-batch",
      texts,
    };
    worker.postMessage(payload);
  });
}

export async function embedQueryInWorker(
  text: string,
  timeoutMs = 5_000
): Promise<number[] | null> {
  const worker = getWorker();
  if (!worker || !text.trim()) return null;

  return new Promise((resolve) => {
    const reqId = crypto.randomUUID();
    const timer = setTimeout(() => {
      worker.removeEventListener("message", handleMessage);
      resolve(null);
    }, timeoutMs);

    const handleMessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
      const msg = ev.data;
      if (msg.id !== reqId) return;
      if (msg.type === "result") {
        clearTimeout(timer);
        worker.removeEventListener("message", handleMessage);
        resolve(msg.embeddings[0] ?? null);
      } else if (msg.type === "error") {
        clearTimeout(timer);
        worker.removeEventListener("message", handleMessage);
        resolve(null);
      }
    };

    worker.addEventListener("message", handleMessage);
    const payload: WorkerInboundMessage = {
      id: reqId,
      type: "embed-query",
      text,
    };
    worker.postMessage(payload);
  });
}
