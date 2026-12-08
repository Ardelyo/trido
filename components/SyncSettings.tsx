import React, { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { useStore } from '../store';
import {
  SyncError,
  backupAll,
  connect,
  deleteRemote,
  disconnect,
  fetchSyncStatus,
  forgetRemembered,
  getSavedServerUrl,
  getSyncSnapshot,
  hasRemembered,
  isRememberSupported,
  listRemote,
  pullAll,
  rememberOnDevice,
  restoreBoard,
  restoreRemembered,
  setAutoSync,
  subscribeSync
} from '../services/cloudSync';
import type { RemoteBoard, SyncSummary } from '../services/cloudSync';
import { estimatePassphraseStrength } from '../services/syncCrypto';

/**
 * Self-contained backup/sync panel (zero-knowledge: the server only stores ciphertext).
 * Not mounted anywhere by itself - SettingsView renders <SyncSettings /> where wanted.
 */

type Lang = 'id' | 'en';

const TEXT = {
  id: {
    title: 'Cadangan & sinkronisasi antar perangkat',
    intro: 'Opsional. Papan Anda dienkripsi di perangkat ini sebelum diunggah; server hanya menyimpan data terenkripsi dan tidak dapat membacanya.',
    checking: 'Memeriksa server...',
    disabled: 'Sinkronisasi tidak aktif di server ini. Administrator perlu menetapkan TRIDO_SYNC=1 (lihat docs/SYNC.md).',
    unreachable: 'Server tidak dapat dijangkau.',
    retry: 'Periksa ulang',
    modeLegend: 'Perangkat ini',
    modeCreate: 'Buat ruang kerja baru (perangkat pertama)',
    modeJoin: 'Sambungkan ke ruang kerja yang sudah ada',
    passphrase: 'Passphrase',
    confirm: 'Ulangi passphrase',
    show: 'Tampilkan passphrase',
    strength: ['Sangat lemah', 'Lemah', 'Cukup', 'Kuat', 'Sangat kuat'],
    strengthLabel: 'Kekuatan:',
    strengthHint: 'Gunakan kalimat panjang (minimal 4 kata acak) yang mudah Anda ingat.',
    warning: 'Peringatan: lupa passphrase = data tidak bisa dipulihkan. Tidak ada reset sandi dan tidak ada akun; tidak ada pihak yang dapat membantu memulihkannya.',
    advanced: 'Lanjutan',
    serverUrl: 'Alamat server (kosongkan untuk server ini)',
    workspaceName: 'Nama ruang kerja (opsional, mis. email; harus sama di semua perangkat)',
    connect: 'Sambungkan',
    connecting: 'Menghubungkan...',
    mismatch: 'Passphrase dan pengulangannya tidak sama.',
    connectedTo: 'Tersambung ke ruang kerja',
    onServer: 'di',
    thisServer: 'server ini',
    backupNow: 'Cadangkan sekarang',
    pullNow: 'Ambil perubahan dari server',
    refresh: 'Muat daftar cadangan',
    auto: 'Sinkronisasi otomatis (unggah papan yang dibuka 10 detik setelah berubah)',
    remember: 'Ingat di perangkat ini (menyimpan kunci tak-terekspor, bukan passphrase)',
    rememberUnsupported: 'Peramban ini tidak dapat menyimpan kunci dengan aman, jadi opsi "ingat di perangkat ini" tidak tersedia. Anda perlu memasukkan passphrase setiap kali.',
    disconnect: 'Putuskan',
    lastSync: 'Sinkronisasi terakhir:',
    never: 'belum pernah',
    remoteTitle: 'Cadangan di server',
    empty: 'Belum ada cadangan.',
    untitled: '(tanpa judul)',
    restore: 'Pulihkan',
    restoreCopy: 'Pulihkan sebagai salinan',
    del: 'Hapus dari server',
    confirmDel: 'Ya, hapus',
    cancel: 'Batal',
    working: 'Sedang bekerja...',
    created: 'Ruang kerja baru dibuat.',
    joined: 'Tersambung ke ruang kerja.',
    summary: (s: SyncSummary) =>
      `Selesai: ${s.pushed} diunggah, ${s.restored} dipulihkan, ${s.fastForwarded} diperbarui, ${s.copied} salinan (konflik), ${s.unchanged} tidak berubah, ${s.failed} gagal.` +
      (s.manifestOk ? '' : ' Daftar judul terenkripsi belum terbarui.'),
    copied: (t: string) => `Konflik: kedua versi disimpan. Versi dari perangkat lain menjadi papan baru "${t}".`,
    restored: 'Papan dipulihkan.',
    deleted: 'Dihapus dari server.',
    errors: {
      not_connected: 'Belum tersambung.',
      bad_url: 'Alamat server harus diawali http:// atau https://',
      sync_disabled: 'Sinkronisasi tidak aktif di server ini.',
      workspace_not_found: 'Ruang kerja tidak ditemukan. Periksa passphrase (dan nama ruang kerja), atau pilih "Buat ruang kerja baru" di perangkat pertama.',
      weak_passphrase: 'Passphrase terlalu pendek (minimal 10 karakter).',
      bad_header: 'Data ruang kerja di server tidak valid atau bukan milik passphrase ini.',
      unauthorized: 'Server meminta token API. Isi token di pengaturan AI terlebih dulu.',
      rate_limited: 'Terlalu banyak permintaan. Coba lagi sebentar.',
      quota_exceeded: 'Kuota penyimpanan server penuh.',
      board_limit: 'Jumlah papan di ruang kerja sudah mencapai batas.',
      too_large: 'Papan terlalu besar untuk diunggah (maks. 8 MB terenkripsi).',
      network: 'Tidak dapat menjangkau server. Periksa koneksi.',
      server: 'Server mengalami kesalahan.',
      conflict: 'Papan terus berubah di perangkat lain. Coba lagi.',
      decrypt_failed: 'Gagal mendekripsi: passphrase salah atau data diubah.',
      not_found: 'Data tidak ditemukan.',
      board_open: 'Papan ini sedang dibuka. Buka papan lain dulu, atau pulihkan sebagai salinan.',
      unsupported: 'Peramban ini tidak mendukung enkripsi yang dibutuhkan (gunakan HTTPS atau localhost).',
      invalid_data: 'Data dari server tidak valid.'
    } as Record<string, string>
  },
  en: {
    title: 'Backup & sync between devices',
    intro: 'Optional. Your boards are encrypted on this device before upload; the server only stores encrypted data and cannot read it.',
    checking: 'Checking server...',
    disabled: 'Sync is not enabled on this server. An administrator must set TRIDO_SYNC=1 (see docs/SYNC.md).',
    unreachable: 'The server cannot be reached.',
    retry: 'Check again',
    modeLegend: 'This device',
    modeCreate: 'Create a new workspace (first device)',
    modeJoin: 'Connect to an existing workspace',
    passphrase: 'Passphrase',
    confirm: 'Repeat passphrase',
    show: 'Show passphrase',
    strength: ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'],
    strengthLabel: 'Strength:',
    strengthHint: 'Use a long phrase (at least 4 random words) that you can remember.',
    warning: 'Warning: forgotten passphrase = data cannot be recovered. There is no password reset and no account; nobody can recover it for you.',
    advanced: 'Advanced',
    serverUrl: 'Server address (leave empty for this server)',
    workspaceName: 'Workspace name (optional, e.g. email; must be identical on all devices)',
    connect: 'Connect',
    connecting: 'Connecting...',
    mismatch: 'The passphrase and its repetition do not match.',
    connectedTo: 'Connected to workspace',
    onServer: 'on',
    thisServer: 'this server',
    backupNow: 'Back up now',
    pullNow: 'Fetch changes from server',
    refresh: 'Load backup list',
    auto: 'Auto-sync (upload the open board 10 seconds after it changes)',
    remember: 'Remember on this device (stores non-extractable keys, not the passphrase)',
    rememberUnsupported: 'This browser cannot store keys safely, so "remember on this device" is unavailable. You will need to enter the passphrase each time.',
    disconnect: 'Disconnect',
    lastSync: 'Last sync:',
    never: 'never',
    remoteTitle: 'Backups on the server',
    empty: 'No backups yet.',
    untitled: '(untitled)',
    restore: 'Restore',
    restoreCopy: 'Restore as copy',
    del: 'Delete from server',
    confirmDel: 'Yes, delete',
    cancel: 'Cancel',
    working: 'Working...',
    created: 'New workspace created.',
    joined: 'Connected to the workspace.',
    summary: (s: SyncSummary) =>
      `Done: ${s.pushed} uploaded, ${s.restored} restored, ${s.fastForwarded} updated, ${s.copied} conflict copies, ${s.unchanged} unchanged, ${s.failed} failed.` +
      (s.manifestOk ? '' : ' The encrypted title list could not be updated.'),
    copied: (t: string) => `Conflict: both versions were kept. The other device's version is now a new board "${t}".`,
    restored: 'Board restored.',
    deleted: 'Deleted from the server.',
    errors: {
      not_connected: 'Not connected.',
      bad_url: 'The server address must start with http:// or https://',
      sync_disabled: 'Sync is not enabled on this server.',
      workspace_not_found: 'Workspace not found. Check the passphrase (and workspace name), or choose "Create a new workspace" on the first device.',
      weak_passphrase: 'Passphrase is too short (minimum 10 characters).',
      bad_header: 'The workspace data on the server is invalid or does not belong to this passphrase.',
      unauthorized: 'The server requires an API token. Enter it in the AI settings first.',
      rate_limited: 'Too many requests. Try again shortly.',
      quota_exceeded: 'The server storage quota is full.',
      board_limit: 'The workspace reached its board limit.',
      too_large: 'This board is too large to upload (max 8 MB encrypted).',
      network: 'Cannot reach the server. Check your connection.',
      server: 'The server reported an error.',
      conflict: 'The board keeps changing on another device. Try again.',
      decrypt_failed: 'Decryption failed: wrong passphrase or tampered data.',
      not_found: 'Not found.',
      board_open: 'This board is currently open. Open another board first, or restore as a copy.',
      unsupported: 'This browser lacks the required encryption support (use HTTPS or localhost).',
      invalid_data: 'The data from the server is invalid.'
    } as Record<string, string>
  }
} as const;

const formatTime = (ts: number | null, lang: Lang, never: string): string => {
  if (!ts) return never;
  try {
    return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
};

const formatSize = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const BTN = 'min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-trido';
const BTN_PRIMARY = `${BTN} bg-trido text-white hover:bg-ink`;
const BTN_SECONDARY = `${BTN} bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200`;
const INPUT = 'w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-trido';

type ServerState = 'checking' | 'enabled' | 'disabled' | 'unreachable';

export interface SyncSettingsProps {
  /** Overrides the language taken from the app settings. */
  lang?: Lang;
}

export const SyncSettings: React.FC<SyncSettingsProps> = ({ lang: langProp }) => {
  const storeLang = useStore(s => s.language);
  const lang: Lang = langProp ?? (String(storeLang).toLowerCase().startsWith('en') ? 'en' : 'id');
  const t = TEXT[lang];
  const uid = useId();
  const snap = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot);

  const [server, setServer] = useState<ServerState>('checking');
  const [serverUrl, setServerUrl] = useState(() => getSavedServerUrl());
  const [workspaceName, setWorkspaceName] = useState('');
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [remote, setRemote] = useState<RemoteBoard[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [rememberSupported, setRememberSupported] = useState(false);
  const [remembered, setRemembered] = useState(false);

  const strength = estimatePassphraseStrength(passphrase);
  const mismatch = mode === 'create' && confirm.length > 0 && confirm !== passphrase;

  const showError = useCallback((e: unknown) => {
    const code = e instanceof SyncError ? e.code : 'server';
    setError(t.errors[code] || (e instanceof Error ? e.message : t.errors.server));
    setStatus('');
  }, [t]);

  const checkServer = useCallback(async () => {
    setServer('checking');
    try {
      const st = await fetchSyncStatus(serverUrl);
      setServer(st.enabled ? 'enabled' : 'disabled');
    } catch {
      setServer('unreachable');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await checkServer();
      if (!alive) return;
      setRememberSupported(await isRememberSupported());
      const has = await hasRemembered();
      if (!alive) return;
      setRemembered(has);
      if (has && !getSyncSnapshot().connected) await restoreRemembered();
    })();
    return () => { alive = false; };
  }, [checkServer]);

  const run = useCallback(async (label: string, fn: () => Promise<void>) => {
    setWorking(true);
    setError('');
    setStatus(label);
    try {
      await fn();
    } catch (e) {
      showError(e);
    } finally {
      setWorking(false);
    }
  }, [showError]);

  const refreshRemote = useCallback(async () => {
    setRemote(await listRemote());
  }, []);

  const onConnect = (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch || (mode === 'create' && confirm !== passphrase)) {
      setError(t.mismatch);
      return;
    }
    void run(t.connecting, async () => {
      const r = await connect(passphrase, serverUrl, { mode, workspaceName });
      setPassphrase('');
      setConfirm('');
      setStatus(r.created ? t.created : t.joined);
      await refreshRemote().catch(() => undefined);
    });
  };

  const reportSummary = (s: SyncSummary) => {
    const copy = s.outcomes.find(o => o.status === 'copied');
    setStatus(t.summary(s) + (copy?.copyTitle ? ` ${t.copied(copy.copyTitle)}` : ''));
  };

  const onBackup = () => void run(t.working, async () => {
    reportSummary(await backupAll());
    await refreshRemote();
  });
  const onPull = () => void run(t.working, async () => {
    reportSummary(await pullAll());
    await refreshRemote();
  });
  const onRestore = (id: string, asCopy: boolean) => void run(t.working, async () => {
    const o = await restoreBoard(id, { mode: asCopy ? 'copy' : 'auto' });
    setStatus(o.status === 'copied' && o.copyTitle ? t.copied(o.copyTitle) : t.restored);
  });
  const onDelete = (id: string) => void run(t.working, async () => {
    await deleteRemote(id);
    setConfirmDelete(null);
    setStatus(t.deleted);
    await refreshRemote();
  });
  const onToggleRemember = (on: boolean) => void run(t.working, async () => {
    if (on) setRemembered(await rememberOnDevice());
    else {
      await forgetRemembered();
      setRemembered(false);
    }
    setStatus('');
  });

  const id = (s: string) => `${uid}-${s}`;
  const disabledBecauseBusy = working || snap.busy;

  return (
    <section aria-labelledby={id('title')} className="space-y-4 text-slate-800">
      <div>
        <h3 id={id('title')} className="text-base font-bold">{t.title}</h3>
        <p className="text-sm text-slate-600 mt-1">{t.intro}</p>
      </div>

      {server === 'checking' && <p className="text-sm text-slate-600">{t.checking}</p>}
      {server === 'disabled' && (
        <div role="note" className="text-sm rounded-xl border border-slate-200 bg-slate-50 p-3">{t.disabled}</div>
      )}
      {server === 'unreachable' && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-red-700">{t.unreachable}</p>
          <button type="button" className={BTN_SECONDARY} onClick={() => void checkServer()}>{t.retry}</button>
        </div>
      )}

      {server === 'enabled' && !snap.connected && (
        <form onSubmit={onConnect} className="space-y-3" noValidate>
          <fieldset className="space-y-1">
            <legend className="text-sm font-semibold">{t.modeLegend}</legend>
            {(['create', 'join'] as const).map(m => (
              <label key={m} className="flex items-center gap-2 min-h-[44px] text-sm cursor-pointer">
                <input type="radio" name={id('mode')} value={m} checked={mode === m} onChange={() => setMode(m)} className="w-5 h-5" />
                {m === 'create' ? t.modeCreate : t.modeJoin}
              </label>
            ))}
          </fieldset>

          <div>
            <label htmlFor={id('pass')} className="block text-sm font-semibold mb-1">{t.passphrase}</label>
            <input
              id={id('pass')}
              type={showPass ? 'text' : 'password'}
              className={INPUT}
              value={passphrase}
              onChange={e => setPassphrase(e.target.value)}
              autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
              aria-describedby={`${id('strength')} ${id('warn')}`}
              required
            />
          </div>
          {mode === 'create' && (
            <div>
              <label htmlFor={id('confirm')} className="block text-sm font-semibold mb-1">{t.confirm}</label>
              <input
                id={id('confirm')}
                type={showPass ? 'text' : 'password'}
                className={INPUT}
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                autoComplete="new-password"
                aria-invalid={mismatch}
                aria-describedby={mismatch ? id('mismatch') : undefined}
                required
              />
              {mismatch && <p id={id('mismatch')} role="alert" className="text-sm text-red-700 mt-1">{t.mismatch}</p>}
            </div>
          )}
          <label className="flex items-center gap-2 min-h-[44px] text-sm cursor-pointer">
            <input type="checkbox" checked={showPass} onChange={e => setShowPass(e.target.checked)} className="w-5 h-5" />
            {t.show}
          </label>

          {mode === 'create' && (
            <p id={id('strength')} className="text-sm">
              <span className="font-semibold">{t.strengthLabel}</span> {passphrase ? t.strength[strength.score] : '-'}
              <span className="block text-slate-600">{t.strengthHint}</span>
            </p>
          )}
          <p id={id('warn')} className="text-sm font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">{t.warning}</p>

          <details>
            <summary className="min-h-[44px] flex items-center text-sm font-semibold cursor-pointer">{t.advanced}</summary>
            <div className="space-y-3 pt-2">
              <div>
                <label htmlFor={id('url')} className="block text-sm font-semibold mb-1">{t.serverUrl}</label>
                <input id={id('url')} type="url" inputMode="url" className={INPUT} value={serverUrl} onChange={e => setServerUrl(e.target.value)} placeholder="https://" />
              </div>
              <div>
                <label htmlFor={id('wsname')} className="block text-sm font-semibold mb-1">{t.workspaceName}</label>
                <input id={id('wsname')} type="text" className={INPUT} value={workspaceName} onChange={e => setWorkspaceName(e.target.value)} autoComplete="off" />
              </div>
            </div>
          </details>

          <button type="submit" className={BTN_PRIMARY} disabled={disabledBecauseBusy || !passphrase}>
            {working ? t.connecting : t.connect}
          </button>
        </form>
      )}

      {server === 'enabled' && snap.connected && (
        <div className="space-y-4">
          <p className="text-sm">
            {t.connectedTo} <code className="font-mono">{snap.workspaceHint}…</code> {t.onServer} {snap.serverUrl || t.thisServer}
            <br />
            <span className="text-slate-600">{t.lastSync} {formatTime(snap.lastSyncAt, lang, t.never)}</span>
          </p>

          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} onClick={onBackup} disabled={disabledBecauseBusy}>{t.backupNow}</button>
            <button type="button" className={BTN_SECONDARY} onClick={onPull} disabled={disabledBecauseBusy}>{t.pullNow}</button>
            <button type="button" className={BTN_SECONDARY} onClick={() => void run(t.working, async () => { await refreshRemote(); setStatus(''); })} disabled={disabledBecauseBusy}>{t.refresh}</button>
          </div>

          <label className="flex items-start gap-2 min-h-[44px] text-sm cursor-pointer">
            <input type="checkbox" className="w-5 h-5 mt-0.5" checked={snap.autoSync} onChange={e => { try { setAutoSync(e.target.checked); } catch (err) { showError(err); } }} />
            <span>{t.auto}</span>
          </label>

          {rememberSupported ? (
            <label className="flex items-start gap-2 min-h-[44px] text-sm cursor-pointer">
              <input type="checkbox" className="w-5 h-5 mt-0.5" checked={remembered} disabled={disabledBecauseBusy} onChange={e => onToggleRemember(e.target.checked)} />
              <span>{t.remember}</span>
            </label>
          ) : (
            <p className="text-sm text-slate-600">{t.rememberUnsupported}</p>
          )}

          <div>
            <h4 className="text-sm font-bold mb-2">{t.remoteTitle}</h4>
            {remote && remote.length === 0 && <p className="text-sm text-slate-600">{t.empty}</p>}
            {remote && remote.length > 0 && (
              <ul className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
                {remote.map(b => (
                  <li key={b.boardId} className="p-3 flex flex-wrap items-center gap-2 justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{b.title || t.untitled}</p>
                      <p className="text-xs text-slate-600">{formatTime(b.updatedAt, lang, t.never)} · {formatSize(b.size)} · v{b.version}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={BTN_SECONDARY} onClick={() => onRestore(b.boardId, false)} disabled={disabledBecauseBusy} aria-label={`${t.restore}: ${b.title || b.boardId}`}>{t.restore}</button>
                      <button type="button" className={BTN_SECONDARY} onClick={() => onRestore(b.boardId, true)} disabled={disabledBecauseBusy} aria-label={`${t.restoreCopy}: ${b.title || b.boardId}`}>{t.restoreCopy}</button>
                      {confirmDelete === b.boardId ? (
                        <>
                          <button type="button" className={`${BTN} bg-red-700 text-white hover:bg-red-800`} onClick={() => onDelete(b.boardId)} disabled={disabledBecauseBusy}>{t.confirmDel}</button>
                          <button type="button" className={BTN_SECONDARY} onClick={() => setConfirmDelete(null)}>{t.cancel}</button>
                        </>
                      ) : (
                        <button type="button" className={BTN_SECONDARY} onClick={() => setConfirmDelete(b.boardId)} disabled={disabledBecauseBusy} aria-label={`${t.del}: ${b.title || b.boardId}`}>{t.del}</button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button type="button" className={BTN_SECONDARY} onClick={() => { disconnect(); setRemote(null); setStatus(''); setError(''); }}>{t.disconnect}</button>
        </div>
      )}

      <div role="status" aria-live="polite" className="text-sm text-slate-700 min-h-[1.25rem]">{working && !status ? t.working : status}</div>
      {(error || snap.lastErrorMessage) && (
        <div role="alert" className="text-sm font-semibold text-red-800 bg-red-50 border border-red-200 rounded-xl p-3">
          {error || (snap.lastError && t.errors[snap.lastError]) || snap.lastErrorMessage}
        </div>
      )}
    </section>
  );
};

export default SyncSettings;
