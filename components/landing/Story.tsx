import { useRef } from "react";
import { motion, useScroll, useTransform } from "motion/react";
import { Mic } from "lucide-react";
import { useI18n } from "./i18n";
import { Heading } from "./shared";

const PHOTO = "/pak-damar.jpg";

export default function Story() {
  const { t } = useI18n();
  const s = t.story;
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const imgY = useTransform(scrollYProgress, [0, 1], ["-6%", "6%"]);
  const tilt = useTransform(scrollYProgress, [0, 1], [-8, 5]);

  return (
    <section id="story" ref={ref} className="relative scroll-mt-24 overflow-hidden bg-trido py-20 text-white sm:py-28">
      <div className="mx-auto grid max-w-[1240px] gap-14 px-4 sm:px-8 lg:grid-cols-12 lg:items-center lg:gap-10">
        <div className="lg:col-span-7">
          <Heading title={s.title} light />
          <p className="mt-8 max-w-[52ch] text-lg leading-relaxed text-white/90 sm:text-xl">{s.p1}</p>
          <p className="mt-4 max-w-[52ch] text-lg leading-relaxed text-white/90 sm:text-xl">{s.p2}</p>
          <p className="mt-8">
            <span className="display text-2xl">{s.name}</span>
            <span className="block text-white/75">{s.role}</span>
          </p>
          <p className="mt-10 border-t border-white/20 pt-6 font-serif text-3xl italic leading-tight text-sun">{s.tagline}</p>
        </div>

        <div className="lg:col-span-5">
          <div className="relative mx-auto w-full max-w-md lg:max-w-none">
            <div className="relative aspect-[4/5] overflow-hidden rounded-t-full rounded-b-3xl bg-trido-deep">
              <motion.img src={PHOTO} alt={s.photo} loading="lazy" style={{ y: imgY, scale: 1.08 }} className="h-full w-full object-cover object-top" />
            </div>
            <motion.div style={{ rotate: tilt }} className="absolute -bottom-5 -left-1 flex items-center gap-3 rounded-2xl bg-sun px-5 py-4 text-ink shadow-float sm:-left-8">
              <span className="grid size-10 place-items-center rounded-full bg-trido text-white">
                <Mic size={20} />
              </span>
              <span className="display text-xl">{s.sticker}</span>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}
