import React, { useState } from 'react';
import { toast } from '../../utils/toast';

interface QuizMultipleChoiceProps {
  config: {
    question?: string;
    statement?: string;
    title?: string;
    options?: string[];
    correctIndex?: number;
    correct?: number;
    rightAnswerIndex?: number;
    explanation?: string;
    questions?: Array<{
      question?: string;
      options?: string[];
      correctIndex?: number;
      correct?: number;
      rightAnswerIndex?: number;
      explanation?: string;
    }>;
  };
}

export const QuizMultipleChoice: React.FC<QuizMultipleChoiceProps> = ({ config }) => {
  const [selected, setSelected] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // Extract question from direct or nested structure
  const questionText = config?.question || 
    config?.statement || 
    config?.questions?.[0]?.question || 
    config?.title || 
    'Pertanyaan Kuis';

  // Extract options
  const rawOptions = config?.options || config?.questions?.[0]?.options;
  const options = Array.isArray(rawOptions) ? rawOptions : [];

  // Extract correct index
  const correctIdx = config?.correctIndex ?? 
    config?.correct ?? 
    config?.rightAnswerIndex ?? 
    config?.questions?.[0]?.correctIndex ?? 
    config?.questions?.[0]?.correct ?? 
    config?.questions?.[0]?.rightAnswerIndex;
  const hasKey = typeof correctIdx === 'number' && correctIdx >= 0 && correctIdx < options.length;

  const explanation = config?.explanation || config?.questions?.[0]?.explanation;
  const isCorrect = selected === correctIdx;

  return (
    <div className="flex w-full h-full flex-col bg-white p-6 font-sans relative select-none">
      <button 
        onClick={() => {
          const text = `${questionText}\n\n${options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n')}`;
          navigator.clipboard.writeText(text);
          toast.success('Soal berhasil disalin!');
        }}
        className="absolute top-4 right-4 p-2 text-ink/60 hover:text-trido hover:bg-trido/5 rounded-lg transition-colors no-print"
        title="Salin Teks Soal"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"></path></svg>
      </button>

      <span className="text-sm font-bold text-trido mb-2">Kuis pilihan ganda</span>

      <h3 className="font-display mb-5 text-lg font-bold text-ink leading-snug pr-8">
        {questionText}
      </h3>

      <div className="flex-1 space-y-2.5 overflow-y-auto pr-2 custom-scrollbar">
        {!options.length && <p className="text-sm text-ink/65">Soal ini belum punya pilihan jawaban.</p>}
        {options.map((opt, i) => {
          let optClass = "border-ink/15 text-ink/85 hover:border-trido/70 hover:bg-trido/3";
          if (submitted) {
            if (i === correctIdx) {
              optClass = "border-emerald-500 bg-emerald-50 text-emerald-800 font-semibold ring-2 ring-emerald-500/20";
            } else if (selected === i && i !== correctIdx) {
              optClass = "border-rose-400 bg-rose-50 text-rose-800 ring-2 ring-rose-400/20";
            } else {
              optClass = "border-ink/10 text-ink/60 opacity-60";
            }
          } else if (selected === i) {
            optClass = "border-trido bg-trido/5 text-ink font-semibold ring-2 ring-trido/50/20";
          }

          return (
            <button
              key={i}
              onClick={() => !submitted && setSelected(i)}
              className={`w-full rounded-2xl border-2 p-3.5 text-left transition-all duration-200 ${optClass} group flex items-center gap-3`}
            >
              <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors font-bold text-xs
                ${submitted && i === correctIdx ? 'border-emerald-500 bg-emerald-500 text-white' : 
                  (submitted && selected === i ? 'border-rose-400 bg-rose-400 text-white' : 
                  (selected === i ? 'border-trido bg-trido text-white' : 'border-ink/20 text-ink/65'))
                }
              `}>
                {submitted && i === correctIdx ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3.5 h-3.5"><polyline points="20 6 9 17 4 12"></polyline></svg>
                ) : submitted && selected === i ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-3.5 h-3.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                ) : (
                  String.fromCharCode(65 + i)
                )}
              </div>
              <span className="text-[14px] leading-relaxed">{opt}</span>
            </button>
          );
        })}
      </div>
      
      <div className="mt-4 border-t border-ink/10 pt-3 flex flex-col gap-2">
        {!hasKey ? (
           <p className="text-sm text-ink/65">Kunci jawaban belum diisi, jadi jawaban tidak dinilai.</p>
        ) : !submitted ? (
           <button 
             disabled={selected === null}
             onClick={() => setSubmitted(true)}
             className="w-full bg-trido font-bold text-white py-3 rounded-xl shadow-md shadow-trido/20 hover:bg-trido-deep transition disabled:opacity-40 disabled:shadow-none text-base no-print"
           >
             Periksa Jawaban
           </button>
        ) : (
           <div className="flex flex-col gap-2">
             <div className={`p-3 rounded-xl flex flex-col gap-1 ${isCorrect ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
               <div className="flex items-center gap-2">
                 <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${isCorrect ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'}`}>
                   {isCorrect ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-4 h-4"><polyline points="20 6 9 17 4 12"></polyline></svg> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="w-4 h-4"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>}
                 </div>
                 <span className="font-bold text-sm">{isCorrect ? 'Hebat! Jawaban Anda Benar' : 'Jawaban Kurang Tepat'}</span>
               </div>
               {explanation && (
                 <p className="text-xs text-ink/75 mt-1 pl-8 leading-relaxed">
                   <strong>Pembahasan:</strong> {explanation}
                 </p>
               )}
             </div>
             
             <div className="flex gap-2">
               <button 
                 onClick={() => { setSelected(null); setSubmitted(false); }}
                 className="flex-1 bg-ink/5 font-bold text-ink/75 py-2.5 rounded-xl hover:bg-ink/10 transition text-base no-print"
               >
                 Coba Lagi
               </button>
             </div>
           </div>
        )}
      </div>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 5px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
      `}</style>
    </div>
  );
};
