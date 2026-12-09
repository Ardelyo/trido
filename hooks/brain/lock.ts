// Global request lock to prevent overlapping AI calls across hook instances.
let isProcessingGlobal = false;

export const isGlobalProcessing = (): boolean => isProcessingGlobal;
export const setGlobalProcessing = (value: boolean): void => {
  isProcessingGlobal = value;
};
