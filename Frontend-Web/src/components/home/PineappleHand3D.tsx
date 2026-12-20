import { useCallback, useEffect, useRef, useState } from "react";
// Sem WebGL, a home mostra a mesa em 2D de antes (já vai no pacote do login e do cadastro).
import { LiveHandShowcase } from "./LiveHandShowcase";
import type { HandScene, PinId } from "./pineappleHand3dScene";
import {
  actionBar,
  DEALER,
  HERO,
  SEAT_NAMES,
  SEATS,
  STEPS,
  tableAt,
  timeline,
  voiceUrl,
  type Seat,
  type TableState,
} from "./pineappleHand3dScript";
// Os botões da barra da vez são os da mesa 2D antiga (.hp-live-btn).
import "./live-hand.css";
import "./pineapple-hand-3d.css";

const STEP_MS = 4200;
const LOOP_PAUSE_MS = 4500;
/** Com a voz ligada, o passo dura a fala inteira e mais este respiro. */
const VOICE_GAP_MS = 700;

// Mesma regra de cor do avatar da mesa real (`PokerTable`): a pessoa tem sempre a mesma cor.
const AVATAR_COLORS = ["#4f8a6a", "#2f7d74", "#8a3d4c", "#3f5f8f", "#6f4b8a", "#a3762f", "#56646e", "#a2583d"];
function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

const chips = (n: number) => n.toLocaleString("pt-BR");

function seatState(table: TableState, seat: Seat, active?: Seat): string {
  if (table.winner === seat) return " winner";
  if (table.folded.includes(seat)) return " folded";
  return active === seat ? " active" : "";
}

/** Placa do jogador com o desenho da mesa real: avatar em cima, nome e fichas embaixo; a última ação, logo abaixo da placa. */
function SeatPin({ seat, table, active, pinRef }: { seat: Seat; table: TableState; active?: Seat; pinRef: (el: HTMLDivElement | null) => void }) {
  const hero = seat === HERO;
  const name = SEAT_NAMES[seat];
  const label = table.labels[seat];
  return (
    <div ref={pinRef} className="ph3d-pin ph3d-seat">
      <div className={`zt-seat-plate${hero ? " local" : ""}${seatState(table, seat, active)}`}>
        <span className="zt-avatar-wrap" data-pin-anchor>
          <span className="zt-avatar" style={hero ? undefined : { ["--zt-av" as string]: avatarColor(name) }}>
            {name.slice(0, 1)}
          </span>
          {seat === DEALER && <span className="zt-dealer-button">D</span>}
        </span>
        <span className="zt-seat-info">
          <span className="zt-seat-name">
            {name}
            {hero && <span className="zt-seat-you"> · você</span>}
          </span>
          <span className="zt-seat-chips">{chips(table.stacks[seat])}</span>
        </span>
        {label && <span key={label} className={`zt-seat-status ph3d-act${table.winner === seat ? " winner" : ""}`}>{label}</span>}
      </div>
    </div>
  );
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Mão do Brazilian Pineapple em 3D na home (decisão do dono em 13/12/2026): a mesma
 * mão do teaser, conferida no motor, para dar a ideia básica da modalidade. O three.js
 * só carrega quando a mesa chega perto da tela. Quem pede menos movimento avança à mão.
 */
export function PineappleHand3D() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<HandScene | null>(null);
  const pins = useRef<Partial<Record<PinId, HTMLElement>>>({});
  const pinRef = useCallback((id: PinId) => (el: HTMLDivElement | null) => {
    if (el) pins.current[id] = el;
    else delete pins.current[id];
  }, []);
  const [mode, setMode] = useState<"waiting" | "loading" | "ready" | "fallback">("waiting");
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const reduced = useRef(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  // Carrega a cena quando a mesa está a 300 px da tela.
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const io = new IntersectionObserver(entries => {
      const on = entries.some(e => e.isIntersecting);
      setVisible(on);
      if (on) setMode(m => (m === "waiting" ? (webglAvailable() ? "loading" : "fallback") : m));
    }, { rootMargin: "300px 0px" });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (mode !== "loading" || !canvas.current) return;
    let cancelled = false;
    import("./pineappleHand3dScene")
      .then(({ createHandScene }) => {
        if (cancelled || !canvas.current) return;
        scene.current = createHandScene(canvas.current, { reducedMotion: !!reduced.current, pins: pins.current });
        if (reduced.current) setPlaying(false);
        setMode("ready");
      })
      .catch(() => !cancelled && setMode("fallback"));
    return () => {
      cancelled = true;
    };
  }, [mode]);

  useEffect(() => () => scene.current?.dispose(), []);

  useEffect(() => {
    if (mode === "ready") scene.current?.show(step);
  }, [mode, step]);

  // Avança sozinho enquanto a mesa está na tela e a aba está aberta; no fim, recolhe e recomeça.
  const [tabOpen, setTabOpen] = useState(true);
  useEffect(() => {
    const onChange = () => setTabOpen(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  // Botão «Ouvir» (19/12/2026): a voz do Macerio lê cada passo, e a mão só avança quando a fala acaba.
  // Nada toca sem o clique; o áudio só baixa depois dele. No fim da mão, a voz desliga e a mesa segue sem som.
  const [listening, setListening] = useState(false);
  const [voiceEnded, setVoiceEnded] = useState(-1);
  const audio = useRef<HTMLAudioElement | null>(null);
  const stepStarted = useRef(0);
  const stopVoice = useCallback(() => {
    const a = audio.current;
    if (a) {
      a.pause();
      a.dataset.step = "";
    }
    setListening(false);
    setVoiceEnded(-1);
  }, []);
  const playVoice = useCallback((at: number) => {
    const a = audio.current;
    if (!a) return;
    a.dataset.step = String(at);
    a.src = voiceUrl(at);
    stepStarted.current = performance.now();
    setVoiceEnded(-1);
    a.play().catch(() => stopVoice());
  }, [stopVoice]);
  const toggleVoice = useCallback(() => {
    if (listening) return stopVoice();
    if (!audio.current) {
      const a = new Audio();
      a.preload = "auto";
      a.addEventListener("ended", () => setVoiceEnded(Number(a.dataset.step)));
      a.addEventListener("error", () => {
        if (a.dataset.step) stopVoice();
      });
      audio.current = a;
    }
    // O play() sai dentro do clique, como o Safari do iPhone exige.
    playVoice(0);
    setListening(true);
    setPlaying(true);
    setStep(0);
  }, [listening, playVoice, stopVoice]);
  // Passo novo (sozinho ou por ‹ ›): toca a fala dele.
  useEffect(() => {
    if (!listening || mode !== "ready" || audio.current?.dataset.step === String(step)) return;
    playVoice(step);
  }, [listening, mode, step, playVoice]);
  // Fora da tela ou com a aba escondida, a voz espera junto com a mesa.
  useEffect(() => {
    const a = audio.current;
    if (!listening || !a) return;
    if (!visible || !tabOpen) a.pause();
    else if (playing && a.paused && !a.ended) a.play().catch(() => stopVoice());
  }, [listening, visible, tabOpen, playing, stopVoice]);
  useEffect(() => () => {
    audio.current?.pause();
    audio.current = null;
  }, []);
  const togglePlaying = useCallback(() => {
    const next = !playing;
    setPlaying(next);
    const a = audio.current;
    if (listening && a && !next) a.pause();
  }, [playing, listening]);

  useEffect(() => {
    if (mode !== "ready" || !playing || !visible || !tabOpen) return;
    if (listening && voiceEnded !== step) return;
    const last = step === STEPS.length - 1;
    let restart = 0;
    // Cada ação tem a sua vez (`timeline`): o passo dura até a última acabar (e, com a voz, até a fala acabar).
    const base = last ? Math.max(LOOP_PAUSE_MS, timeline(step).duration) : Math.max(STEP_MS, timeline(step).duration);
    const wait = listening ? Math.max(VOICE_GAP_MS, base - (performance.now() - stepStarted.current)) : base;
    const timer = window.setTimeout(() => {
      if (!last) return setStep(s => s + 1);
      scene.current?.show(-1);
      restart = window.setTimeout(() => {
        setStep(0);
        if (listening) stopVoice();
      }, 1100);
    }, wait);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(restart);
    };
  }, [mode, playing, visible, tabOpen, step, listening, voiceEnded, stopVoice]);

  // Uma ação por vez: as fichas saem da placa, param na frente do jogador, vão para o pote e,
  // no fim, para quem ganhou. A placa mostra a última ação de cada um.
  // Na vez de cada um, a barra mostra os botões; no instante da decisão, o botão acende e a ação acontece.
  const [applied, setApplied] = useState({ step: -1, n: 0, turn: -1 });
  useEffect(() => {
    if (mode !== "ready") return;
    scene.current?.chips(tableAt(step, 0));
    const { beats } = timeline(step, !!reduced.current);
    const timers = beats.flatMap((beat, i) => [
      window.setTimeout(() => setApplied({ step, n: i, turn: i }), beat.start),
      window.setTimeout(() => {
        setApplied({ step, n: i + 1, turn: i });
        scene.current?.chips(tableAt(step, i + 1), beat.action);
      }, beat.act),
    ]);
    return () => timers.forEach(t => window.clearTimeout(t));
  }, [mode, step]);

  const go = useCallback((delta: number) => {
    setPlaying(false);
    setStep(s => Math.min(STEPS.length - 1, Math.max(0, s + delta)));
  }, []);

  if (mode === "fallback") {
    return <LiveHandShowcase />;
  }

  const current = STEPS[step];
  const done = applied.step === step ? applied.n : 0;
  const turn = applied.step === step ? applied.turn : -1;
  const table = tableAt(step, done);
  const bar = turn >= 0 ? actionBar(step, turn) : null;
  const pressed = bar && done > turn ? bar.pressed : null;
  const active = turn >= 0 ? current.actions[turn]?.seat : undefined;
  const total = table.pot + SEATS.reduce((sum, s) => sum + table.bets[s], 0);
  return (
    <div ref={box} className="ph3d">
      <div className={`ph3d-frame${mode === "ready" ? " is-ready" : ""}`}>
        <canvas ref={canvas} className="ph3d-canvas" role="img"
          aria-label={`Mesa de Brazilian Pineapple em 3D, passo ${step + 1} de ${STEPS.length}: ${current.caption}`} />
        <div aria-hidden="true">
          {SEATS.map(seat => <SeatPin key={seat} seat={seat} table={table} active={active} pinRef={pinRef(seat)} />)}
          {SEATS.map(seat => (
            <div key={`bet-${seat}`} ref={pinRef(`bet-${seat}`)} className={`ph3d-pin ph3d-bet${table.bets[seat] ? "" : " is-gone"}`}>
              {chips(table.bets[seat])}
            </div>
          ))}
          <div ref={pinRef("pot")} className={`ph3d-pin ph3d-pot${table.winner || !total ? " is-gone" : ""}`}>
            Pote total <strong>{chips(total)}</strong>
          </div>
        </div>
        {mode !== "ready" && <p className="ph3d-loading">Preparando a mesa…</p>}
        <span className="ph3d-street">{STREET_NAMES[current.street]}</span>
      </div>
      {/* Barra da vez, como na mesa real: os botões possíveis e, na decisão, o escolhido aceso. */}
      <div className="ph3d-actions" aria-hidden="true">
        {bar && (
          <>
            <span className="ph3d-actions-who">{bar.who}</span>
            {bar.options.map(o => (
              <span key={o.label} className={`hp-live-btn ${o.tone}${pressed === o.label ? " pressed" : pressed ? " dim" : ""}`}>
                {o.label}
              </span>
            ))}
          </>
        )}
      </div>
      <div className="ph3d-bar">
        <p className="ph3d-caption" aria-live={playing ? "off" : "polite"}>{current.caption}</p>
        <div className="ph3d-controls">
          <button type="button" className="ph3d-listen" onClick={toggleVoice} disabled={mode !== "ready"} aria-pressed={listening}
            aria-label={listening ? "Desligar a voz" : "Ouvir a mão narrada desde o começo"}>
            <span aria-hidden="true">{listening ? "🔇" : "🔊"}</span> {listening ? "Sem voz" : "Ouvir"}
          </button>
          <button type="button" onClick={() => go(-1)} disabled={step === 0} aria-label="Passo anterior">‹</button>
          <button type="button" onClick={togglePlaying} aria-label={playing ? "Pausar" : "Continuar sozinho"} aria-pressed={!playing}>
            {playing ? "❚❚" : "▶"}
          </button>
          <button type="button" onClick={() => go(1)} disabled={step === STEPS.length - 1} aria-label="Próximo passo">›</button>
          <span className="ph3d-count">{step + 1}/{STEPS.length}</span>
        </div>
      </div>
    </div>
  );
}

const STREET_NAMES: Record<(typeof STEPS)[number]["street"], string> = {
  preflop: "Pré-flop",
  flop: "Flop",
  turn: "Turn",
  river: "River",
  showdown: "Showdown",
};
