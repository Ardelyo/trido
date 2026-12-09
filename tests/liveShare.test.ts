import { afterEach, describe, expect, it, vi } from 'vitest';
import { canLiveShare, shareBoardImage } from '../services/liveShare';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

afterEach(() => vi.unstubAllGlobals());

describe('canLiveShare', () => {
  it('is off on the web build, which has no sync server', () => {
    expect(canLiveShare('trido.vercel.app')).toBe(false);
    expect(canLiveShare('example.com')).toBe(false);
    expect(canLiveShare('trido.vercel.app', 'https://sync.example.test')).toBe(true);
  });
  it('is on for the desktop app and the classroom network', () => {
    expect(canLiveShare('localhost')).toBe(true);
    expect(canLiveShare('192.168.1.20')).toBe(true);
  });
});

describe('shareBoardImage', () => {
  it('uses the device share menu when it can send files', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share, canShare: () => true });
    expect(await shareBoardImage(PNG, 'papan.png')).toBe('shared');
    expect(share.mock.calls[0][0].files[0].name).toBe('papan.png');
  });
  it('says cancelled when the teacher closes the share menu', async () => {
    vi.stubGlobal('navigator', { canShare: () => true, share: vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')) });
    expect(await shareBoardImage(PNG, 'papan.png')).toBe('cancelled');
  });
  it('downloads the image where sharing is not available', async () => {
    vi.stubGlobal('navigator', {});
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    expect(await shareBoardImage(PNG, 'papan.png')).toBe('downloaded');
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });
});
