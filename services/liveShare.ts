import { downloadFile } from '../utils/smartExport';

/** This computer or the classroom Wi-Fi: where Trido's own sync server can be reached. */
export function isLocalNetwork(hostname: string): boolean {
  return hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname.startsWith('192.168.')
    || hostname.startsWith('10.')
    || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
    || hostname.endsWith('.local');
}

/** Live student screens need Trido's sync server; the web build has none. */
export function canLiveShare(hostname: string, apiUrl?: string): boolean {
  return Boolean(apiUrl) || isLocalNetwork(hostname);
}

function toFile(dataUrl: string, name: string): File {
  const [head, body] = dataUrl.split(',');
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type: head.slice(5, head.indexOf(';')) });
}

/**
 * Sends a picture of the board through the device's share menu (WhatsApp, Drive, email…), or
 * downloads it where there is no such menu. Call it straight from a click: browsers only open
 * the share menu while the click is fresh.
 */
export async function shareBoardImage(dataUrl: string, name: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const files = [toFile(dataUrl, name)];
  if (navigator.share && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title: 'Papan Trido' });
      return 'shared';
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return 'cancelled';
    }
  }
  downloadFile(dataUrl, name, 'image/png');
  return 'downloaded';
}
