/**
 * Record real provider replies as fixtures, and play them back.
 *
 * A live run with EVAL_RECORD=<folder> saves each model reply, byte for byte, as
 * <scenario>-<trial>-<call>.sse. Nothing else is saved: not the request, not the headers, not the key.
 * The replies can contain what the model said about the teacher's request, so read them before
 * committing a folder.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-ignore plain browser JavaScript
import { LlmClient } from '../../public/runtime/llm.js';

/** An LlmClient that also writes every streamed reply to a folder. */
export class RecordingClient extends (LlmClient as any) {
  private n = 0;
  constructor(init: any, private dir: string, private tag: () => string) {
    super(init);
    mkdirSync(dir, { recursive: true });
  }
  async _readSse(resp: Response, ...rest: unknown[]) {
    const copy = resp.clone();
    const saved = copy.text().then((body) => {
      const name = `${this.tag()}-${String(++this.n).padStart(2, '0')}.sse`.replace(/[^\w.-]/g, '_');
      writeFileSync(join(this.dir, name), body, 'utf8');
    });
    const result = await super._readSse(resp, ...rest);
    await saved;
    return result;
  }
}

/**
 * Read recorded replies in file-name order.
 *
 * :param dir: A folder of .sse files.
 * :return: The bodies, oldest name first (empty when the folder is missing).
 */
export function loadRecorded(dir: string): string[] {
  try {
    return readdirSync(dir).filter((f) => f.endsWith('.sse')).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
  } catch {
    return [];
  }
}
