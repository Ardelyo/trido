import { create } from 'zustand';
import type { AppStore } from './stores/slices/types';
import { bindPersistenceStore } from './stores/slices/persistence';
import { createAgentSlice } from './stores/slices/agentSlice';
import { createChatSlice } from './stores/slices/chatSlice';
import { createCanvasSlice } from './stores/slices/canvasSlice';
import { createWidgetsSlice } from './stores/slices/widgetsSlice';
import { createUiSlice } from './stores/slices/uiSlice';
import { createSettingsSlice } from './stores/slices/settingsSlice';
import { createPagesSlice } from './stores/slices/pagesSlice';
import { createSessionSlice } from './stores/slices/sessionSlice';
import { createLessonSlice } from './stores/slices/lessonSlice';

export { defaultExperimentalConfig } from './stores/slices/settingsDefaults';
export type { AppStore } from './stores/slices/types';

// The store is the composition of independent slices (see stores/slices/*). Behaviour of each action is
// unchanged from the former monolith; slices only share state through `set` / `get`.
export const useStore = create<AppStore>((set, get, api) => {
  bindPersistenceStore(api);
  return {
    ...createSessionSlice(set, get, api),
    ...createLessonSlice(set, get, api),
    ...createAgentSlice(set, get, api),
    ...createChatSlice(set, get, api),
    ...createCanvasSlice(set, get, api),
    ...createWidgetsSlice(set, get, api),
    ...createUiSlice(set, get, api),
    ...createSettingsSlice(set, get, api),
    ...createPagesSlice(set, get, api),
  };
});
