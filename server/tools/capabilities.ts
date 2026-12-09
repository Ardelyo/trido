import type { ModelCapability } from "./types";

export const MODEL_CAPABILITIES: Record<string, ModelCapability> = {
  'gemini-3.8-flash': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 60,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'gemini-3.7-flash': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 45,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'gemini-3.7-flash-preview': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 45,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'gemini-3.5-flash-lite': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 35,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'gemini-3.5-flash': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 35,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'gemini-3.1-flash-lite': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 30,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'gemini-2.0-flash-exp': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 30,
    supportsLessonEngine: true,
    recommendedTemperature: 0.7
  },
  'trido-model:latest': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 35,
    supportsLessonEngine: true,
    recommendedTemperature: 0.2
  },
  'trido-gemma:2b': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 20,
    supportsLessonEngine: true,
    recommendedTemperature: 0.15
  },
  'ornith-1.5:9b': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 35,
    supportsLessonEngine: true,
    recommendedTemperature: 0.2
  },
  'qwen3.5-aggressive:9b': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 35,
    supportsLessonEngine: true,
    recommendedTemperature: 0.2
  },
  'gemma-4-31b-it': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 25,
    supportsLessonEngine: true,
    recommendedTemperature: 0.3
  },
  'ollama-local': {
    supportsComplexSchema: true,
    maxToolCallsPerRequest: 20,
    supportsLessonEngine: true,
    recommendedTemperature: 0.2
  }
};

export const getCapability = (modelName: string): ModelCapability => {
  if (MODEL_CAPABILITIES[modelName]) {
    return MODEL_CAPABILITIES[modelName];
  }
  if (modelName.startsWith('gemini-')) {
    return MODEL_CAPABILITIES['gemini-3.8-flash'] || MODEL_CAPABILITIES['gemini-3.7-flash'];
  }
  return MODEL_CAPABILITIES['gemma-4-31b-it'];
};
