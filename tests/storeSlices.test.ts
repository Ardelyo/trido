import { describe, expect, it } from 'vitest';
import { useStore, defaultExperimentalConfig } from '../store';
import { capMessages, prepareMessages, GREETING_TEXT } from '../stores/slices/messages';

describe('store slice composition', () => {
  it('exposes state and actions from every slice', () => {
    const s = useStore.getState() as any;
    for (const k of ['currentSessionId', 'saveCurrentSession', 'lessonPlan', 'startLesson', 'actionQueue', 'addAction', 'messages',
      'addMessage', 'zoom', 'setViewport', 'domElements', 'deleteWidget', 'isAiDrawerOpen', 'toggleAiDrawer', 'aiPreference',
      'setAiPreference', 'pages', 'addPage', 'boardGeneration', 'undoCanvas', 'setCommitHistory']) {
      expect(s, k).toHaveProperty(k);
    }
    expect(s.experimentalConfig).toEqual({ ...defaultExperimentalConfig, ...s.experimentalConfig });
  });

  it('page actions bump boardGeneration', () => {
    const g = useStore.getState().boardGeneration;
    useStore.getState().addPage();
    expect(useStore.getState().boardGeneration).toBe(g + 1);
    useStore.getState().removePage(useStore.getState().currentPageIndex);
    expect(useStore.getState().boardGeneration).toBe(g + 2);
  });

  it('message helpers assign ids and cap length keeping the greeting', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ role: (i === 0 ? 'model' : 'user') as 'model' | 'user', text: String(i) }));
    const capped = capMessages(many as any, 4);
    expect(capped).toHaveLength(4);
    expect(capped[0].text).toBe('0');
    expect(prepareMessages([{ role: 'model', text: GREETING_TEXT }])[0].id).toBeTruthy();
  });
});
