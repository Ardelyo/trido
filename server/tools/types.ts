export const Type = {
  TYPE_UNSPECIFIED: "TYPE_UNSPECIFIED",
  STRING: "STRING",
  NUMBER: "NUMBER",
  INTEGER: "INTEGER",
  BOOLEAN: "BOOLEAN",
  ARRAY: "ARRAY",
  OBJECT: "OBJECT"
} as const;

export interface FunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, any>;
}

export interface ViewportBounds {
  width: number;
  height: number;
}

export interface ModelCapability {
  supportsComplexSchema: boolean;
  maxToolCallsPerRequest: number;
  supportsLessonEngine: boolean;
  recommendedTemperature: number;
}
