/**
 * The four moments of a lesson. On a wide screen the picture stays put and changes as the steps
 * scroll past; on a phone each step carries its own picture.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useInView } from "motion/react";
import { Check, ChevronLeft, ChevronRight, Eraser, Hand, Highlighter, Pencil } from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./cn";
import { Heading, useMedia } from "./shared";
import { ease, spring } from "../../design/motion";

const appear = (i: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { ...spring.smooth, delay: 0.1 + i * 0.09 },
});

function Plan() {
  const { t } = useI18n();
  const p = t.flow.plan;
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= p.topic.length) return;
    const id = setTimeout(() => setN(n + 1), n === 0 ? 500 : 75);
    return () => clearTimeout(id);
  }, [n, p.topic]);
  return (
    <div className="flex h-full flex-col justify-center gap-4 p-6 sm:p-10">
      <motion.p {...appear(0)} className="display text-2xl text-ink sm:text-3xl">{p.ask}</motion.p>
      <motion.p {...appear(1)} className="flex h-14 items-center rounded-surface border-2 border-sun bg-white px-4 text-lg text-ink">
        {p.topic.slice(0, n)}
        <span className="caret ml-0.5 inline-block h-6 w-0.5 bg-trido" />
      </motion.p>
      <motion.div {...appear(2)} className="flex flex-wrap gap-2 text-sm font-semibold">
        {[p.grade, p.length].map((c) => (
          <span key={c} className="rounded-full border-2 border-trido bg-trido/10 px-4 py-2 text-trido">{c}</span>
        ))}
      </motion.div>
      <motion.span {...appear(3)} className="w-fit rounded-full bg-trido px-6 py-3 text-sm font-semibold text-white">{p.button}</motion.span>
    </div>
  );
}

function Prepare() {
  const { t } = useI18n();
  const f = t.flow;
  return (
    <div className="grid h-full grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 p-3 sm:p-5">
      <ul className="flex flex-col gap-2">
        {f.sections.map((s, i) => (
          <motion.li key={s.t} {...appear(i)} className={cn("rounded-control border bg-white p-2.5", i === 0 ? "border-trido" : "border-ink/10")}>
            <span className="flex items-center justify-between gap-1">
              <span className="truncate text-xs font-bold text-ink sm:text-sm">{s.t}</span>
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...spring.bouncy, delay: 0.7 + i * 0.3 }} className="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                <Check size={12} strokeWidth={3} />
              </motion.span>
            </span>
            <span className="text-xs text-ink/55">{s.m} {f.summary.min}</span>
          </motion.li>
        ))}
      </ul>
      <motion.div {...appear(2)} className="flex min-w-0 flex-col gap-3">
        <div className="flex-1 rounded-surface border border-ink/10 bg-white p-4">
          <p className="display text-lg text-ink sm:text-2xl">{f.card.title}</p>
          <ul className="mt-3 space-y-2 text-sm text-ink/75">
            {f.card.points.map((x) => (
              <li key={x} className="flex gap-2"><span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-trido" />{x}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-control border border-dashed border-ink/25 p-3 text-xs text-ink/65">
          {f.note}
          <span className="ml-2 inline-flex items-center gap-1 font-semibold text-emerald-700"><Check size={12} strokeWidth={3} />{f.checked}</span>
        </div>
      </motion.div>
    </div>
  );
}

function Teach() {
  const { t } = useI18n();
  const f = t.flow;
  const icons = [Pencil, Highlighter, Eraser, Hand];
  return (
    <div className="relative h-full p-4 sm:p-8">
      <motion.div {...appear(0)} className="absolute right-4 top-4 z-10 flex items-center gap-2 rounded-full bg-white px-4 py-2 shadow-float">
        <span className="size-2.5 rounded-full bg-sun" />
        <span className="display text-base tabular-nums">19:42</span>
      </motion.div>
      <motion.div {...appear(1)} className="flex h-full flex-col justify-center pb-14">
        <p className="display text-3xl text-ink sm:text-4xl">{f.card.title}</p>
        <ul className="mt-5 space-y-3 text-lg text-ink/80">
          {f.card.points.map((x, i) => (
            <li key={x} className="relative w-fit">
              {x}
              {i === 0 && (
                <svg viewBox="0 0 200 12" preserveAspectRatio="none" className="absolute -bottom-2 left-0 h-3 w-full" aria-hidden>
                  <motion.path d="M2 8 C60 2 140 12 198 5" className="fill-none stroke-rose-600" strokeWidth="3" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.9, duration: 0.7, ease: ease.out }} />
                </svg>
              )}
            </li>
          ))}
        </ul>
      </motion.div>
      <motion.div {...appear(3)} className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
        <span className="grid size-11 place-items-center rounded-full bg-white shadow-float"><ChevronLeft size={20} /></span>
        <span className="flex gap-1 rounded-full bg-white p-1 shadow-float">
          {icons.map((Icon, i) => (
            <span key={f.tools[i]} title={f.tools[i]} className={cn("grid size-10 place-items-center rounded-full", i === 0 ? "bg-trido text-white" : "text-ink/70")}>
              <Icon size={18} />
            </span>
          ))}
        </span>
        <span className="grid size-11 place-items-center rounded-full bg-trido text-white shadow-float"><ChevronRight size={20} /></span>
      </motion.div>
    </div>
  );
}

function Summary() {
  const { t } = useI18n();
  const f = t.flow;
  const used = [22, 31, 12, 5];
  const top = 36;
  return (
    <div className="flex h-full flex-col justify-center gap-5 p-6 sm:p-10">
      <motion.p {...appear(0)} className="display text-2xl text-ink sm:text-3xl">{f.summary.title}</motion.p>
      <ul className="space-y-3">
        {f.sections.map((s, i) => (
          <motion.li key={s.t} {...appear(i)} className="grid grid-cols-[7rem_1fr_3.5rem] items-center gap-3 text-sm">
            <span className="truncate font-semibold text-ink">{s.t}</span>
            <span className="relative h-4">
              <span className="absolute inset-y-0 left-0 rounded-full bg-ink/10" style={{ width: `${(s.m / top) * 100}%` }} />
              <motion.span className={cn("absolute inset-y-1 left-0 origin-left rounded-full", used[i] > s.m ? "bg-rose-600" : "bg-trido")} style={{ width: `${(used[i] / top) * 100}%` }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ ...spring.smooth, delay: 0.5 + i * 0.12 }} />
            </span>
            <span className="text-right tabular-nums text-ink/70">{used[i]} {f.summary.min}</span>
          </motion.li>
        ))}
      </ul>
      <motion.p {...appear(5)} className="flex gap-5 text-xs text-ink/65">
        <span className="flex items-center gap-2"><span className="h-3 w-6 rounded-full bg-ink/10" />{f.summary.planned}</span>
        <span className="flex items-center gap-2"><span className="h-2 w-6 rounded-full bg-trido" />{f.summary.used}</span>
      </motion.p>
    </div>
  );
}

const SCENES = [Plan, Prepare, Teach, Summary];

function Screen({ index }: { index: number }) {
  const { lang } = useI18n();
  const Scene = SCENES[index];
  return (
    <div className="h-[24rem] overflow-hidden rounded-sheet border border-ink/10 bg-white p-2 shadow-float sm:h-[28rem]" aria-hidden>
      <div className="dotgrid h-full overflow-hidden rounded-surface">
        <AnimatePresence mode="wait">
          <motion.div key={`${index}-${lang}`} className="h-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
            <Scene />
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function Step({ index, title, text, active, onSeen, wide }: { index: number; title: string; text: string; active: boolean; onSeen: (i: number) => void; wide: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const centred = useInView(ref, { margin: "-48% 0px -48% 0px" });
  const near = useInView(ref, { once: true, amount: 0.4 });
  useEffect(() => {
    if (centred) onSeen(index);
  }, [centred, index, onSeen]);
  return (
    <li ref={ref} className="flex flex-col justify-center gap-5 lg:min-h-[60vh]">
      <div className={cn("flex gap-4 transition-opacity duration-300", wide && !active && "opacity-35")}>
        <motion.span animate={{ scale: wide && active ? 1.1 : 1 }} transition={spring.bouncy} className={cn("display grid size-11 shrink-0 place-items-center rounded-full text-lg", !wide || active ? "bg-sun text-ink" : "bg-ink/10 text-ink")}>
          {index + 1}
        </motion.span>
        <div>
          <h3 className="display land-h3 text-ink">{title}</h3>
          <p className="mt-3 max-w-[40ch] text-lg leading-relaxed text-ink/70">{text}</p>
        </div>
      </div>
      {!wide && near && <Screen index={index} />}
    </li>
  );
}

export default function LessonFlow() {
  const { t } = useI18n();
  const f = t.flow;
  const wide = useMedia("(min-width: 1024px)");
  const [active, setActive] = useState(0);
  return (
    <section id="flow" className="scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <Heading title={f.title} sub={f.sub} />
        <div className="mt-12 grid gap-12 lg:mt-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
          <ol className="space-y-14 lg:space-y-0">
            {f.steps.map((s, i) => (
              <Step key={s.t} index={i} title={s.t} text={s.d} active={active === i} onSeen={setActive} wide={wide} />
            ))}
          </ol>
          {wide && (
            <div>
              <div className="sticky top-[calc(50vh-14rem)] py-[6vh]">
                <Screen index={active} />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
