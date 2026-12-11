import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Check } from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./cn";
import { Heading, PressButton } from "./shared";
import { spring } from "../../design/motion";

/** One front agent that writes on the board, three specialists it calls. Pick one to see when. */
function Network() {
  const { t } = useI18n();
  const a = t.agents;
  const [pick, setPick] = useState(0);
  const x = [50, 150, 250];
  return (
    <div className="rounded-sheet bg-white p-5 sm:p-7">
      <div className="rounded-surface bg-trido p-5 text-white sm:p-6">
        <h3 className="display text-3xl">{a.front.t}</h3>
        <p className="mt-2 leading-relaxed text-white/85">{a.front.d}</p>
      </div>
      <svg viewBox="0 0 300 48" preserveAspectRatio="none" className="h-12 w-full" aria-hidden>
        {x.map((to, i) => (
          <path key={to} d={`M150 0 C150 30 ${to} 18 ${to} 48`} className={cn("fill-none transition-colors", pick === i ? "land-flow stroke-trido" : "stroke-ink/15")} strokeWidth={pick === i ? 3 : 2} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className="grid gap-2 sm:grid-cols-3">
        {a.team.map((m, i) => (
          <PressButton
            key={m.t}
            pressed={pick === i}
            onClick={() => setPick(i)}
            onPointerEnter={(e) => e.pointerType === "mouse" && setPick(i)}
            className={cn("h-full flex-col items-start justify-start gap-2 whitespace-normal rounded-surface p-4 text-left leading-snug", pick === i && "border-trido bg-trido/5 hover:bg-trido/5")}
          >
            <span className="text-base font-bold text-ink">{m.t}</span>
            <span className="text-sm font-normal text-ink/65">{m.d}</span>
          </PressButton>
        ))}
      </div>
      <div className="mt-4 min-h-24 rounded-surface bg-paper/60 p-4" aria-live="polite">
        <p className="text-sm text-ink/60">{a.calledWhen}</p>
        <AnimatePresence mode="wait">
          <motion.p key={a.team[pick].ask} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8, transition: { duration: 0.1 } }} transition={spring.snappy} className="mt-1 font-semibold leading-snug text-ink">
            “{a.team[pick].ask}”
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  );
}

export default function Agents() {
  const { t } = useI18n();
  const a = t.agents;
  return (
    <section id="agents" className="scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <Heading title={a.title} sub={a.sub} />
        <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
          <div>
            <ul className="grid gap-6 sm:grid-cols-2">
              {a.points.map((p) => (
                <li key={p.t} className="flex gap-3">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-sun text-ink">
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <div>
                    <h3 className="font-bold text-ink">{p.t}</h3>
                    <p className="mt-1 leading-relaxed text-ink/70">{p.d}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-10">
              <h3 className="font-bold text-ink">{a.filesTitle}</h3>
              <ul className="mt-3 border-t border-ink/15">
                {a.files.map((f) => (
                  <li key={f.href} className="border-b border-ink/15">
                    <a href={f.href} target="_blank" rel="noreferrer" className="group flex min-h-12 items-center justify-between gap-3 py-2 transition-colors hover:text-trido">
                      <span className="font-semibold">{f.label}</span>
                      <span className="flex min-w-0 items-center gap-2">
                        <code className="truncate font-mono text-xs text-ink/55">{f.href}</code>
                        <ArrowUpRight size={16} className="shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <Network />
        </div>
      </div>
    </section>
  );
}
