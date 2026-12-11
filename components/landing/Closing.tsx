import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, ArrowUpRight, Download, Plus } from "lucide-react";
import { useI18n } from "./i18n";
import { LangToggle } from "./Navbar";
import { Heading, Logo, Magnetic, PressButton, launcher } from "./shared";
import { cn } from "./cn";
import { LINKS } from "./content";
import { buttonClass } from "../ui/Button";
import { ease, spring } from "../../design/motion";

export function Faq() {
  const { t } = useI18n();
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto grid max-w-[1240px] gap-10 px-4 sm:px-8 lg:grid-cols-12 lg:gap-16">
        <Heading title={t.faq.title} className="lg:col-span-4" />
        <div className="lg:col-span-8">
          {t.faq.items.map((it, i) => {
            const isOpen = open === i;
            return (
              <div key={it.q} className="border-t border-ink/20 last:border-b">
                <PressButton
                  variant="ghost"
                  onClick={() => setOpen(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  className="min-h-18 w-full justify-between gap-6 whitespace-normal rounded-none px-1 text-left text-lg leading-snug text-ink sm:text-xl"
                >
                  {it.q}
                  <motion.span animate={{ rotate: isOpen ? 135 : 0 }} transition={spring.bouncy} className={cn("grid size-10 shrink-0 place-items-center rounded-full border transition-colors", isOpen ? "border-trido bg-trido text-white" : "border-ink/30 text-ink")}>
                    <Plus size={16} />
                  </motion.span>
                </PressButton>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: ease.out }} className="overflow-hidden">
                      <p className="max-w-[60ch] px-1 pb-6 leading-relaxed text-ink/75">{it.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function Cta({ onLaunchApp }: { onLaunchApp?: () => void }) {
  const { t } = useI18n();
  const c = t.cta;
  return (
    <section className="px-3 pb-3 sm:px-5 sm:pb-5">
      <div className="relative mx-auto max-w-[1240px] overflow-hidden rounded-sheet bg-sun px-6 py-16 sm:px-14 sm:py-24">
        <Heading title={c.title} className="[&_h2]:text-ink" />
        <p className="mt-5 text-lg text-ink/75">{c.sub}</p>
        <div className="mt-9 flex flex-wrap items-center gap-3">
          <Magnetic>
            <a href="/app" onClick={launcher(onLaunchApp)} className={buttonClass("primary", "group min-h-16 bg-ink px-10 text-lg transition hover:bg-trido-deep active:scale-95")}>
              {c.button}
              <ArrowUpRight size={20} className="transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </a>
          </Magnetic>
          <a href={LINKS.desktop} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "group min-h-16 px-7 text-base transition active:scale-95")}>
            <Download size={18} className="transition-transform duration-200 group-hover:translate-y-0.5" />
            {c.desktop}
          </a>
          <a href={LINKS.code} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "min-h-16 px-5 text-base underline underline-offset-4")}>
            {c.code}
          </a>
        </div>
        <p className="mt-4 text-sm text-ink/70">{c.desktopNote}</p>
      </div>
    </section>
  );
}

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="mx-auto max-w-[1240px] px-4 pb-10 pt-12 sm:px-8">
      <div className="flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-3">
          <Logo />
          <p className="max-w-[52ch] text-sm leading-relaxed text-ink/70">{t.footer.by}</p>
        </div>
        <div className="flex items-center gap-3">
          <LangToggle id="foot" />
          <motion.a href="#top" aria-label={t.footer.top} whileHover={{ y: -4 }} whileTap={{ scale: 0.92 }} transition={spring.bouncy} className="grid size-12 place-items-center rounded-full bg-trido text-white">
            <ArrowUp size={20} />
          </motion.a>
        </div>
      </div>
      <p className="mt-10 border-t border-ink/15 pt-6 text-sm text-ink/60">{t.footer.rights}</p>
    </footer>
  );
}
