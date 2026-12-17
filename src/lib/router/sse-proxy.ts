import { getProviderAdapter } from "@/lib/providers";
import { sanitizeErrorText } from "@/lib/router/error-classifier";
import type { ProxyStreamRequest } from "@/lib/validation/schemas";

function extractUpstreamErrorMessage(rawText: string, fallback: string): string {
  if (!rawText) return fallback;
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") return sanitizeErrorText(parsed.error);
    if (parsed.error?.message) return sanitizeErrorText(parsed.error.message);
    if (parsed.message) return sanitizeErrorText(parsed.message);
  } catch {
    // Not JSON; sanitize raw text
  }
  return sanitizeErrorText(rawText) || fallback;
}

function encodeSseEvent(event: string, data: unknown): Uint8Array {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  return new TextEncoder().encode(payload);
}

/**
 * Relays a single provider streaming completion request into normalized BYOK SSE frames.
 */
export async function relayUpstreamSse(
  req: Request,
  apiKey: string,
  payload: ProxyStreamRequest,
  extraHeaders?: Record<string, string>
): Promise<Response> {
  const adapter = getProviderAdapter(payload.provider);
  const spec = adapter.buildStreamRequest(payload.provider, apiKey, payload);

  let upstream: Response;
  try {
    upstream = await fetch(spec.url, {
      method: "POST",
      headers: spec.headers,
      body: spec.body,
      signal: req.signal,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? sanitizeErrorText(err.message) : "Upstream unreachable";
    return Response.json(
      { error: msg },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!upstream.ok) {
    const rawErr = await upstream.text().catch(() => "");
    const message = extractUpstreamErrorMessage(rawErr, upstream.statusText);
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) {
      headers["Retry-After"] = retryAfter;
    }
    return Response.json({ error: message }, { status: upstream.status, headers });
  }

  if (!upstream.body) {
    return Response.json(
      { error: "Upstream returned an empty stream." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  const upstreamReader = upstream.body.getReader();
  const decoder = new TextDecoder();

  const normalizedStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";
      let sentDone = false;

      try {
        while (true) {
          const { done, value } = await upstreamReader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(":")) continue;
            if (!trimmed.startsWith("data:")) continue;

            const dataStr = trimmed.slice(5).trimStart();
            const events = adapter.parseSseDataLine(dataStr);

            for (const ev of events) {
              if (ev.type === "delta") {
                controller.enqueue(encodeSseEvent("delta", { text: ev.text }));
              } else if (ev.type === "thinking") {
                controller.enqueue(encodeSseEvent("thinking", { text: ev.text }));
              } else if (ev.type === "error") {
                controller.enqueue(
                  encodeSseEvent("error", {
                    status: ev.status,
                    message: sanitizeErrorText(ev.message),
                  })
                );
              } else if (ev.type === "done" && !sentDone) {
                sentDone = true;
                controller.enqueue(
                  encodeSseEvent("done", { finishReason: ev.finishReason ?? "stop" })
                );
              }
            }
          }
        }

        if (!sentDone) {
          controller.enqueue(encodeSseEvent("done", { finishReason: "stop" }));
        }
        controller.close();
      } catch (err) {
        if (!req.signal.aborted) {
          const msg =
            err instanceof Error ? sanitizeErrorText(err.message) : "Stream read failed";
          controller.enqueue(encodeSseEvent("error", { status: 502, message: msg }));
        }
        controller.close();
      } finally {
        upstreamReader.releaseLock();
      }
    },
    cancel() {
      void upstreamReader.cancel();
    },
  });

  return new Response(normalizedStream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      ...extraHeaders,
    },
  });
}
