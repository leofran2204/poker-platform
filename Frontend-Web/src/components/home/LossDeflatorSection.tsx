import { Link } from "react-router";
import homeContent from "@/data/homeContent.json";
import { AnimatedHand, type AnimatedHandData } from "@/components/home/AnimatedHand";
import { DeflatorSimulator } from "@/components/home/DeflatorSimulator";
import { SidePotDeflatorDemo } from "@/components/home/SidePotDeflatorDemo";

const { intro, steps, tiers, faq, demoHands } = homeContent.deflator;

const TIER_STYLE: Record<number, string> = {
  35: "border-[#f0b4ad] bg-[#fdecea] text-[#9f1d14]",
  25: "border-[#f1c595] bg-[#fdf1e4] text-[#8a4b0c]",
  15: "border-[#a9cfe8] bg-[#eaf4fb] text-[#1d5a85]",
  7: "border-[#9fd5c9] bg-[#e7f6f2] text-[#0f6b58]",
};

/** Loss Deflator explicado para quem nunca ouviu falar — com simulador e replays. */
export function LossDeflatorSection() {
  return (
    <section aria-labelledby="home-deflator" className="space-y-4">
      <div>
        <p className="hp-kicker">
          Exclusivo Zero Tilt
        </p>
        <h2 id="home-deflator">
          Loss Deflator: o bad beat dói menos aqui
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-felt-200">{intro}</p>
      </div>

      <ol className="grid gap-3 sm:grid-cols-3">
        {steps.map((s) => (
          <li key={s.title} className="zt-card p-4">
            <p className="text-sm font-bold text-cream">{s.title}</p>
            <p className="mt-1.5 text-xs leading-relaxed text-felt-300">{s.body}</p>
          </li>
        ))}
      </ol>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="zt-card overflow-hidden">
          <h3 className="border-b border-felt-600 px-4 py-2.5 text-sm font-bold text-cream">
            Quanto maior a sua chance, maior a volta
          </h3>
          <ul className="divide-y divide-felt-600/60">
            {tiers.map((t) => (
              <li key={t.percent} className="flex items-center gap-3 px-4 py-2.5">
                <span
                  className={`shrink-0 rounded-sm border px-2 py-1 font-mono text-sm font-bold ${TIER_STYLE[t.percent] ?? "border-felt-600 text-cream"}`}
                >
                  {t.percent}%
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-cream">
                    {t.label} <span className="font-mono font-normal text-felt-400">· {t.range}</span>
                  </p>
                  <p className="truncate text-[11px] text-felt-400">{t.example}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="border-t border-felt-600 bg-felt-900/50 px-4 py-2 text-[11px] text-felt-400">
            Abaixo de 56% não há devolução. Esse é o limiar de elegibilidade, mesmo quando o jogador era favorito.
          </p>
        </div>
        <DeflatorSimulator />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {(demoHands as AnimatedHandData[]).map((h) => (
          <AnimatedHand key={h.id} hand={h} />
        ))}
        <SidePotDeflatorDemo />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {faq.map((f) => (
          <details key={f.q} className="zt-card group p-4">
            <summary className="cursor-pointer text-sm font-semibold text-gold-soft hover:text-gold-bright">
              {f.q}
            </summary>
            <p className="mt-2 text-xs leading-relaxed text-felt-200">{f.a}</p>
          </details>
        ))}
      </div>

      <p className="text-xs text-felt-400">
        Quer dominar o assunto?{" "}
        <Link to="/curso" className="font-semibold text-gold-soft hover:underline">
          Estude bad beats e equidade na Zero Tilt Academy →
        </Link>
      </p>
    </section>
  );
}
