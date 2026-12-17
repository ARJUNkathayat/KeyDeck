import { getProviderAdapter } from "@/lib/providers";
import { classifyProviderError, sanitizeErrorText } from "@/lib/router/error-classifier";
import { VerifyKeyRequestSchema } from "@/lib/validation/schemas";

export const runtime = "edge";

export async function POST(req: Request): Promise<Response> {
  const apiKey = req.headers.get("x-byok-key")?.trim();
  if (!apiKey) {
    return Response.json(
      { valid: false, error: "Missing x-byok-key header." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return Response.json(
      { valid: false, error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const parsed = VerifyKeyRequestSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return Response.json(
      { valid: false, error: "Unsupported provider." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { provider, model } = parsed.data;
  const adapter = getProviderAdapter(provider);
  const spec = adapter.buildVerifyRequest(provider, apiKey, model);

  try {
    const res = await fetch(spec.url, {
      method: spec.method,
      headers: spec.headers,
      body: spec.body,
      signal: req.signal,
    });

    if (res.ok) {
      return Response.json(
        { valid: true },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const rawErr = await res.text().catch(() => "");
    const classified = classifyProviderError(provider, res.status, sanitizeErrorText(rawErr));
    return Response.json(
      { valid: false, error: classified.userMessage },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? sanitizeErrorText(err.message) : "Connection failed";
    return Response.json(
      { valid: false, error: msg },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}
