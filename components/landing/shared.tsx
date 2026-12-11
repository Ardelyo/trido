import { useEffect, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { motion, useMotionValue, useSpring } from "motion/react";
import { cn } from "./cn";
import { Button } from "../ui/Button";
import { ease, spring } from "../../design/motion";

export function useMedia(query: string) {
  const [m, setM] = useState(() => (typeof window !== "undefined" ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const fn = () => setM(mq.matches);
    fn();
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [query]);
  return m;
}

export function Logo({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className={cn("grid size-8 place-items-center rounded-control", light ? "bg-white" : "bg-trido")}>
        <svg viewBox="0 0 24 24" className={cn("size-[18px]", light ? "fill-trido stroke-trido" : "fill-white stroke-white")}>
          <path d="M7 4.5v15l4.2-4.1 2.9 5.1 2.4-1.3-2.9-5H19L7 4.5Z" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      </span>
      <span className={cn("display text-2xl", light ? "text-white" : "text-trido")} style={{ letterSpacing: "-0.06em" }}>Trido</span>
    </span>
  );
}

/** A button that gives under the finger. Everything tappable on the landing page uses it. */
const MotionButton = motion.create(Button);
export function PressButton(props: React.ComponentProps<typeof MotionButton>) {
  return <MotionButton whileTap={{ scale: 0.95 }} transition={spring.snappy} {...props} />;
}

/** Click handler for the links into the app: switch views in place when the router can. */
export const launcher = (onLaunchApp?: () => void) => (e: MouseEvent) => {
  if (!onLaunchApp || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  onLaunchApp();
};

/** Leans a few pixels towards the mouse. Does nothing for touch. */
export function Magnetic({ children, className }: { children: ReactNode; className?: string }) {
  const x = useSpring(useMotionValue(0), spring.dock);
  const y = useSpring(useMotionValue(0), spring.dock);
  const move = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - r.left - r.width / 2) * 0.14);
    y.set((e.clientY - r.top - r.height / 2) * 0.24);
  };
  const reset = () => {
    x.set(0);
    y.set(0);
  };
  return (
    <motion.span className={cn("inline-flex", className)} style={{ x, y }} onPointerMove={move} onPointerLeave={reset}>
      {children}
    </motion.span>
  );
}

/** A section heading that arrives once, when it is first seen. */
export function Heading({ title, sub, light, className }: { title: string; sub?: string; light?: boolean; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -12% 0px" }}
      transition={{ duration: 0.7, ease: ease.out }}
    >
      <h2 className={cn("display land-h2 max-w-[18ch]", light ? "text-white" : "text-trido")}>{title}</h2>
      {sub && <p className={cn("mt-5 max-w-[52ch] text-lg leading-relaxed", light ? "text-white/75" : "text-ink/70")}>{sub}</p>}
    </motion.div>
  );
}
