/**
 * The example board in the hero: a sentence is heard, the board builds, and the visitor takes
 * over. It never switches on its own, so nobody loses what they are playing with.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { Activity, CircleHelp, Mic, Network, RotateCcw, Timer as TimerIcon } from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./cn";
import { PressButton } from "./shared";
import { MapDemo, PendulumDemo, QuizDemo, ToolsDemo } from "./demos";
import { spring, variants } from "../../design/motion";

type Phase = "idle" | "listening" | "thinking" | "done";

const SCENES = [
  { icon: Activity, View: PendulumDemo },
  { icon: CircleHelp, View: QuizDemo },
  { icon: Network, View: MapDemo },
  { icon: TimerIcon, View: ToolsDemo },
];

const TYPE_MS = 30;

export default function LiveBoard() {
  const { t, lang } = useI18n();
  const d = t.demo;
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.3 });
  const [scene, setScene] = useState(0);
  const [run, setRun] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [typed, setTyped] = useState(0);
  const said = d.say[scene];
  const { View, icon: Icon } = SCENES[scene];
  const titles = [d.sim.title, d.quiz.title, d.map.title, d.tools.title];

  useEffect(() => {
    if (!seen) return;
    if (reduce) {
      setTyped(said.length);
      setPhase("done");
      return;
    }
    setPhase("listening");
    setTyped(0);
    const timers: ReturnType<typeof setTimeout>[] = [];
    let n = 0;
    const typing = setInterval(() => {
      n += 1;
      setTyped(n);
      if (n < said.length) return;
      clearInterval(typing);
      timers.push(setTimeout(() => setPhase("thinking"), 250));
      timers.push(setTimeout(() => setPhase("done"), 850));
    }, TYPE_MS);
    return () => {
      clearInterval(typing);
      timers.forEach(clearTimeout);
    };
  }, [seen, reduce, said, run]);

  const pick = (i: number) => {
    setScene(i);
    setRun((r) => r + 1);
    setPhase(reduce ? "done" : "listening");
    setTyped(0);
  };

  return (
    <div ref={ref} role="region" aria-label={d.label}>
      <div role="group" aria-label={d.label} className="mb-3 grid grid-cols-2 gap-1 sm:flex sm:justify-center">
        {d.tabs.map((label, i) => {
          const TabIcon = SCENES[i].icon;
          const on = i === scene;
          return (
            <PressButton
              key={label}
              variant="ghost"
              pressed={on}
              onClick={() => pick(i)}
              className={cn("relative shrink-0 px-5", on && "text-white hover:bg-transparent hover:text-white active:bg-transparent")}
            >
              {on && <motion.span layoutId="scene-pill" transition={spring.snappy} className="absolute inset-0 rounded-full bg-ink" />}
              <TabIcon size={16} className="relative" />
              <span className="relative">{label}</span>
            </PressButton>
          );
        })}
      </div>

      <div className="rounded-sheet border border-ink/10 bg-white p-2 shadow-float sm:p-3">
        <div className="dotgrid relative h-[38rem] overflow-hidden rounded-surface sm:h-[34rem]">
          <div className="absolute inset-x-2 bottom-[5.5rem] top-2 sm:inset-x-6 sm:top-5">
            <AnimatePresence mode="wait">
              {phase === "done" && (
                <motion.div
                  key={`${scene}-${lang}-${run}`}
                  initial={{ opacity: 0, y: 28, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.15 } }}
                  transition={spring.smooth}
                  className="flex h-full flex-col overflow-hidden rounded-surface border border-ink/10 bg-white shadow-lift"
                >
                  <div className="flex shrink-0 items-center gap-2 border-b border-ink/10 px-4 py-2.5">
                    <Icon size={16} className="text-trido" />
                    <span className="truncate text-sm font-bold text-ink">{titles[scene]}</span>
                  </div>
                  <div className="min-h-0 flex-1">
                    <View />
                  </div>
                </motion.div>
              )}
              {phase === "thinking" && (
                <motion.div key="thinking" variants={variants.fade} initial="hidden" animate="show" exit="exit" className="grid h-full gap-3 p-6" aria-hidden>
                  {[62, 100, 84].map((w, i) => (
                    <motion.span
                      key={w}
                      className="block origin-left self-center rounded-control bg-trido/15"
                      style={{ width: `${w}%`, height: i === 1 ? "9rem" : "2.5rem" }}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ ...spring.smooth, delay: i * 0.08 }}
                    />
                  ))}
                </motion.div>
              )}
              {phase === "listening" && (
                <motion.div key="listening" variants={variants.scaleIn} initial="hidden" animate="show" exit="exit" className="grid h-full place-items-center px-4 text-center">
                  <div>
                    <div className="flex h-12 items-center justify-center gap-1" aria-hidden>
                      {Array.from({ length: 28 }, (_, i) => (
                        <span key={i} className="wave-bar block h-12 w-1 rounded-full bg-trido" style={{ animationDelay: `${(i % 9) * 0.09}s`, animationDuration: `${0.7 + (i % 5) * 0.12}s` }} />
                      ))}
                    </div>
                    <p className="display mt-5 max-w-[22ch] text-3xl text-ink sm:text-4xl">
                      “{said.slice(0, typed)}
                      <span className="caret ml-0.5 inline-block h-[0.9em] w-[3px] translate-y-1 bg-trido" />”
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="absolute inset-x-2 bottom-2 mx-auto flex max-w-xl items-center gap-3 rounded-full bg-ink p-2 text-white shadow-float sm:bottom-4">
            <span className="relative grid size-11 shrink-0 place-items-center rounded-full bg-sun text-ink">
              {phase === "listening" && <span className="mic-ring absolute inset-0 rounded-full bg-sun" />}
              <Mic size={20} className="relative" />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="text-xs text-white/65" role="status">{phase === "listening" || phase === "idle" ? d.listening : phase === "thinking" ? d.thinking : d.done}</p>
              <p className="line-clamp-2 text-sm font-semibold">{said}</p>
            </div>
            <PressButton variant="ghost" aria-label={d.replay} title={d.replay} className="size-(--hit) shrink-0 px-0 text-white hover:bg-white/15 hover:text-white active:bg-white/25" onClick={() => pick(scene)}>
              <RotateCcw size={18} />
            </PressButton>
          </div>
        </div>
      </div>
      <p className="mx-auto mt-3 max-w-[60ch] text-center text-sm text-ink/60">{d.note}</p>
    </div>
  );
}
