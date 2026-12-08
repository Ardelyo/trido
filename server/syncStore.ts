import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * File-backed store for zero-knowledge board sync.
 *
 * The server only ever sees: an opaque workspace id, opaque board ids, version numbers, timestamps and
 * ciphertext bytes. Layout (all names are built from validated ids only):
 *
 *   <dir>/w_<workspaceId>/header.json            KDF salt/params + key-check envelope (public by design)
 *   <dir>/w_<workspaceId>/boards/b_<boardId>.bin  "TSY1" | u32 metaLen | meta JSON | ciphertext bytes
 *
 * Writes are atomic (temp file + rename), files are 0600 and directories 0700. Mutations inside one
 * workspace are serialised in-process; run a single server process per SYNC_DIR.
 */

export const WORKSPACE_ID_RE = /^[A-Za-z0-9_-]{32}$/;
export const BOARD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const MAX_BLOB_BYTES = 8 * 1024 * 1024;
const MAGIC = Buffer.from('TSY1');
const MAX_META_BYTES = 4096;

export interface SyncStoreOptions {
  dir: string;
  /** Per-workspace ciphertext quota in bytes. */
  maxWorkspaceBytes: number;
  maxBoardsPerWorkspace: number;
  maxWorkspaces: number;
}

export interface SyncHeader {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  check: { v: 1; alg: 'AES-256-GCM'; iv: string; ct: string };
}

export interface BoardInfo {
  boardId: string;
  version: number;
  updatedAt: number;
  size: number;
  pageCount?: number;
}

export interface BoardMeta {
  pageCount?: number;
}

export interface PutBoardInput {
  baseVersion: number;
  version: number;
  updatedAt: number;
  blob: Buffer;
  meta?: BoardMeta;
}

export type PutBoardResult =
  | { ok: true; info: BoardInfo }
  | { ok: false; code: 'workspace_not_found' }
  | { ok: false; code: 'conflict'; serverVersion: number; serverUpdatedAt: number }
  | { ok: false; code: 'quota_exceeded' | 'board_limit' };

export type PutHeaderResult =
  | { ok: true; created: boolean }
  | { ok: false; code: 'header_exists' | 'workspace_limit' };

interface StoredMeta {
  boardId: string;
  version: number;
  updatedAt: number;
  pageCount?: number;
}

const fileMode = 0o600;
const dirMode = 0o700;

export class SyncStore {
  readonly base: string;
  private readonly opts: SyncStoreOptions;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(opts: SyncStoreOptions) {
    this.opts = opts;
    this.base = path.resolve(opts.dir);
  }

  // ── path helpers (only validated ids reach the filesystem) ─────────────────

  /** Joins under the base dir and refuses anything that resolves outside it. */
  private safeJoin(...parts: string[]): string {
    const full = path.resolve(path.join(this.base, ...parts));
    if (full !== this.base && !full.startsWith(this.base + path.sep)) {
      throw new Error('path_escape');
    }
    return full;
  }

  private boardsDir(workspaceId: string): string {
    return this.safeJoin(`w_${this.checkWs(workspaceId)}`, 'boards');
  }

  private checkWs(workspaceId: string): string {
    if (!WORKSPACE_ID_RE.test(workspaceId)) throw new Error('invalid_workspace_id');
    return workspaceId;
  }

  private boardFile(workspaceId: string, boardId: string): string {
    if (!BOARD_ID_RE.test(boardId)) throw new Error('invalid_board_id');
    return this.safeJoin(`w_${this.checkWs(workspaceId)}`, 'boards', `b_${boardId}.bin`);
  }

  private headerFile(workspaceId: string): string {
    return this.safeJoin(`w_${this.checkWs(workspaceId)}`, 'header.json');
  }

  // ── locking ────────────────────────────────────────────────────────────────

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  // ── low-level file io ──────────────────────────────────────────────────────

  private async atomicWrite(file: string, data: Buffer): Promise<void> {
    const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    let handle: fs.promises.FileHandle | undefined;
    try {
      handle = await fs.promises.open(tmp, 'wx', fileMode);
      await handle.writeFile(data);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await fs.promises.rename(tmp, file);
      await fs.promises.chmod(file, fileMode).catch(() => undefined);
    } catch (err) {
      if (handle) await handle.close().catch(() => undefined);
      await fs.promises.unlink(tmp).catch(() => undefined);
      throw err;
    }
  }

  private async readMeta(file: string): Promise<{ meta: StoredMeta; size: number; dataOffset: number } | null> {
    let handle: fs.promises.FileHandle | undefined;
    try {
      handle = await fs.promises.open(file, 'r');
      const st = await handle.stat();
      const head = Buffer.alloc(8);
      const { bytesRead } = await handle.read(head, 0, 8, 0);
      if (bytesRead < 8 || !head.subarray(0, 4).equals(MAGIC)) return null;
      const metaLen = head.readUInt32BE(4);
      if (metaLen === 0 || metaLen > MAX_META_BYTES || 8 + metaLen > st.size) return null;
      const metaBuf = Buffer.alloc(metaLen);
      await handle.read(metaBuf, 0, metaLen, 8);
      const meta = JSON.parse(metaBuf.toString('utf8')) as StoredMeta;
      if (!meta || typeof meta.boardId !== 'string' || !Number.isInteger(meta.version) || !Number.isFinite(meta.updatedAt)) return null;
      return { meta, size: st.size - 8 - metaLen, dataOffset: 8 + metaLen };
    } catch {
      return null;
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  private async listBoardFiles(workspaceId: string): Promise<Array<{ file: string; boardId: string }>> {
    const dir = this.boardsDir(workspaceId);
    let names: string[];
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      return [];
    }
    const out: Array<{ file: string; boardId: string }> = [];
    for (const name of names) {
      const m = /^b_([A-Za-z0-9_-]{1,64})\.bin$/.exec(name);
      if (m) out.push({ file: this.safeJoin(`w_${workspaceId}`, 'boards', name), boardId: m[1] });
    }
    return out;
  }

  private async exists(p: string): Promise<boolean> {
    try {
      await fs.promises.access(p);
      return true;
    } catch {
      return false;
    }
  }

  // ── header ─────────────────────────────────────────────────────────────────

  async workspaceExists(workspaceId: string): Promise<boolean> {
    return this.exists(this.headerFile(workspaceId));
  }

  async getHeader(workspaceId: string): Promise<SyncHeader | null> {
    try {
      const raw = await fs.promises.readFile(this.headerFile(workspaceId), 'utf8');
      return JSON.parse(raw) as SyncHeader;
    } catch {
      return null;
    }
  }

  private async countWorkspaces(): Promise<number> {
    try {
      const names = await fs.promises.readdir(this.base);
      return names.filter(n => n.startsWith('w_')).length;
    } catch {
      return 0;
    }
  }

  /** First write wins; an identical re-PUT is idempotent; a different header is refused. */
  async putHeader(workspaceId: string, header: SyncHeader): Promise<PutHeaderResult> {
    this.checkWs(workspaceId);
    return this.withLock('__create__', async () => {
      const existing = await this.getHeader(workspaceId);
      if (existing) {
        return JSON.stringify(existing) === JSON.stringify(header)
          ? { ok: true as const, created: false }
          : { ok: false as const, code: 'header_exists' as const };
      }
      if ((await this.countWorkspaces()) >= this.opts.maxWorkspaces) {
        return { ok: false as const, code: 'workspace_limit' as const };
      }
      await fs.promises.mkdir(this.boardsDir(workspaceId), { recursive: true, mode: dirMode });
      await this.atomicWrite(this.headerFile(workspaceId), Buffer.from(JSON.stringify(header), 'utf8'));
      return { ok: true as const, created: true };
    });
  }

  // ── boards ─────────────────────────────────────────────────────────────────

  async listBoards(workspaceId: string): Promise<BoardInfo[] | null> {
    if (!(await this.workspaceExists(workspaceId))) return null;
    const files = await this.listBoardFiles(workspaceId);
    const infos = await Promise.all(
      files.map(async ({ file, boardId }): Promise<BoardInfo | null> => {
        const m = await this.readMeta(file);
        if (!m || m.meta.boardId !== boardId) return null;
        const info: BoardInfo = { boardId, version: m.meta.version, updatedAt: m.meta.updatedAt, size: m.size };
        if (typeof m.meta.pageCount === 'number') info.pageCount = m.meta.pageCount;
        return info;
      })
    );
    return infos.filter((i): i is BoardInfo => i !== null).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getBoard(workspaceId: string, boardId: string): Promise<{ info: BoardInfo; blob: Buffer } | null> {
    const file = this.boardFile(workspaceId, boardId);
    const m = await this.readMeta(file);
    if (!m || m.meta.boardId !== boardId) return null;
    try {
      const all = await fs.promises.readFile(file);
      const blob = all.subarray(m.dataOffset);
      const info: BoardInfo = { boardId, version: m.meta.version, updatedAt: m.meta.updatedAt, size: blob.length };
      if (typeof m.meta.pageCount === 'number') info.pageCount = m.meta.pageCount;
      return { info, blob };
    } catch {
      return null;
    }
  }

  async putBoard(workspaceId: string, boardId: string, input: PutBoardInput): Promise<PutBoardResult> {
    const file = this.boardFile(workspaceId, boardId);
    return this.withLock(workspaceId, async () => {
      if (!(await this.workspaceExists(workspaceId))) return { ok: false as const, code: 'workspace_not_found' as const };

      const current = await this.readMeta(file);
      const currentValid = current && current.meta.boardId === boardId ? current : null;
      const serverVersion = currentValid ? currentValid.meta.version : 0;
      if (serverVersion !== input.baseVersion) {
        return {
          ok: false as const,
          code: 'conflict' as const,
          serverVersion,
          serverUpdatedAt: currentValid ? currentValid.meta.updatedAt : 0
        };
      }

      const files = await this.listBoardFiles(workspaceId);
      let used = 0;
      await Promise.all(
        files.map(async f => {
          if (f.file === file) return; // replaced by this write
          try {
            const st = await fs.promises.stat(f.file);
            used += st.size;
          } catch { /* vanished */ }
        })
      );
      const isNew = !currentValid && !files.some(f => f.file === file);
      if (isNew && files.length >= this.opts.maxBoardsPerWorkspace) {
        return { ok: false as const, code: 'board_limit' as const };
      }
      if (used + input.blob.length > this.opts.maxWorkspaceBytes) {
        return { ok: false as const, code: 'quota_exceeded' as const };
      }

      const meta: StoredMeta = { boardId, version: input.version, updatedAt: input.updatedAt };
      if (input.meta && typeof input.meta.pageCount === 'number') meta.pageCount = input.meta.pageCount;
      const metaBuf = Buffer.from(JSON.stringify(meta), 'utf8');
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(metaBuf.length, 0);
      await this.atomicWrite(file, Buffer.concat([MAGIC, lenBuf, metaBuf, input.blob]));

      const info: BoardInfo = { boardId, version: input.version, updatedAt: input.updatedAt, size: input.blob.length };
      if (meta.pageCount !== undefined) info.pageCount = meta.pageCount;
      return { ok: true as const, info };
    });
  }

  async deleteBoard(workspaceId: string, boardId: string): Promise<boolean | null> {
    const file = this.boardFile(workspaceId, boardId);
    return this.withLock(workspaceId, async () => {
      if (!(await this.workspaceExists(workspaceId))) return null;
      try {
        await fs.promises.unlink(file);
        return true;
      } catch {
        return false;
      }
    });
  }
}
