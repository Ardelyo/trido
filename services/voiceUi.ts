/**
 * Reaching the screen by voice, for a teacher who cannot click precisely.
 *
 *  - A question in a dialog is answered with "batal", or "Trido, ya".
 *  - "Trido, tampilkan nomor" puts a number on every button; "klik 7" presses it.
 *
 * A class says "iya" all day, so agreeing needs the name (or the talk key). Saying no never does.
 */
import { normalizeSpokenNumbers } from '../hooks/useGeminiBrain';

const NAME = /^(?:(?:hey|hai|ok|oke)[,\s]+)?(?:trido|tri do|tridho)\b[,\s]*/;
const YES = /^(?:ya|iya|yes|setuju|boleh|izinkan|lanjutkan)$/;
const NO = /^(?:tidak|batal|batalkan|jangan|no|cancel)$/;

export interface VoiceDialog {
  yes: () => void;
  no: () => void;
}

const dialogs: VoiceDialog[] = [];

/** Let the newest open dialog be answered by voice. Returns how to take it off again. */
export const listenForDialog = (dialog: VoiceDialog): (() => void) => {
  dialogs.push(dialog);
  return () => {
    const at = dialogs.indexOf(dialog);
    if (at >= 0) dialogs.splice(at, 1);
  };
};

// ── Numbers on the screen ───────────────────────────────────────────────────

const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], input, select, textarea, summary';
let targets: HTMLElement[] = [];
let layer: HTMLElement | null = null;

export const numbersShown = (): boolean => !!layer;

export const hideNumbers = (): void => {
  layer?.remove();
  layer = null;
  targets = [];
};

const reachable = (el: HTMLElement): boolean => {
  if ((el as HTMLButtonElement).disabled || el.closest('[inert]')) return false;
  const box = el.getBoundingClientRect();
  if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) return false;
  // Something on top (a dialog, a menu) means it cannot be pressed.
  const hit = document.elementFromPoint?.(box.left + box.width / 2, box.top + box.height / 2);
  return !hit || el === hit || el.contains(hit) || hit.contains(el);
};

export const showNumbers = (): number => {
  hideNumbers();
  targets = Array.from(document.querySelectorAll<HTMLElement>(PRESSABLE)).filter(reachable).slice(0, 99);
  layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000';
  targets.forEach((el, i) => {
    const box = el.getBoundingClientRect();
    const tag = document.createElement('span');
    tag.textContent = String(i + 1);
    tag.style.cssText = `position:fixed;left:${Math.max(0, box.left - 6)}px;top:${Math.max(0, box.top - 6)}px;min-width:22px;padding:1px 5px;border-radius:11px;background:#0a1a3a;color:#fff;font:700 13px/18px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #ffcc00`;
    layer!.appendChild(tag);
  });
  document.body.appendChild(layer);
  return targets.length;
};

const press = (n: number): boolean => {
  const el = targets[n - 1];
  if (!el?.isConnected) return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(button|submit|checkbox|radio)$/.test((el as HTMLInputElement).type)) el.focus();
  else el.click();
  // The screen has probably changed: number it again once it has settled.
  setTimeout(() => { if (layer) showNumbers(); }, 450);
  return true;
};

/**
 * Handle words meant for a dialog or the numbers.
 *
 * :param held: Said with the talk key held, so the name is not needed.
 * :return: What Trido should say back, or null when the words were about something else.
 */
export const heardUiCommand = (text: string, held = false): { say: string } | null => {
  const said = text.trim().toLowerCase().replace(/[.!?]+$/, '');
  const named = NAME.test(said);
  const words = said.replace(NAME, '');
  const addressed = named || held;

  const dialog = dialogs[dialogs.length - 1];
  if (dialog) {
    if (NO.test(words)) { dialog.no(); return { say: 'Dibatalkan.' }; }
    if (addressed && YES.test(words)) { dialog.yes(); return { say: 'Baik.' }; }
  }

  if (addressed && /^(?:tampilkan|munculkan|lihatkan) (?:nomor|angka)$/.test(words)) {
    const count = showNumbers();
    return { say: `Ada ${count} nomor. Ucapkan "klik" lalu nomornya, atau "sembunyikan nomor".` };
  }
  if (!numbersShown()) return null;
  if (/^(?:sembunyikan|tutup|hilangkan) (?:nomor|angka)$/.test(words)) { hideNumbers(); return { say: 'Nomor disembunyikan.' }; }
  const pick = /^(?:klik|tekan|pilih|nomor)(?: nomor)? (\d{1,2})$/.exec(normalizeSpokenNumbers(words));
  if (pick) return { say: press(Number(pick[1])) ? `Nomor ${pick[1]}.` : `Tidak ada nomor ${pick[1]}.` };
  return null;
};
