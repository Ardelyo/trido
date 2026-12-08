import React, { useEffect, useId, useRef, useState } from 'react';
import { useStore } from '../../store';
import { readStoredNickname, useStudentQuizStore } from '../../stores/studentQuizStore';
import { joinAsStudent } from '../../stores/quizSocketBridge';
import { getStudentStrings } from './strings';

const JOIN_TIMEOUT_MS = 8000;
const MAX_NICKNAME = 24;

/**
 * Nickname gate for students (viewer role). Shown until the student joined or chose to only watch; the nickname is
 * remembered for the tab session (sessionStorage) so a reload rejoins silently. After "Hanya menonton" a small pill
 * lets the student join later.
 */
export const StudentJoinGate: React.FC = () => {
  const language = useStore((s) => s.language);
  const joinStatus = useStudentQuizStore((s) => s.joinStatus);
  const joinError = useStudentQuizStore((s) => s.joinError);
  const dismissed = useStudentQuizStore((s) => s.dismissed);
  const [value, setValue] = useState(() => readStoredNickname());
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descId = useId();
  const errorId = useId();
  const t = getStudentStrings(language);

  // A join that never gets an answer (server unreachable) must not leave the form stuck on "Menyambung…".
  useEffect(() => {
    if (joinStatus !== 'joining') return;
    const timer = setTimeout(() => useStudentQuizStore.getState().onJoinError('offline'), JOIN_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [joinStatus]);

  const visible = joinStatus !== 'joined' && !dismissed;

  useEffect(() => {
    if (visible) inputRef.current?.focus();
  }, [visible]);

  if (joinStatus === 'joined') return null;

  if (dismissed) {
    return (
      <button
        type="button"
        onClick={() => useStudentQuizStore.getState().reopen()}
        className="fixed bottom-4 right-4 z-[70] min-h-[44px] rounded-full bg-trido px-5 text-sm font-bold text-white shadow-xl"
      >
        {t.joinPill}
      </button>
    );
  }

  const joining = joinStatus === 'joining';
  const errorText = joinError ? (t.joinErrors[joinError] ?? t.joinErrors.generic) : '';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const nickname = value.trim();
    if (!nickname || joining) return;
    joinAsStudent(nickname);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/50 p-3 sm:items-center" data-testid="student-join-gate">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={(e) => { if (e.key === 'Escape') useStudentQuizStore.getState().dismiss(); }}
        className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl"
      >
        <h2 id={titleId} className="font-display text-xl font-extrabold text-ink">{t.joinTitle}</h2>
        <p id={descId} className="mb-4 mt-1 text-sm text-slate-600">{t.joinDesc}</p>
        <form onSubmit={submit} className="space-y-3" noValidate>
          <div>
            <label htmlFor={`${titleId}-nick`} className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-500">
              {t.nicknameLabel}
            </label>
            <input
              id={`${titleId}-nick`}
              ref={inputRef}
              type="text"
              value={value}
              maxLength={MAX_NICKNAME}
              autoComplete="nickname"
              autoCapitalize="words"
              enterKeyHint="go"
              placeholder={t.nicknamePlaceholder}
              aria-invalid={!!errorText}
              aria-describedby={errorText ? errorId : undefined}
              onChange={(e) => setValue(e.target.value)}
              className="min-h-[48px] w-full rounded-xl border-2 border-slate-300 px-3 text-base text-ink outline-none focus:border-trido"
            />
          </div>
          <p id={errorId} role="alert" className="min-h-4 text-sm font-semibold text-rose-700">{errorText}</p>
          <button
            type="submit"
            disabled={!value.trim() || joining}
            className="min-h-[48px] w-full rounded-xl bg-trido px-4 text-base font-bold text-white disabled:opacity-50"
          >
            {joining ? t.joining : t.joinButton}
          </button>
          <button
            type="button"
            onClick={() => useStudentQuizStore.getState().dismiss()}
            className="min-h-[44px] w-full rounded-xl px-4 text-sm font-semibold text-slate-600 underline underline-offset-4"
          >
            {t.watchOnly}
          </button>
        </form>
      </div>
    </div>
  );
};

export default StudentJoinGate;
