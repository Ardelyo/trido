import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { useI18n } from "./i18n";
import { Logo, PressButton, launcher } from "./shared";
import { cn } from "./cn";
import type { Lang } from "./content";
import { buttonClass } from "../ui/Button";
import { ease, spring } from "../../design/motion";

const SECTIONS = ["new", "flow", "voice", "agents", "story", "faq"] as const;

export function LangToggle({ light, id = "lang" }: { light?: boolean; id?: string }) {
  const { lang, setLang, t } = useI18n();
  const opts: Lang[] = ["id", "en"];
  return (
    <div role="group" aria-label={t.nav.language} className={cn("flex rounded-full border p-0.5", light ? "border-white/40" : "border-ink/20")}>
      {opts.map((o) => {
        const on = lang === o;
        return (
          <PressButton
            key={o}
            variant="ghost"
            onClick={() => setLang(o)}
            pressed={on}
            className={cn(
              "relative px-3.5 hover:bg-transparent active:bg-transparent",
              on ? (light ? "text-trido hover:text-trido" : "text-white hover:text-white") : light ? "text-white/80 hover:text-white" : "text-ink/70",
            )}
          >
            {on && <motion.span layoutId={`${id}-pill`} className={cn("absolute inset-0 rounded-full", light ? "bg-white" : "bg-ink")} transition={spring.snappy} />}
            <span className="relative">{o === "id" ? "ID" : "EN"}</span>
          </PressButton>
        );
      })}
    </div>
  );
}

/** The section currently under the middle of the screen, to mark it in the navigation. */
function useCurrentSection() {
  const [current, setCurrent] = useState<string>("");
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setCurrent(e.target.id)),
      { rootMargin: "-45% 0px -54% 0px" },
    );
    ["top", ...SECTIONS].forEach((id) => {
      const el = document.getElementById(id);
      if (el) seen.observe(el);
    });
    return () => seen.disconnect();
  }, []);
  return current;
}

export default function Navbar({ onLaunchApp }: { onLaunchApp?: () => void }) {
  const { t } = useI18n();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const current = useCurrentSection();
  const links = SECTIONS.map((id) => ({ id, label: t.nav[id] }));

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <motion.header initial={{ y: -80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.6, ease: ease.out }} className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-4">
        <div className={cn("mx-auto flex max-w-[1240px] items-center justify-between gap-2 rounded-full border py-1.5 pl-4 pr-1.5 transition-all duration-300", scrolled ? "border-ink/10 bg-white shadow-lift" : "border-transparent")}>
          <a href="#top" aria-label="Trido 2.0" className="flex min-h-11 items-center gap-1.5">
            <Logo />
            <span className="rounded-full bg-sun px-2 py-0.5 text-xs font-bold text-ink">2.0</span>
          </a>
          <nav className="hidden items-center xl:flex" onPointerLeave={() => setHover(null)}>
            {links.map((l) => (
              <a
                key={l.id}
                href={`#${l.id}`}
                onPointerEnter={() => setHover(l.id)}
                aria-current={current === l.id ? "true" : undefined}
                className={cn("relative rounded-full px-3.5 py-2.5 text-sm font-semibold transition-colors", current === l.id ? "text-trido" : "text-ink/75")}
              >
                {hover === l.id && <motion.span layoutId="nav-hover" transition={spring.snappy} className="absolute inset-0 rounded-full bg-ink/5" />}
                <span className="relative">{l.label}</span>
                {current === l.id && <motion.span layoutId="nav-current" transition={spring.smooth} className="absolute inset-x-3.5 bottom-1 h-0.5 rounded-full bg-trido" />}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <div className="hidden sm:block">
              <LangToggle id="nav" />
            </div>
            <a href="/app" onClick={launcher(onLaunchApp)} className={buttonClass("primary", "group transition active:scale-95")}>
              {t.nav.cta}
              <ArrowUpRight size={16} className="hidden transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 sm:block" />
            </a>
            <PressButton aria-label={t.nav.menu} aria-expanded={open} onClick={() => setOpen(true)} className="size-(--hit) px-0 xl:hidden">
              <Menu size={20} />
            </PressButton>
          </div>
        </div>
      </motion.header>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={t.nav.menu}
            className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-trido px-6 pb-8 pt-4 text-white"
            initial={{ clipPath: "circle(0% at 92% 4%)" }}
            animate={{ clipPath: "circle(150% at 92% 4%)" }}
            exit={{ clipPath: "circle(0% at 92% 4%)" }}
            transition={{ duration: 0.55, ease: ease.inOut }}
          >
            <div className="flex items-center justify-between">
              <Logo light />
              <PressButton autoFocus aria-label={t.nav.close} onClick={() => setOpen(false)} className="size-(--hit) px-0">
                <X size={20} />
              </PressButton>
            </div>
            <nav className="mt-8 flex flex-1 flex-col">
              {links.map((l, i) => (
                <motion.a
                  key={l.id}
                  href={`#${l.id}`}
                  onClick={() => setOpen(false)}
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...spring.smooth, delay: 0.15 + i * 0.05 }}
                  className="display border-b border-white/15 py-3.5 text-3xl"
                >
                  {l.label}
                </motion.a>
              ))}
            </nav>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <LangToggle light id="sheet" />
              <a href="/app" onClick={launcher(onLaunchApp)} className={buttonClass("primary", "min-h-14 bg-sun px-8 text-base text-ink hover:bg-sun-soft active:bg-sun-soft")}>
                {t.nav.cta}
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
