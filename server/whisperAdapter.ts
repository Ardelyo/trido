import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createLogger } from '../utils/logger';
import { AiRequestError } from './aiErrors';

const getScriptDir = (): string => {
  if (typeof __dirname !== 'undefined') return __dirname;
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return path.join(process.cwd(), 'server');
  }
};

const execFileAsync = promisify(execFile);
const logger = createLogger('whisper');

export interface WhisperTranscriptionResult {
  success: boolean;
  text?: string;
  language?: string;
  language_probability?: number;
  duration?: number;
  error?: string;
}

// ── Python resolution (python3 first, then python) ───────────────────────────
const PYTHON_CANDIDATES = ['python3', 'python'];
const FALLBACK_RECHECK_MS = 60_000;

interface PythonResolution { command: string | null; hasWhisper: boolean; at: number }
let pythonResolution: Promise<PythonResolution> | null = null;

const runPython = async (command: string, code: string, timeout = 15000): Promise<string | null> => {
  try {
    const { stdout } = await execFileAsync(command, ['-c', code], { timeout });
    return stdout.trim();
  } catch {
    return null;
  }
};

const detectPython = async (): Promise<PythonResolution> => {
  let firstRunnable: string | null = null;
  for (const command of PYTHON_CANDIDATES) {
    const ok = await runPython(command, 'import faster_whisper; print("ok")');
    if (ok && ok.includes('ok')) return { command, hasWhisper: true, at: Date.now() };
    if (!firstRunnable && (await runPython(command, 'print("py")', 5000)) !== null) {
      firstRunnable = command;
    }
  }
  return { command: firstRunnable, hasWhisper: false, at: Date.now() };
};

/**
 * Resolves the interpreter once and caches it. A positive result (faster_whisper importable) is cached
 * for the process lifetime; a negative result is re-checked at most once a minute.
 */
const resolvePython = async (): Promise<PythonResolution> => {
  if (pythonResolution) {
    const current = await pythonResolution;
    if (current.hasWhisper || Date.now() - current.at < FALLBACK_RECHECK_MS) return current;
  }
  pythonResolution = detectPython();
  return pythonResolution;
};

/** Test hook: forget the cached interpreter. */
export const __resetWhisperCache = () => { pythonResolution = null; };

/**
 * Checks if Python and faster-whisper are available on the host machine.
 */
export const isWhisperAvailable = async (): Promise<boolean> => {
  try {
    return (await resolvePython()).hasWhisper;
  } catch {
    return false;
  }
};

// ── Bounded concurrency (simple semaphore) ───────────────────────────────────
const MAX_CONCURRENT_TRANSCRIPTIONS = 2;
let activeTranscriptions = 0;
const waiters: Array<() => void> = [];

const acquire = async (): Promise<void> => {
  if (activeTranscriptions < MAX_CONCURRENT_TRANSCRIPTIONS) {
    activeTranscriptions++;
    return;
  }
  await new Promise<void>(resolve => waiters.push(resolve));
  // The releasing task hands its slot to us without decrementing the counter.
};

const release = () => {
  const next = waiters.shift();
  if (next) next();
  else activeTranscriptions = Math.max(0, activeTranscriptions - 1);
};

const whisperError = (message: string, status = 502, code: 'local_unavailable' | 'server_error' = 'server_error') =>
  new AiRequestError(message, {
    status,
    aiCode: code,
    publicMessage: code === 'local_unavailable'
      ? 'Transkripsi offline (Faster-Whisper) belum tersedia di server ini.'
      : 'Transkripsi offline gagal diproses.',
    retryable: code === 'local_unavailable'
  });

const LANGUAGE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/;

/**
 * Transcribes base64 audio offline using faster-whisper.
 * Returns '' only when there was nothing to transcribe (empty audio / no speech).
 * Every failure throws so the router can report an error instead of a silent success.
 */
export const transcribeAudioWhisper = async (
  base64Audio: string,
  language?: string,
  modelSize = 'base'
): Promise<string> => {
  const cleanBase64 = String(base64Audio || '').replace(/^data:audio\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9=._+-]+)*;base64,/, '');
  const audioBuffer = Buffer.from(cleanBase64, 'base64');

  if (audioBuffer.length === 0) {
    logger.warn('[Whisper] Received empty audio buffer.');
    return '';
  }

  const safeModel = /^[a-zA-Z0-9._-]{1,32}$/.test(modelSize) ? modelSize : 'base';
  const safeLanguage = language && language !== 'auto' && LANGUAGE_RE.test(language) ? language : undefined;

  // Name the temp file after its real container so ffmpeg/PyAV never has to guess (RIFF....WAVE = wav).
  const isWav = audioBuffer.length > 12 && audioBuffer.toString('ascii', 0, 4) === 'RIFF' && audioBuffer.toString('ascii', 8, 12) === 'WAVE';
  const tmpFilePath = path.join(os.tmpdir(), `trido_whisper_${crypto.randomUUID()}.${isWav ? 'wav' : 'webm'}`);
  const rawScriptPath = path.resolve(getScriptDir(), 'whisperService.py');
  const scriptPath = rawScriptPath.includes('app.asar') && !rawScriptPath.includes('app.asar.unpacked')
    ? rawScriptPath.replace('app.asar', 'app.asar.unpacked')
    : rawScriptPath;

  await acquire();
  try {
    const python = await resolvePython();
    if (!python.command || !python.hasWhisper) {
      throw whisperError(
        python.command
          ? 'faster_whisper is not installed for the available Python interpreter.'
          : 'No Python interpreter (python3/python) was found on this host.',
        503,
        'local_unavailable'
      );
    }

    await fs.promises.writeFile(tmpFilePath, audioBuffer, { mode: 0o600 });

    const args = [scriptPath, '--audio', tmpFilePath, '--model', safeModel];
    if (safeLanguage) args.push('--language', safeLanguage);

    logger.info(`[Whisper] Executing offline transcription with model: ${safeModel}, language: ${safeLanguage || 'auto-detect'}...`);
    let stdout: string;
    try {
      const out = await execFileAsync(python.command, args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
      stdout = out.stdout;
      if (out.stderr) logger.debug(`[Whisper] stderr notice (${out.stderr.length} chars)`);
    } catch (err: any) {
      throw whisperError(`Whisper process failed: ${err?.killed ? 'timeout' : (err?.code ?? err?.message ?? 'error')}`, 502);
    }

    const trimmed = stdout.trim();
    const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw whisperError('Whisper produced non-JSON output.', 502);
    }

    let parsed: WhisperTranscriptionResult;
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      throw whisperError('Whisper produced unparsable JSON output.', 502);
    }

    if (!parsed.success) {
      throw whisperError(`Whisper engine error: ${String(parsed.error || 'unknown').slice(0, 200)}`, 502);
    }

    const text = parsed.text || '';
    // Never log the transcript itself (student speech is personal data).
    logger.info(`[Whisper] Transcription complete (${parsed.language}, prob: ${parsed.language_probability}, ${text.length} chars)`);
    return text;
  } finally {
    release();
    try {
      await fs.promises.unlink(tmpFilePath);
    } catch {
      // File may not exist (early failure) — ignore.
    }
  }
};
