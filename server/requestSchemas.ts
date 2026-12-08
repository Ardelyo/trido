import { z } from 'zod';

/**
 * Request-body validation for /api/ai/* (B21). A failed parse is answered with
 * HTTP 400 `{ error: 'invalid_request', fields: [...] }` by `parseBody`.
 */

const MAX_PROMPT = 20_000;
const MAX_IMAGE = 26_000_000; // ~25 MB of base64 text (matches the media body limit cap)

const optStr = (max: number) =>
  z.string().max(max).nullish().transform(v => (v == null || v === '' ? undefined : v));

const objectRecord = z.record(z.string(), z.unknown());

const viewportSchema = z
  .looseObject({
    width: z.coerce.number().finite().min(1).max(100_000).default(1920),
    height: z.coerce.number().finite().min(1).max(100_000).default(1080)
  })
  .nullish()
  .transform(v => v ?? { width: 1920, height: 1080 });

const historySchema = z
  .array(
    z.object({
      role: z.string().transform(r => (r === 'model' || r === 'assistant' ? ('model' as const) : ('user' as const))),
      text: z.string().max(MAX_PROMPT).default('')
    })
  )
  .max(200)
  .nullish()
  .transform(v => v ?? []);

const pageContextSchema = z
  .looseObject({
    current: z.coerce.number().finite().default(1),
    total: z.coerce.number().finite().default(1)
  })
  .nullish()
  .transform(v => (v == null ? undefined : { current: v.current, total: v.total }));

const providerFields = {
  aiPreference: optStr(32),
  geminiApiKey: optStr(512),
  ollamaBaseUrl: optStr(512),
  selectedGeminiModel: optStr(128),
  selectedOllamaModel: optStr(128),
  selectedVertexModel: optStr(128),
  sessionId: optStr(128)
};

export const generateSchema = z.object({
  prompt: z.string().max(MAX_PROMPT),
  canvasImageBase64: z.string().max(MAX_IMAGE).nullish().transform(v => v ?? ''),
  highResInputImage: z.string().max(MAX_IMAGE).nullish().transform(v => v ?? null),
  canvasObjects: z.array(objectRecord).max(5000).nullish().transform(v => v ?? []),
  viewport: viewportSchema,
  history: historySchema,
  pageContext: pageContextSchema,
  domElements: objectRecord.nullish().transform(v => v ?? {}),
  intent: optStr(32),
  /** Compact JSON text of the client's board measurements (only used with intent 'self_correct'). */
  boardObservation: optStr(4096),
  forceTools: z.boolean().nullish().transform(v => v ?? undefined),
  lessonContext: objectRecord.nullish().transform(v => v ?? undefined),
  ...providerFields
});
export type GenerateRequest = z.infer<typeof generateSchema>;

export const TOOL_IDS = ['mindmap', 'quiz', 'website', 'summary'] as const;

export const toolContentSchema = z.object({
  toolId: z.enum(TOOL_IDS),
  prompt: z.string().max(MAX_PROMPT),
  ...providerFields
});
export type ToolContentRequest = z.infer<typeof toolContentSchema>;

export const transcribeSchema = z.object({
  base64Audio: z.string().min(1).max(MAX_IMAGE),
  language: z
    .string()
    .regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$|^auto$/)
    .nullish()
    .transform(v => v ?? 'auto'),
  ...providerFields
});
export type TranscribeRequest = z.infer<typeof transcribeSchema>;

export const statusSchema = z.object({
  aiPreference: optStr(32),
  geminiApiKey: optStr(512),
  ollamaBaseUrl: optStr(512),
  selectedOllamaModel: optStr(128),
  selectedVertexModel: optStr(128),
  selectedGeminiModel: optStr(128)
});
export type StatusRequest = z.infer<typeof statusSchema>;

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; fields: string[] };

/** Parses `body` (undefined -> {}). On failure returns the offending field paths only (never values). */
export const parseBody = <S extends z.ZodType>(schema: S, body: unknown): ParseResult<z.infer<S>> => {
  const result = schema.safeParse(body ?? {});
  if (result.success) return { ok: true, data: result.data };
  const fields = Array.from(new Set(result.error.issues.map(i => i.path.join('.') || '(body)'))).slice(0, 10);
  return { ok: false, fields };
};

/**
 * Extracts mime type + raw base64 from an audio data URL (also with codec parameters,
 * e.g. `data:audio/webm;codecs=opus;base64,...`). Falls back to audio/webm.
 */
export const parseAudioDataUrl = (input: string): { mimeType: string; data: string } => {
  const m = input.match(/^data:(audio\/[a-zA-Z0-9+.-]+)(?:;[a-zA-Z0-9=._+-]+)*;base64,/);
  if (!m) return { mimeType: 'audio/webm', data: input };
  return { mimeType: m[1], data: input.slice(m[0].length) };
};
