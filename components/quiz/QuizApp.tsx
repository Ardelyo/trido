import React, { useState } from 'react';
import { toast } from '../../utils/toast';

interface QuizQuestion {
  type: 'multiple_choice' | 'essay';
  question: string;
  options?: string[];
  correctIndex?: number;
  expectedAnswer?: string;
}

interface QuizAppProps {
  config: {
    title?: string;
    questions?: QuizQuestion[];
  };
}

/** A question with answer options is multiple choice even when no type was sent (the agent sends none). */
export function isChoice(q: QuizQuestion): boolean {
  return q.type === 'multiple_choice' || (q.type !== 'essay' && Array.isArray(q.options) && q.options.length > 0);
}

export const QuizApp: React.FC<QuizAppProps> = ({ config }) => {
  const [answers, setAnswers] = useState<Record<number, any>>({});
  const [submitted, setSubmitted] = useState(false);

  const questions: QuizQuestion[] = Array.isArray(config?.questions)
    ? config.questions.filter((q): q is QuizQuestion => !!q && typeof q === 'object')
    : [];
  const title = config?.title || 'Kuis Interaktif';

  const handleCopy = () => {
    let text = `${title}\n\n`;
    questions.forEach((q, i) => {
      text += `${i + 1}. ${q.question}\n`;
      if (isChoice(q) && q.options) {
        q.options.forEach((opt, j) => {
          text += `   ${String.fromCharCode(65 + j)}. ${opt}\n`;
        });
      }
      text += '\n';
    });
    navigator.clipboard.writeText(text);
    toast.success('Kuis berhasil disalin!');
  };

  const calculateScore = () => {
    let correct = 0;
    let totalMCQ = 0;
    questions.forEach((q, i) => {
      if (isChoice(q)) {
        totalMCQ++;
        if (answers[i] === q.correctIndex) {
          correct++;
        }
      }
    });
    return { correct, total: totalMCQ };
  };

  const { correct, total } = calculateScore();

  return (
    <div className="flex w-full h-full flex-col bg-white p-6 font-sans relative">
      <div className="flex justify-between items-center mb-6">
        <h3 className="font-display text-xl font-bold text-ink leading-snug">
          {title}
        </h3>
        <button 
          onClick={handleCopy}
          className="p-2 text-ink/60 hover:text-trido hover:bg-trido/5 rounded-lg transition-colors no-print"
          title="Salin Teks Kuis"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"></path></svg>
        </button>
      </div>

      <div className="flex-1 space-y-8 overflow-y-auto pr-4 custom-scrollbar pb-10">
        {questions.length === 0 ? (
          <div className="text-center text-ink/65 py-10">Tidak ada soal dalam kuis ini.</div>
        ) : (
          questions.map((q, i) => {
            return (
              <div key={i} className="border-b border-ink/10 pb-6 last:border-0">
                <div className="font-bold text-ink/85 mb-3 flex gap-2">
                  <span className="text-trido">{i + 1}.</span> 
                  <span>{q.question}</span>
                </div>

                {isChoice(q) && (
                  <div className="space-y-2 ml-6">
                    {(q.options || []).map((opt, j) => {
                      const isSelected = answers[i] === j;
                      const isCorrect = submitted && j === q.correctIndex;
                      const isWrong = submitted && isSelected && j !== q.correctIndex;

                      let optClass = "border-ink/15 text-ink/75 hover:bg-ink/3 hover:border-ink/20";
                      
                      if (submitted) {
                        if (isCorrect) {
                          optClass = "border-emerald-500 bg-emerald-50 text-emerald-800 font-medium ring-1 ring-emerald-500";
                        } else if (isWrong) {
                          optClass = "border-rose-400 bg-rose-50 text-rose-800 ring-1 ring-rose-400";
                        } else {
                          optClass = "border-ink/10 text-ink/60 opacity-60";
                        }
                      } else if (isSelected) {
                        optClass = "border-trido/50 bg-trido/5 text-trido-deep ring-1 ring-trido/50";
                      }

                      return (
                        <button
                          key={j}
                          onClick={() => !submitted && setAnswers({ ...answers, [i]: j })}
                          className={`w-full rounded-xl border-2 p-3 text-left transition-all duration-200 ${optClass} flex items-center gap-3`}
                        >
                          <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0
                            ${submitted && isCorrect ? 'border-emerald-500 bg-emerald-500 text-white' : 
                              (submitted && isWrong ? 'border-rose-400 bg-rose-400 text-white' : 
                              (isSelected ? 'border-trido/50 bg-trido/50' : 'border-ink/20'))
                            }
                          `}>
                            {submitted && isCorrect && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3 text-white"><polyline points="20 6 9 17 4 12"></polyline></svg>}
                            {submitted && isWrong && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3 h-3 text-white"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>}
                          </div>
                          <span className="text-[14px]">{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {q.type === 'essay' && (
                  <div className="ml-6">
                    <textarea 
                      placeholder="Ketik jawaban Anda di sini..."
                      value={answers[i] || ''}
                      onChange={(e) => setAnswers({ ...answers, [i]: e.target.value })}
                      disabled={submitted}
                      className="w-full h-24 p-3 border border-ink/20 rounded-xl focus:ring-2 focus:ring-trido/50 focus:border-trido/50 outline-none resize-none font-medium text-ink/85 disabled:bg-ink/3 disabled:text-ink/65"
                    />
                    {submitted && q.expectedAnswer && (
                      <div className="mt-3 p-4 bg-trido/5 border border-trido/10 rounded-xl">
                        <span className="text-sm font-bold text-trido/70 block mb-1">Kunci Jawaban Ekspektasi</span>
                        <p className="text-sm font-medium text-trido-deep">{q.expectedAnswer}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      
      {questions.length > 0 && (
        <div className="mt-4 border-t border-ink/10 pt-4 flex flex-col gap-3 shrink-0">
          {!submitted ? (
            <button 
              onClick={() => setSubmitted(true)}
              className="w-full bg-trido font-bold text-white py-3 rounded-xl shadow-lg shadow-trido/20 hover:bg-trido-deep transition text-base no-print"
            >
              Selesaikan Kuis
            </button>
          ) : (
            <div className="flex flex-col gap-3">
              {total > 0 && (
                <div className="p-3 rounded-xl bg-ink/3 border border-ink/15 text-center">
                  <span className="text-xs font-bold text-ink/65 block mb-1">Skor Pilihan Ganda</span>
                  <span className="text-xl font-bold text-trido">{correct} / {total}</span>
                </div>
              )}
              <button 
                onClick={() => { setAnswers({}); setSubmitted(false); }}
                className="w-full bg-ink/5 font-bold text-ink/75 py-3 rounded-xl hover:bg-ink/10 transition text-base no-print"
              >
                Ulangi Kuis
              </button>
            </div>
          )}
        </div>
      )}

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
      `}</style>
    </div>
  );
};
