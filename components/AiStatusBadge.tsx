import React from 'react';
import { Button } from './ui/Button';

interface AiStatusBadgeProps {
  status: {
    mode?: 'agent' | 'gemini' | 'ollama' | 'vertex' | 'unavailable';
    text: string;
    detail: string;
    ready?: boolean;
    dot: string;
    action?: string | null;
  };
  onPullModel: () => void;
  onClick?: () => void;
}

/**
 * Which AI is answering, in one quiet line. When it is ready this is a ghost button to the
 * settings. When it is not, the problem is plain text and the way out is one outlined button,
 * so the header's only filled button stays "Asisten".
 */
export const AiStatusBadge: React.FC<AiStatusBadgeProps> = ({ status, onPullModel, onClick }) => {
  const ready = status.ready !== false && status.mode !== 'unavailable';
  const dot = <span aria-hidden className={`size-2 rounded-full shrink-0 ${status.dot}`} />;

  if (ready) {
    return (
      <Button variant="ghost" onClick={onClick} title={`${status.detail} (Pengaturan)`} className="min-w-0 max-w-full">
        {dot}
        <span className="truncate font-medium">{status.text}</span>
      </Button>
    );
  }

  return (
    <div role="status" title={status.detail} className="flex items-center gap-3 min-w-0 max-w-full text-sm">
      {dot}
      <span className="truncate font-medium text-amber-800">{status.text}</span>
      {status.action === 'PULL_MODEL' && <Button onClick={onPullModel}>Unduh model</Button>}
      {status.action === 'OPEN_SETTINGS' && <Button onClick={onClick}>Atur AI</Button>}
    </div>
  );
};
