/**
 * Pure helpers for telemetry configuration safety (S8) and spreadsheet formula injection (S17).
 */

export const WEBHOOK_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
export const SHEET_ID_RE = /^[A-Za-z0-9_-]+$/;
const SHEET_NAME_MAX = 100;
const SHEET_ID_MAX = 128;
const WEBHOOK_MAX = 300;

export const isValidWebhookUrl = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= WEBHOOK_MAX && WEBHOOK_URL_RE.test(value);

export const isValidSheetId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= SHEET_ID_MAX && SHEET_ID_RE.test(value);

const isValidSheetName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= SHEET_NAME_MAX &&
  // eslint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(value);

/** Masks a webhook URL for display; the real URL is a write capability and is never returned. */
export const maskWebhookUrl = (value?: string | null): string => {
  if (!value) return '';
  const m = value.match(/^(https:\/\/script\.google\.com\/macros\/s\/)([A-Za-z0-9_-]+)(\/exec)$/);
  if (!m) return '••••';
  const id = m[2];
  const head = id.slice(0, 4);
  return `${m[1]}${head}…${m[3]}`;
};

/** True if `value` is the masked placeholder produced by maskWebhookUrl (clients may echo it back). */
export const isMaskedWebhookPlaceholder = (value: unknown): boolean =>
  typeof value === 'string' && (value === '••••' || /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{0,4}…\/exec$/.test(value));

export interface TelemetryConfigInput {
  googleSheetId?: string;
  googleSheetName?: string;
  googleSheetWebhookUrl?: string;
  autoSync?: boolean;
}

export type TelemetryConfigValidation =
  | { ok: true; value: TelemetryConfigInput }
  | { ok: false; error: string; field: string };

/**
 * Validates a POST /telemetry/config body. Unknown keys are dropped. Empty string clears a field.
 * The masked webhook placeholder is treated as "unchanged".
 */
export const validateTelemetryConfigInput = (body: unknown): TelemetryConfigValidation => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'invalid_request', field: 'body' };
  }
  const b = body as Record<string, unknown>;
  const value: TelemetryConfigInput = {};

  if (b.googleSheetId !== undefined) {
    if (b.googleSheetId === '' || b.googleSheetId === null) value.googleSheetId = '';
    else if (isValidSheetId(b.googleSheetId)) value.googleSheetId = b.googleSheetId;
    else return { ok: false, error: 'invalid_sheet_id', field: 'googleSheetId' };
  }
  if (b.googleSheetName !== undefined) {
    if (b.googleSheetName === '' || b.googleSheetName === null) value.googleSheetName = '';
    else if (isValidSheetName(b.googleSheetName)) value.googleSheetName = b.googleSheetName;
    else return { ok: false, error: 'invalid_sheet_name', field: 'googleSheetName' };
  }
  if (b.googleSheetWebhookUrl !== undefined && !isMaskedWebhookPlaceholder(b.googleSheetWebhookUrl)) {
    if (b.googleSheetWebhookUrl === '' || b.googleSheetWebhookUrl === null) value.googleSheetWebhookUrl = '';
    else if (isValidWebhookUrl(b.googleSheetWebhookUrl)) value.googleSheetWebhookUrl = b.googleSheetWebhookUrl;
    else return { ok: false, error: 'invalid_webhook_url', field: 'googleSheetWebhookUrl' };
  }
  if (b.autoSync !== undefined) {
    if (typeof b.autoSync !== 'boolean') return { ok: false, error: 'invalid_auto_sync', field: 'autoSync' };
    value.autoSync = b.autoSync;
  }
  return { ok: true, value };
};

/** Prefixes `'` to cells that spreadsheets would interpret as formulas (= + - @ TAB CR). */
export const neutralizeFormula = <T>(cell: T): T | string => {
  if (typeof cell !== 'string') return cell;
  return /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
};

/** Neutralises every string value of a flat row object. */
export const neutralizeRow = <T extends Record<string, unknown>>(row: T): T => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = neutralizeFormula(v);
  return out as T;
};
