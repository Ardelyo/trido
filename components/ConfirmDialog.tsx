import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from '../utils/translations';
import { Modal, useDialogIds } from './a11y/Modal';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'danger' | 'primary';
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen, title, message,
  onConfirm, onCancel,
  confirmLabel,
  cancelLabel,
  confirmVariant = 'danger',
}) => {
  const { t } = useTranslation();
  const resolvedConfirm = confirmLabel || t('confirm', 'Konfirmasi');
  const resolvedCancel = cancelLabel || t('cancel', 'Batal');

  const { titleId, descId } = useDialogIds();

  return (
    <Modal
      open={isOpen}
      onClose={onCancel}
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descId}
      initialFocus="[data-autofocus]"
      zIndex={150}
      panelClassName="bg-white rounded-sheet p-6 shadow-2xl shadow-black/10 w-[340px] max-w-[calc(100vw-2rem)] border border-slate-100"
    >
      <div className="flex items-start gap-4 mb-6">
        <div aria-hidden="true" className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
          confirmVariant === 'danger' ? 'bg-rose-50' : 'bg-trido/5'
        }`}>
          <AlertTriangle size={20} className={confirmVariant === 'danger' ? 'text-rose-600' : 'text-trido'} />
        </div>
        <div>
          <h2 id={titleId} className="font-display font-black text-ink text-[16px] leading-tight mb-1.5">{title}</h2>
          <p id={descId} className="text-[13.5px] text-slate-600 font-medium leading-relaxed">{message}</p>
        </div>
      </div>
      <div className="flex gap-2.5 justify-end">
        <button
          type="button"
          data-autofocus
          onClick={onCancel}
          className="min-h-11 px-5 py-2.5 rounded-xl text-[13.5px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors active:scale-95"
        >
          {resolvedCancel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`min-h-11 px-5 py-2.5 rounded-xl text-[13.5px] font-bold text-white transition-all active:scale-95 shadow-md ${
            confirmVariant === 'danger'
              ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-200'
              : 'bg-trido hover:bg-trido-deep shadow-trido/20'
          }`}
        >
          {resolvedConfirm}
        </button>
      </div>
    </Modal>
  );
};
