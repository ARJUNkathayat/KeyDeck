import { z } from "zod";

export const ProviderIdSchema = z.enum([
  "openrouter",
  "groq",
  "gemini",
  "cerebras",
  "mistral",
]);

const ImageDataUrlSchema = z
  .string()
  .max(4_000_000)
  .regex(
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/,
    "Invalid image data URL format."
  );

export const ChatTurnSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().min(1).max(400_000),
  images: z.array(ImageDataUrlSchema).max(3).optional(),
});

export const ProxyStreamRequestSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1).max(160),
  messages: z.array(ChatTurnSchema).min(1).max(200),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(32768).optional(),
});

export type ProxyStreamRequest = z.infer<typeof ProxyStreamRequestSchema>;

export const VerifyKeyRequestSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1).max(160).optional(),
});

export type VerifyKeyRequest = z.infer<typeof VerifyKeyRequestSchema>;

export const ByokVaultExportSchema = z.object({
  formatVersion: z.literal(1),
  exportedAt: z.number(),
  vaultMeta: z.object({
    id: z.literal("primary"),
    mode: z.enum(["passphrase", "device-local"]),
    salt: z.string().optional(),
    kdfIterations: z.number().int().positive().optional(),
    wrappedMasterKey: z.string().optional(),
    wrapIv: z.string().optional(),
    verifierCiphertext: z.string().min(1),
    verifierIv: z.string().min(1),
    updatedAt: z.number(),
  }),
  keys: z.array(
    z.object({
      id: z.string().min(1),
      provider: ProviderIdSchema,
      label: z.string(),
      ciphertext: z.string().min(1),
      iv: z.string().min(1),
      keyHint: z.string(),
      priority: z.number(),
      enabled: z.boolean(),
      cooldownUntil: z.number().nullable(),
      lastError: z.string().optional(),
      lastUsedAt: z.number().optional(),
      createdAt: z.number(),
    })
  ),
});

export type ByokVaultExport = z.infer<typeof ByokVaultExportSchema>;
