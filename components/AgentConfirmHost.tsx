import React from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { useAgentConfirm } from '../services/agentConfirm';

/** Shows the agent layer's questions (irreversible actions, web sources) in Trido's dialog. */
export const AgentConfirmHost: React.FC = () => {
  const head = useAgentConfirm((s) => s.queue[0]);
  const answer = useAgentConfirm((s) => s.answer);
  return (
    <ConfirmDialog
      isOpen={!!head}
      title={head?.title || ''}
      message={head?.message || ''}
      details={head?.details}
      confirmLabel={head?.confirmLabel}
      cancelLabel={head?.cancelLabel}
      alwaysLabel={head?.alwaysLabel}
      confirmVariant={head?.variant || 'danger'}
      onConfirm={() => answer('confirm')}
      onAlways={() => answer('always')}
      onCancel={() => answer('cancel')}
    />
  );
};
