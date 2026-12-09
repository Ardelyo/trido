import { createLogger } from "../../utils/logger";

const logger = createLogger('ai-tools');

export const extractThinking = (response: any): string => {
  if (response?.thought) return response.thought;

  try {
    const parts = response?.candidates?.[0]?.content?.parts || [];
    const thoughtPart = parts.find((p: any) => p.thought === true || p.type === 'thinking');
    if (thoughtPart?.text) return thoughtPart.text;
  } catch (e) {
    logger.warn('Failed to extract structured thinking', e);
  }

  const text = response?.text || response?.content || '';
  const patterns = [
    /<\|channel>thought\s*([\s\S]*?)<channel\|>/,
    /<thought>(.*?)<\/thought>/s,
    /```thinking\n(.*?)\n```/s,
    /\[THINKING\](.*?)\[\/THINKING\]/s,
    /<think>(.*?)<\/think>/s,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1].trim();
  }

  return '';
};
