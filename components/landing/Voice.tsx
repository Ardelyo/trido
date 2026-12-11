/** "Hey Trido": tap a sentence and watch the mark land on the card, as it does on the board. */
import { useEffect, useRef, useState } from "react";
import { motion, useInView } from "motion/react";
import { Mic } from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./cn";
import { Heading, PressButton } from "./shared";
import { ease, spring } from "../../design/motion";

type Marks = Record<string, "circle" | "underline" | "highlight">;

function Marked({ kind, children }: { kind?: Marks[string]; children: string }) {
  const draw = { initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { duration: 0.6, ease: ease.out } };
  return (
    <span className="relative inline-block whitespace-nowrap">
      {kind === "highlight" && <motion.span className="absolute -inset-x-1 inset-y-0.5 origin-left rounded bg-sun" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.5, ease: ease.out }} />}
      <span className="relative">{children}</span>
      {kind === "underline" && (
        <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="absolute -bottom-1.5 left-0 h-2.5 w-full" aria-hidden>
          <motion.path d="M2 6 C30 2 70 9 98 4" className="fill-none stroke-rose-600" strokeWidth="2.5" strokeLinecap="round" {...draw} />
        </svg>
      )}
      {kind === "circle" && (
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="pointer-events-none absolute -inset-x-3 -inset-y-2 h-[calc(100%+1rem)] w-[calc(100%+1.5rem)]" aria-hidden>
          <motion.path d="M62 4 C20 -1 2 10 4 22 C6 36 42 39 66 36 C92 33 99 24 96 15 C93 6 74 3 44 6" className="fill-none stroke-rose-600" strokeWidth="2.5" strokeLinecap="round" {...draw} />
        </svg>
      )}
    </span>
  );
}

export default function Voice() {
  const { t, lang } = useI18n();
  const v = t.voice;
  const card = useRef<HTMLDivElement>(null);
  const seen = useInView(card, { once: true, amount: 0.7 });
  const [marks, setMarks] = useState<Marks>({});
  const [last, setLast] = useState<number | null>(null);

  const say = (i: number) => {
    const c = v.commands[i];
    setLast(i);
    setMarks((m) => (c.mark === "clear" ? {} : { ...m, [c.target]: c.mark as Marks[string] }));
  };

  // One demonstration on arrival; after that the visitor does the talking.
  useEffect(() => {
    if (!seen) return;
    const id = setTimeout(() => say(0), 600);
    return () => clearTimeout(id);
  }, [seen, lang]);

  return (
    <section id="voice" className="scroll-mt-24 bg-ink py-20 text-white sm:py-28">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <Heading title={v.title} sub={v.sub} light />
        <div className="mt-12 grid gap-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:items-center">
          <div className="flex flex-col items-start gap-3">
            {v.commands.map((c, i) => (
              <PressButton
                key={c.say}
                variant="ghost"
                onClick={() => say(i)}
                pressed={last === i}
                className={cn(
                  "min-h-14 max-w-full justify-start whitespace-normal border border-white/20 px-5 text-left text-base text-white hover:bg-white/10 hover:text-white active:bg-white/20",
                  last === i && "border-sun bg-sun text-ink hover:bg-sun hover:text-ink active:bg-sun",
                )}
                icon={<Mic size={18} className="shrink-0" />}
              >
                “{c.say}”
              </PressButton>
            ))}
          </div>

          <motion.div ref={card} initial={{ rotate: 1.5, y: 30 }} whileInView={{ rotate: 0, y: 0 }} viewport={{ once: true }} transition={spring.smooth} className="rounded-sheet bg-white p-7 text-ink sm:p-12">
            <p className="display text-3xl sm:text-5xl">{v.cardTitle}</p>
            <p key={lang} className="mt-6 text-xl leading-[2.4] sm:text-2xl sm:leading-[2.3]">
              {v.text.map((piece, i) =>
                "k" in piece && piece.k ? (
                  <Marked key={`${i}-${marks[piece.k] ?? "none"}`} kind={marks[piece.k]}>{piece.s}</Marked>
                ) : (
                  <span key={i}>{piece.s}</span>
                ),
              )}
            </p>
          </motion.div>
        </div>
        <p className="mt-10 max-w-[70ch] text-white/75">{v.more}</p>
        <p className="mt-2 max-w-[70ch] text-sm text-white/55">{v.needs}</p>
      </div>
    </section>
  );
}
