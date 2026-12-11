/** Three of the class tools, working. The rest are named. */
import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useI18n } from "./i18n";
import { Heading, PressButton } from "./shared";
import { Scoreboard, Timer } from "./demos";
import { ease, spring } from "../../design/motion";

const SPIN_S = 2.4;

function Wheel() {
  const { t } = useI18n();
  const x = t.tools;
  const reduce = useReducedMotion();
  const [angle, setAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const n = x.names.length;
  const slice = 360 / n;

  const spin = () => {
    if (spinning) return;
    const winner = Math.floor(Math.random() * n);
    // Slice 0 starts at the top; turn so that the middle of the winner ends under the pointer.
    const target = 360 - (winner * slice + slice / 2);
    const next = angle + 360 * 4 + ((target - (angle % 360) + 360) % 360);
    setAngle(next);
    setPicked(null);
    if (reduce) {
      setPicked(x.names[winner]);
      return;
    }
    setSpinning(true);
    setTimeout(() => {
      setSpinning(false);
      setPicked(x.names[winner]);
    }, SPIN_S * 1000);
  };

  const point = (deg: number, r: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${100 + r * Math.cos(a)} ${100 + r * Math.sin(a)}`;
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3">
      <div className="relative size-44">
        <span aria-hidden className="absolute -top-1 left-1/2 z-10 h-0 w-0 -translate-x-1/2 border-x-[10px] border-t-[18px] border-x-transparent border-t-ink" />
        <motion.svg viewBox="0 0 200 200" className="size-full" initial={false} animate={{ rotate: angle }} transition={{ duration: reduce ? 0 : SPIN_S, ease: ease.out }} aria-hidden>
          {x.names.map((name, i) => (
            <g key={name}>
              <path d={`M100 100 L${point(i * slice, 98)} A98 98 0 0 1 ${point((i + 1) * slice, 98)} Z`} className={["fill-trido", "fill-sun", "fill-ink"][i % 3]} />
              <text transform={`rotate(${i * slice + slice / 2} 100 100)`} x="100" y="36" textAnchor="middle" fontSize="17" fontWeight="700" className={i % 3 === 1 ? "fill-ink" : "fill-white"}>
                {name}
              </text>
            </g>
          ))}
          <circle cx="100" cy="100" r="16" className="fill-white" />
        </motion.svg>
      </div>
      <PressButton variant="primary" onClick={spin} aria-disabled={spinning}>{spinning ? x.spinning : x.spin}</PressButton>
      <p className="h-8" role="status">
        <AnimatePresence>
          {picked && (
            <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={spring.bouncy} className="display inline-block rounded-full bg-sun px-4 py-1 text-lg">
              {x.picked}: {picked}
            </motion.span>
          )}
        </AnimatePresence>
      </p>
    </div>
  );
}

export default function Tools() {
  const { t } = useI18n();
  const x = t.tools;
  const panels = [
    { name: t.demo.tools.timer, view: <Timer /> },
    { name: x.wheel, view: <Wheel /> },
    { name: t.demo.tools.score, view: <Scoreboard /> },
  ];
  return (
    <section id="tools" className="scroll-mt-24 bg-white py-20 sm:py-28">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <Heading title={x.title} sub={x.sub} />
        <div className="mt-12 grid divide-y divide-ink/10 rounded-sheet border border-ink/15 lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          {panels.map((p) => (
            <div key={p.name} className="flex h-[24rem] flex-col p-6 sm:p-8">
              <h3 className="display text-xl text-ink">{p.name}</h3>
              <div className="min-h-0 flex-1">{p.view}</div>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <span className="mr-1 font-semibold text-ink">{x.rest}</span>
          {x.list.map((name) => (
            <motion.span key={name} whileHover={{ y: -3 }} transition={spring.snappy} className="rounded-full border border-ink/15 px-4 py-2 text-sm font-medium text-ink/80 transition-colors hover:border-trido hover:bg-trido hover:text-white">
              {name}
            </motion.span>
          ))}
        </div>
      </div>
    </section>
  );
}
