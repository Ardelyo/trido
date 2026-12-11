/**
 * The four things on the landing page's example board. They are real, small versions the visitor
 * can use, not pictures of the app.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { Check, Minus, Pause, Play, Plus, RotateCcw, X } from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./cn";
import { PressButton } from "./shared";
import { ease, spring } from "../../design/motion";

/* ───────────── Pendulum ───────────── */
const GRAVITY = [9.8, 1.6, 24.8];
const PIVOT = { x: 200, y: 18 };
const SWING = 0.42; // radians

export function PendulumDemo() {
  const { t } = useI18n();
  const s = t.demo.sim;
  const reduce = useReducedMotion();
  const [length, setLength] = useState(1.5);
  const [place, setPlace] = useState(0);
  const [running, setRunning] = useState(!reduce);
  const period = 2 * Math.PI * Math.sqrt(length / GRAVITY[place]);

  const stage = useRef<SVGSVGElement>(null);
  const rod = useRef<SVGLineElement>(null);
  const bob = useRef<SVGCircleElement>(null);
  const phase = useRef(0);
  const seen = useInView(stage);

  useEffect(() => {
    const px = 70 + length * 62;
    const draw = () => {
      const a = SWING * Math.cos(phase.current);
      const x = PIVOT.x + px * Math.sin(a);
      const y = PIVOT.y + px * Math.cos(a);
      rod.current?.setAttribute("x2", String(x));
      rod.current?.setAttribute("y2", String(y));
      bob.current?.setAttribute("cx", String(x));
      bob.current?.setAttribute("cy", String(y));
    };
    draw();
    if (!running || !seen) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // The phase is accumulated, so changing the length mid-swing does not make the bob jump.
      phase.current += (Math.min(now - last, 50) / 1000) * ((2 * Math.PI) / period);
      last = now;
      draw();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [length, period, running, seen]);

  return (
    <div className="grid h-full min-h-0 grid-rows-[1fr_auto] sm:grid-cols-[1.5fr_1fr] sm:grid-rows-1">
      <div className="dotgrid relative min-h-0">
        <svg ref={stage} viewBox="0 0 400 290" className="absolute inset-0 h-full w-full" aria-hidden>
          <rect x="140" y="8" width="120" height="8" rx="4" className="fill-ink" />
          <path d="M 130 262 Q 200 290 270 262" className="fill-none stroke-ink/15" strokeWidth="3" strokeDasharray="2 8" strokeLinecap="round" />
          <line ref={rod} x1={PIVOT.x} y1={PIVOT.y} className="stroke-ink" strokeWidth="2.5" />
          <circle ref={bob} r="20" className="fill-sun stroke-ink" strokeWidth="3" />
        </svg>
        <PressButton
          variant="secondary"
          className="absolute bottom-3 left-3 shadow-lift"
          icon={running ? <Pause size={16} /> : <Play size={16} />}
          onClick={() => setRunning((r) => !r)}
        >
          {running ? s.pause : s.play}
        </PressButton>
      </div>

      <div className="flex flex-col gap-4 border-t border-ink/10 p-4 sm:justify-center sm:border-l sm:border-t-0 sm:p-6">
        <div>
          <p className="text-sm text-ink/65">{s.period}</p>
          <p className="display text-5xl tabular-nums text-trido" aria-live="polite">
            {period.toFixed(1)}
            <span className="ml-2 text-lg tracking-normal text-ink/60">{s.unit}</span>
          </p>
        </div>
        <label className="block text-sm font-semibold text-ink">
          <span className="flex justify-between">
            {s.length}
            <span className="tabular-nums text-trido">{length.toFixed(1)} m</span>
          </span>
          <input type="range" min={0.5} max={3} step={0.1} value={length} onChange={(e) => setLength(Number(e.target.value))} className="land-range mt-1 w-full" />
        </label>
        <div role="group" aria-label={s.place} className="grid grid-cols-3 gap-1 rounded-full bg-ink/5 p-1">
          {s.places.map((name, i) => (
            <PressButton
              key={name}
              variant="ghost"
              pressed={place === i}
              onClick={() => setPlace(i)}
              className={cn("relative px-2", place === i && "text-white hover:bg-transparent hover:text-white active:bg-transparent")}
            >
              {place === i && <motion.span layoutId="place-pill" transition={spring.snappy} className="absolute inset-0 rounded-full bg-trido" />}
              <span className="relative">{name}</span>
            </PressButton>
          ))}
        </div>
        <p className="hidden text-sm leading-snug text-ink/60 lg:block">{s.hint}</p>
      </div>
    </div>
  );
}

/* ───────────── Quiz ───────────── */
export function QuizDemo() {
  const { t } = useI18n();
  const q = t.demo.quiz;
  const [index, setIndex] = useState(0);
  const [tried, setTried] = useState<number[]>([]);
  const [firstTry, setFirstTry] = useState(0);
  const [done, setDone] = useState(false);
  const item = q.questions[index];
  const solved = tried.includes(item.correct);
  const last = index === q.questions.length - 1;

  const choose = (i: number) => {
    if (solved || tried.includes(i)) return;
    if (i === item.correct && tried.length === 0) setFirstTry((n) => n + 1);
    setTried((x) => [...x, i]);
  };
  const next = () => {
    if (last) return setDone(true);
    setIndex(index + 1);
    setTried([]);
  };
  const again = () => {
    setIndex(0);
    setTried([]);
    setFirstTry(0);
    setDone(false);
  };

  if (done) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.bouncy}>
          <p className="text-base text-ink/65">{q.result}</p>
          <p className="display mt-1 text-8xl text-trido">
            {firstTry}
            <span className="text-4xl tracking-normal text-ink/40"> {q.of} {q.questions.length}</span>
          </p>
          <PressButton variant="primary" className="mt-6" icon={<RotateCcw size={16} />} onClick={again}>{q.again}</PressButton>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col justify-center gap-3 p-4 sm:p-8">
      <div className="flex gap-1.5" aria-label={`${index + 1} ${q.of} ${q.questions.length}`}>
        {q.questions.map((x, i) => (
          <span key={x.q} className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/10">
            <motion.span className="block h-full origin-left bg-trido" initial={false} animate={{ scaleX: i < index || (i === index && solved) ? 1 : 0 }} transition={spring.smooth} />
          </span>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={index} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.22, ease: ease.out }}>
          <p className="display text-xl text-ink sm:text-2xl">{item.q}</p>
          <div className="mt-3 grid gap-2">
            {item.options.map((option, i) => {
              const picked = tried.includes(i);
              const right = picked && i === item.correct;
              const wrong = picked && i !== item.correct;
              return (
                <motion.div key={option} animate={wrong ? { x: [0, -8, 7, -4, 2, 0] } : { x: 0 }} transition={{ duration: 0.4 }}>
                  <PressButton
                    onClick={() => choose(i)}
                    aria-disabled={solved || picked}
                    className={cn(
                      "w-full justify-between rounded-surface border-2 px-4 py-3 text-base",
                      right && "border-emerald-600 bg-emerald-50 text-emerald-900 hover:bg-emerald-50",
                      wrong && "border-rose-500 bg-rose-50 text-rose-900 hover:bg-rose-50",
                    )}
                  >
                    {option}
                    <span className="grid size-6 place-items-center">
                      {right && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.bouncy}><Check size={20} strokeWidth={3} /></motion.span>}
                      {wrong && <X size={20} strokeWidth={3} />}
                    </span>
                  </PressButton>
                </motion.div>
              );
            })}
          </div>
        </motion.div>
      </AnimatePresence>
      <div className="flex min-h-(--hit) items-center justify-between gap-3" role="status">
        <p className={cn("text-sm font-semibold", solved ? "text-emerald-700" : "text-rose-700")}>
          {solved ? q.right : tried.length ? q.wrong : ""}
        </p>
        {solved && <PressButton variant="primary" onClick={next}>{last ? q.finish : q.next}</PressButton>}
      </div>
    </div>
  );
}

/* ───────────── Concept map ───────────── */
export function MapDemo() {
  const { t } = useI18n();
  const m = t.demo.map;
  const [open, setOpen] = useState<boolean[]>(() => m.branches.map(() => true));
  return (
    <div className="flex h-full flex-col items-center justify-center overflow-y-auto p-3 sm:p-6">
      <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.bouncy} className="display rounded-full bg-ink px-6 py-3 text-xl text-white sm:text-2xl">
        {m.root}
      </motion.span>
      {/* Ends at 1/6, 1/2 and 5/6: the middle of the three columns below. */}
      <svg viewBox="0 0 672 40" preserveAspectRatio="none" className="h-8 w-full max-w-2xl shrink-0 sm:h-10" aria-hidden>
        {["M336 0 C336 26 112 14 112 40", "M336 0 L336 40", "M336 0 C336 26 560 14 560 40"].map((d, i) => (
          <motion.path key={d} d={d} className="fill-none stroke-trido" strokeWidth="2" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: 0.15 + i * 0.08 }} />
        ))}
      </svg>
      <div className="grid w-full max-w-2xl grid-cols-3 items-start gap-2 sm:gap-4">
        {m.branches.map((b, i) => (
          <div key={b.name} className="flex flex-col items-stretch gap-2">
            <PressButton
              variant="primary"
              aria-expanded={open[i]}
              onClick={() => setOpen((o) => o.map((v, j) => (j === i ? !v : v)))}
              icon={open[i] ? <Minus size={14} /> : <Plus size={14} />}
              className="px-2"
            >
              {b.name}
            </PressButton>
            <AnimatePresence initial>
              {open[i] && b.leaves.map((leaf, j) => (
                <motion.span
                  key={leaf}
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0, transition: { ...spring.snappy, delay: 0.3 + j * 0.06 } }}
                  exit={{ opacity: 0, y: -8, transition: { duration: 0.12 } }}
                  className="rounded-control border border-trido/25 bg-white px-2 py-2.5 text-center text-xs font-semibold leading-tight text-ink sm:text-sm"
                >
                  {leaf}
                </motion.span>
              ))}
            </AnimatePresence>
          </div>
        ))}
      </div>
      <p className="mt-4 text-center text-sm text-ink/60">{m.hint}</p>
    </div>
  );
}

/* ───────────── Timer + scoreboard ───────────── */
export function Timer({ seconds = 300 }: { seconds?: number }) {
  const { t } = useI18n();
  const x = t.demo.tools;
  const [left, setLeft] = useState(seconds);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(id);
  }, [running]);
  const R = 52;
  const round = 2 * Math.PI * R;
  const clock = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3">
      <div className="relative size-36 sm:size-44">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
          <circle cx="60" cy="60" r={R} className="fill-none stroke-ink/10" strokeWidth="10" />
          <circle cx="60" cy="60" r={R} className="fill-none stroke-sun transition-[stroke-dashoffset] duration-1000 ease-linear" strokeWidth="10" strokeLinecap="round" strokeDasharray={round} strokeDashoffset={round * (1 - left / seconds)} />
        </svg>
        <span className="display absolute inset-0 grid place-items-center text-3xl tabular-nums text-ink sm:text-4xl">{clock}</span>
      </div>
      <div className="flex gap-2">
        <PressButton variant="primary" icon={running ? <Pause size={16} /> : <Play size={16} />} onClick={() => setRunning((r) => !r)}>
          {running ? x.pause : x.start}
        </PressButton>
        <PressButton aria-label={x.reset} onClick={() => { setRunning(false); setLeft(seconds); }}>
          <RotateCcw size={16} />
        </PressButton>
      </div>
    </div>
  );
}

export function Scoreboard() {
  const { t } = useI18n();
  const x = t.demo.tools;
  const [scores, setScores] = useState([3, 5, 2]);
  const top = Math.max(10, ...scores);
  return (
    <ul className="flex h-full w-full flex-col justify-center gap-4">
      {x.teams.map((team, i) => (
        <li key={team} className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-semibold text-ink">{team}</span>
              <motion.span key={scores[i]} initial={{ y: -10, opacity: 0, scale: 1.4 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={spring.bouncy} className="display text-2xl tabular-nums text-trido">
                {scores[i]}
              </motion.span>
            </div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-ink/10">
              <motion.div className="h-full origin-left rounded-full bg-trido" initial={false} animate={{ scaleX: scores[i] / top }} transition={spring.smooth} />
            </div>
          </div>
          <PressButton aria-label={`${x.addTo} ${team}`} className="size-(--hit) shrink-0 px-0" onClick={() => setScores((s) => s.map((v, j) => (j === i ? v + 1 : v)))}>
            <Plus size={18} />
          </PressButton>
        </li>
      ))}
    </ul>
  );
}

export function ToolsDemo() {
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-2 p-4 sm:grid-cols-2 sm:grid-rows-1 sm:gap-8 sm:p-8">
      <Timer />
      <Scoreboard />
    </div>
  );
}
