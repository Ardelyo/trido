import React, { useEffect, useState } from 'react';
import { Check, Copy, FileText, Send, Share2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useStore } from '../store';
import { useBoardExport } from '../hooks/useBoardExport';
import { canLiveShare, shareBoardImage } from '../services/liveShare';
import { exportSafeCompositePNG } from '../utils/smartExport';
import { toast } from '../utils/toast';
import { Screen } from './ui/Screen';
import { Button } from './ui/Button';

interface ShareDialogProps {
  isOpen: boolean;
  onClose: () => void;
  roomId: string;
  canvasRef: React.RefObject<any>;
}

interface NetworkInfo {
  primaryIp: string;
  primaryUrl: string;
}

/** Mounted only while open, so its picture of the board is always fresh. */
const SharePage: React.FC<ShareDialogProps> = ({ onClose, roomId, canvasRef }) => {
  const domElements = useStore((s) => s.domElements);
  const { handleExportPDF, isExportingPdf } = useBoardExport(true, onClose, canvasRef);
  const live = canLiveShare(window.location.hostname, (import.meta as any).env.VITE_API_URL);
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [copied, setCopied] = useState(false);

  // The picture is made on opening, so "Kirim gambar" can open the share menu straight away.
  useEffect(() => {
    let cancelled = false;
    exportSafeCompositePNG(canvasRef.current, domElements, { backgroundColor: '#ffffff', multiplier: 2 })
      .then((url) => { if (!cancelled) setImage(url); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [canvasRef, domElements]);

  useEffect(() => {
    if (!live) return;
    // The LAN address lets student phones on the same Wi-Fi open the board.
    fetch('/api/network-info')
      .then((res) => res.json())
      .then((data: NetworkInfo) => setNetwork(data))
      .catch(() => setNetwork(null));
  }, [live]);

  const base = network?.primaryUrl && network.primaryIp !== 'localhost' ? network.primaryUrl : window.location.origin;
  const link = `${base}/?room=${roomId}`;

  const sendImage = async () => {
    const result = await shareBoardImage(image, `papan-trido-${Date.now()}.png`);
    if (result === 'downloaded') toast.success('Gambar papan diunduh. Kirim berkasnya lewat WhatsApp atau email.');
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Tidak bisa menyalin. Salin tautannya dengan tangan.');
    }
  };

  return (
    <Screen title="Bagikan" subtitle="Kirim papan ini ke siswa atau rekan guru" icon={<Share2 size={20} />} onClose={onClose}>
      <div className="space-y-4">
        <section className="p-4 bg-white border border-ink/10 rounded-surface space-y-3">
          <h3 className="font-display font-bold text-base">Kirim papan</h3>
          <div className="h-56 rounded-control border border-ink/10 bg-white grid place-items-center overflow-hidden">
            {image
              ? <img src={image} alt="Pratinjau papan yang akan dikirim" className="max-w-full max-h-full object-contain" />
              : <p className="text-sm text-ink/65">{failed ? 'Gambar papan tidak bisa dibuat. Coba unduh PDF.' : 'Menyiapkan gambar…'}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Send size={16} />} disabled={!image} onClick={sendImage}>Kirim gambar</Button>
            <Button icon={<FileText size={16} />} disabled={isExportingPdf} onClick={() => handleExportPDF()}>
              {isExportingPdf ? 'Membuat PDF…' : 'Unduh PDF'}
            </Button>
          </div>
        </section>

        <section className="p-4 bg-white border border-ink/10 rounded-surface space-y-3">
          <h3 className="font-display font-bold text-base">Layar siswa secara langsung</h3>
          {live ? (
            <div className="flex flex-col sm:flex-row gap-4 items-center">
              <div className="p-3 bg-white border border-ink/15 rounded-control">
                <QRCodeSVG value={link} size={168} level="M" />
              </div>
              <div className="flex-1 min-w-0 space-y-2 text-sm">
                <p className="text-ink/75">Siswa memindai kode ini dari Wi-Fi yang sama, lalu melihat papan bergerak tanpa login.</p>
                <p>Kode ruang: <strong className="font-mono text-lg text-trido">{roomId}</strong></p>
                <p className="font-mono text-ink/65 break-all">{link}</p>
                <Button icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={copyLink}>
                  {copied ? 'Tersalin' : 'Salin tautan'}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink/75">
              Di versi web, papan dikirim sebagai gambar atau PDF. Menonton langsung dari HP siswa tersedia di aplikasi Trido untuk komputer, saat berada di Wi-Fi yang sama.
            </p>
          )}
        </section>
      </div>
    </Screen>
  );
};

export const ShareDialog: React.FC<ShareDialogProps> = (props) => (props.isOpen ? <SharePage {...props} /> : null);

export default ShareDialog;
