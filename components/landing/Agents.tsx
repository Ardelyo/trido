import { ArrowUpRight, Check } from "lucide-react";
import { useI18n } from "./i18n";
import { Reveal, SectionPill } from "./shared";

/** The agent network: one front agent that writes on the board, three read-only specialists. */
function NetworkArt() {
  const { t } = useI18n();
  const a = t.agents;
  return (
    <div className="relative rounded-sheet bg-white p-5 sm:p-7">
      <div className="rounded-surface bg-trido p-5 text-white sm:p-6">
        <div className="text-xs font-semibold text-white/70">01</div>
        <h3 className="display mt-1 text-[1.7rem] leading-tight sm:text-[2rem]">{a.front.t}</h3>
        <p className="mt-2 text-[15px] leading-relaxed text-white/85">{a.front.d}</p>
      </div>
      {/* Lines from the front agent down to each specialist. */}
      <div aria-hidden className="mx-auto grid h-8 w-[78%] grid-cols-3">
        {[0, 1, 2].map((i) => (
          <span key={i} className="mx-auto block h-full w-px border-l-2 border-dashed border-trido/30" />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {a.team.map((m, i) => (
          <div key={m.t} className="rounded-surface border border-ink/10 bg-paper/50 p-4">
            <div className="text-xs font-semibold text-trido">0{i + 2}</div>
            <div className="mt-1 text-base font-semibold leading-snug text-ink">{m.t}</div>
            <p className="mt-1 text-sm leading-snug text-ink/65">{m.d}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Agents() {
  const { t } = useI18n();
  const a = t.agents;
  return (
    <section id="agents" className="scroll-mt-20 pb-16 sm:pb-28">
      <div className="mx-auto max-w-[1320px] px-5 sm:px-8">
        <Reveal>
          <SectionPill n={a.pill} label={a.kicker} />
        </Reveal>
        <div className="mt-6 grid gap-10 lg:grid-cols-[1fr_1.1fr] lg:gap-14">
          <div>
            <Reveal delay={0.08}>
              <h2 className="display max-w-[16ch] text-[clamp(2.2rem,5.5vw,5rem)] leading-[1.06] text-trido">{a.title}</h2>
            </Reveal>
            <Reveal delay={0.14}>
              <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-ink/75">{a.sub}</p>
            </Reveal>
            <ul className="mt-8 grid gap-5 sm:grid-cols-2">
              {a.points.map((p, i) => (
                <Reveal key={p.t} delay={0.18 + i * 0.05}>
                  <li className="flex gap-3">
                    <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-sun text-trido-deep">
                      <Check size={14} strokeWidth={3} />
                    </span>
                    <div>
                      <div className="font-semibold text-ink">{p.t}</div>
                      <p className="mt-1 text-[15px] leading-relaxed text-ink/70">{p.d}</p>
                    </div>
                  </li>
                </Reveal>
              ))}
            </ul>
          </div>
          <Reveal delay={0.12}>
            <NetworkArt />
            <div className="mt-5">
              <div className="text-sm font-semibold text-ink/65">{a.filesTitle}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {a.files.map((f) => (
                  <a
                    key={f.href}
                    href={f.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 bg-white px-4 text-sm font-semibold text-ink transition-colors hover:border-trido hover:text-trido"
                  >
                    {f.label}
                    <code className="font-mono text-xs font-normal text-ink/55">{f.href}</code>
                    <ArrowUpRight size={14} />
                  </a>
                ))}
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
