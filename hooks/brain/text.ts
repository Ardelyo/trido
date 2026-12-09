import type { LessonPlan } from '../../types';

// ============================================================================
// SYNTHESIZED FALLBACK TEXT (tidak bergantung pada model)
// ============================================================================
export const synthesizeFallbackResponse = (functionCalls: any[], lessonPlan: LessonPlan | null): string => {
  if (functionCalls.length === 0) {
    return 'Baik, ada yang bisa saya bantu?';
  }

  const toolNames = functionCalls.map((c) => c.name);
  const mindmapCount = functionCalls.filter((c) => c.name === 'add_mindmap_node').length;
  const hasQuiz = functionCalls.some(
    (c) => c.name === 'add_component' && String(c.args?.componentType || '').startsWith('QUIZ'),
  );
  const hasDocument = functionCalls.some(
    (c) => c.name === 'add_component' && ['DOCUMENT_PAGE', 'MARKDOWN_NOTE'].includes(c.args?.componentType),
  );
  const hasApp = toolNames.includes('add_interactive_app');
  const topic = lessonPlan?.topic || '';

  if (mindmapCount > 0) {
    return `Peta konsep${topic ? ` ${topic}` : ''} sudah ${mindmapCount > 3 ? 'dibuat' : 'diperbarui'} dengan ${mindmapCount} elemen. Ketik "lanjut" untuk materi berikutnya, atau minta detail tambahan pada bagian tertentu.`;
  }
  if (hasQuiz) {
    return `Soal latihan${topic ? ` tentang ${topic}` : ''} sudah siap di papan! Beri waktu murid mengerjakan, lalu kita bahas bersama.`;
  }
  if (hasDocument) {
    return `Materi${topic ? ` ${topic}` : ''} sudah saya siapkan di papan. Mau saya tambahkan quiz untuk latihan?`;
  }
  if (hasApp) {
    return 'Aplikasi interaktif sudah ditambahkan ke papan. Coba klik dan jelajahi bersama murid.';
  }
  return 'Sudah selesai dikerjakan di papan!';
};

/** Defense-in-depth: if raw JSON or markdown JSON blocks leak into the model's text, strip them. */
export const cleanModelText = (text: string | undefined): string => {
  let cleanMsg = text?.trim() || '';
  if (
    cleanMsg.startsWith('{') ||
    cleanMsg.startsWith('```json') ||
    cleanMsg.includes('"functionCalls"') ||
    cleanMsg.includes('"textResponse"') ||
    cleanMsg.includes('json\n') ||
    cleanMsg.includes('Salin\n{')
  ) {
    try {
      const jsonMatch = cleanMsg.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const innerMatch = jsonMatch[0].match(/"textResponse"\s*:\s*"([\s\S]*?)(?<!\\)"/);
        if (innerMatch && innerMatch[1]) {
          cleanMsg = innerMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
        } else {
          cleanMsg = cleanMsg
            .replace(/```(?:json)?[\s\S]*?```/gi, '')
            .replace(/\{[\s\S]*\}/g, '')
            .replace(/json\s+Salin\s*/gi, '')
            .trim();
        }
      }
    } catch (_) {}
  }
  return cleanMsg.trim();
};

export const newStreamMessageId = () =>
  `msg_stream_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
