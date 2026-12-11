import { useState } from "react";
import { motion } from "motion/react";
import { ArrowUpRight } from "lucide-react";
import { useI18n } from "./i18n";
import { cn } from "./cn";
import { Heading } from "./shared";
import { spring } from "../../design/motion";

/** The changes as one ruled list. A sun bar follows whichever line is pointed at or focused. */
export default function WhatsNew() {
  const { t } = useI18n();
  const n = t.new;
  const [active, setActive] = useState<number | null>(null);
  return (
    <section id="new" className="scroll-mt-24 bg-white py-20 sm:py-28">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <Heading title={n.title} sub={n.sub} />
        <ul className="mt-12 border-t border-ink/15" onPointerLeave={() => setActive(null)}>
          {n.items.map((item, i) => (
            <li key={item.t} className="border-b border-ink/15">
              <a
                href={item.href}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="group relative grid gap-2 px-3 py-6 sm:px-5 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto] md:items-center md:gap-8 md:py-8"
              >
                {active === i && <motion.span layoutId="new-bar" transition={spring.snappy} className="absolute inset-0 rounded-surface bg-sun" />}
                <h3 className="display land-h3 relative text-ink transition-transform duration-300 group-hover:translate-x-1">{item.t}</h3>
                <p className={cn("relative max-w-[58ch] leading-relaxed transition-colors", active === i ? "text-ink" : "text-ink/65")}>{item.d}</p>
                <ArrowUpRight size={24} className="relative hidden text-trido transition-transform duration-300 group-hover:-translate-y-1 group-hover:translate-x-1 md:block" />
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
