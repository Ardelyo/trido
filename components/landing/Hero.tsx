import { useRef } from "react";
import { motion, useScroll, useTransform } from "motion/react";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { useI18n } from "./i18n";
import { Magnetic, launcher, useMedia } from "./shared";
import LiveBoard from "./LiveBoard";
import { buttonClass } from "../ui/Button";
import { ease, spring } from "../../design/motion";

/** Words rise out of their own line, one after another. */
function Rise({ text, delay = 0 }: { text: string; delay?: number }) {
  return (
    <>
      {text.split(" ").map((word, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.14em] -mb-[0.14em] align-bottom">
          <motion.span className="inline-block" initial={{ y: "115%" }} animate={{ y: 0 }} transition={{ duration: 0.8, delay: delay + i * 0.07, ease: ease.out }}>
            {word}
            {" "}
          </motion.span>
        </span>
      ))}
    </>
  );
}

export default function Hero({ onLaunchApp }: { onLaunchApp?: () => void }) {
  const { t, lang } = useI18n();
  const h = t.hero;
  const board = useRef<HTMLDivElement>(null);
  const wide = useMedia("(min-width: 1024px)");
  const { scrollYProgress } = useScroll({ target: board, offset: ["start end", "start 25%"] });
  const rotateX = useTransform(scrollYProgress, [0, 1], [11, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], [0.94, 1]);

  return (
    <section id="top" className="paper-grain relative overflow-hidden pt-28 sm:pt-36">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <motion.a
          href="#new"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: ease.out }}
          className="group inline-flex min-h-11 items-center gap-3 rounded-full border border-ink/15 bg-white py-1 pl-1.5 pr-5 text-sm font-semibold text-ink transition-colors hover:border-trido"
        >
          <motion.span initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ ...spring.bouncy, delay: 0.5 }} className="display rounded-full bg-sun px-3 py-1.5 text-base">
            {h.badge}
          </motion.span>
          {h.chip}
          <ArrowDown size={16} className="transition-transform duration-200 group-hover:translate-y-0.5" />
        </motion.a>

        <h1 key={lang} className="display land-h1 mt-6 text-ink">
          <span className="block">
            <Rise text={h.h1a} delay={0.1} />
          </span>
          <span className="block text-trido">
            <span className="land-sweep" style={{ animationDelay: "0.9s" }}>
              <Rise text={h.h1b} delay={0.45} />
            </span>
          </span>
        </h1>

        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.8, ease: ease.out }} className="mt-7 flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <p className="max-w-[48ch] text-lg leading-relaxed text-ink/75 sm:text-xl">{h.sub}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Magnetic>
              <a href="/app" onClick={launcher(onLaunchApp)} className={buttonClass("primary", "group min-h-14 px-8 text-base shadow-lift active:scale-95 transition")}>
                {h.cta}
                <ArrowUpRight size={18} className="transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </a>
            </Magnetic>
            <a href="#new" className={buttonClass("secondary", "min-h-14 px-7 text-base active:scale-95 transition")}>
              {h.more}
            </a>
          </div>
        </motion.div>

        <div id="board" ref={board} className="relative mt-14 scroll-mt-24 pb-16 sm:mt-20 sm:pb-24" style={{ perspective: 1800 }}>
          <motion.div initial={{ opacity: 0, y: 60 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.smooth, delay: 1 }}>
            <motion.div style={wide ? { rotateX, scale, transformOrigin: "50% 0%" } : undefined}>
              <LiveBoard />
            </motion.div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
