import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { fetchMe } from "@/api/client";
import { getSessionMarker } from "@/lib/auth";
import { SESSION_EXPIRED_EVENT, SESSION_RESTORED_EVENT } from "@/lib/sessionEvents";
import { PlayingCard } from "@/components/PlayingCard";
import { PokerTable } from "@/components/PokerTable";
import { CourseSources } from "@/components/CourseSources";
import { COURSE, findLesson } from "@/lib/course";
import { actionLabel, newStudySeed, phaseLabel, playStudy, profileLabel, readStudyRecords, saveStudyRecord, TRAINING, type StudyAction, type StudyRecord, type StudyResponse, type TrainingScenario } from "@/lib/academy";
import "./training.css";

const chips = (n: number) => n.toLocaleString("pt-BR");
const variantName: Record<string, string> = { holdem: "Texas Hold’em", short_deck: "Texas Hold’em Short Deck", omaha: "No Limit Omaha", pineapple_draw: "Brazilian Pineapple" };

/** Lugares na mesa de seis para 2, 3 ou 4 jogadores: herói embaixo, os outros no arco de cima. */
const SEAT_ORDER: Record<number, number[]> = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 2, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };

function subscribeSession(onChange: () => void) {
  const events = ["storage", SESSION_EXPIRED_EVENT, SESSION_RESTORED_EVENT, "pageshow"];
  for (const event of events) window.addEventListener(event, onChange);
  return () => { for (const event of events) window.removeEventListener(event, onChange); };
}

export function TrainingPage() {
  const session = useSyncExternalStore(subscribeSession, getSessionMarker);
  const { moduleId } = useParams();
  const [params] = useSearchParams();
  const module = COURSE.modules.find(m => m.id === moduleId);
  const scenarios = TRAINING.scenarios.filter(s => s.module === moduleId);
  if (!module || !scenarios.length) return <div className="zt-panel p-6"><h1>Mesa não encontrada</h1><Link to="/curso">Voltar à Academy</Link></div>;
  return <TrainingSession key={JSON.stringify([session, moduleId, params.get("cenario")])} session={session} moduleTitle={module.title} scenarios={scenarios} initialId={params.get("cenario")} />;
}

function TrainingSession({ session, moduleTitle, scenarios, initialId }: { session: string | null; moduleTitle: string; scenarios: TrainingScenario[]; initialId: string | null }) {
  const [scenarioId, setScenarioId] = useState(scenarios.find(s => s.id === initialId)?.id ?? scenarios[0].id);
  const scenario = scenarios.find(s => s.id === scenarioId) ?? scenarios[0];
  const [seed, setSeed] = useState(newStudySeed);
  const [mode, setMode] = useState("guided");
  const [actions, setActions] = useState<StudyAction[]>([]);
  const [data, setData] = useState<StudyResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState("");
  const [amount, setAmount] = useState(0);
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState("");
  const [closed, setClosed] = useState(false);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [swapPick, setSwapPick] = useState<number | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [profileFailed, setProfileFailed] = useState(false);
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [records, setRecords] = useState<StudyRecord[]>([]);
  useEffect(() => {
    if (!session) return;
    let active = true;
    void fetchMe().then(({ user_id }) => {
      if (active && user_id && getSessionMarker() === session) {
        setOwner(user_id);
        setRecords(readStudyRecords(user_id));
      }
    }).catch(() => {
      if (active && getSessionMarker() === session) setProfileFailed(true);
    });
    return () => { active = false; };
  }, [session, profileAttempt]);
  const requestId = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const restoring = useRef<StudyAction[] | null>(null);

  async function load(nextActions: StudyAction[], nextScenario = scenarioId, nextSeed = seed) {
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    const id = ++requestId.current;
    setBusy(true); setError(""); setSaved("");
    try {
      const result = await playStudy(nextScenario, nextSeed, nextActions, abort.signal);
      if (id !== requestId.current) return;
      setData(result); setActions(nextActions); setAnswer(""); setAmount(result.legal.min_total); setReplayIndex(null); setSwapPick(null);
    } catch (e) {
      if (id === requestId.current && !abort.signal.aborted) setError(e instanceof Error ? e.message : "Falha ao carregar treino.");
    } finally { if (id === requestId.current) setBusy(false); }
  }

  useEffect(() => {
    const restoredActions = restoring.current;
    restoring.current = null;
    void load(restoredActions ?? [], scenarioId, seed);
    return () => controller.current?.abort();
    // A troca de cenário/distribuição inicia uma sessão, sem repetir ações antigas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenarioId, seed]);

  function reset(nextId = scenarioId, fresh = false) {
    setClosed(false); setNotes(""); setData(null); setActions([]); setReplayIndex(null);
    if (nextId !== scenarioId) setScenarioId(nextId);
    else if (fresh) setSeed(newStudySeed());
    else void load([]);
  }
  function act(action: string, value = amount) { if (!data || busy || replayIndex !== null) return; void load([...actions, { action, amount: value, answer }]); }
  function save() {
    if (!data || !owner || getSessionMarker() !== session) return;
    const ok = saveStudyRecord(owner, { version: TRAINING.version, id: `${scenario.id}:${seed}`, scenario: scenario.id, seed, when: new Date().toISOString(), decisions: data.reviews.filter(r => r.answer.trim()).length,
      correct: data.reviews.filter(r => r.correct).length, notes, actions });
    setSaved(ok ? "Sessão salva neste navegador." : "O navegador não permitiu salvar. Exporte o registro para guardar."); setRecords(readStudyRecords(owner));
  }
  function restore(record: StudyRecord) {
    if (!owner || getSessionMarker() !== session) return;
    setClosed(false); setNotes(record.notes); setReplayIndex(null);
    if (record.scenario === scenarioId && record.seed === seed) void load(record.actions);
    else {
      restoring.current = record.actions;
      setData(null); setActions([]); setScenarioId(record.scenario); setSeed(record.seed);
    }
  }
  function download() {
    if (getSessionMarker() !== session) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: TRAINING.version, scenario: scenarioId, seed, actions, notes, reviews: data?.reviews }, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `zt-treino-${scenarioId}-${seed}.json`; anchor.click(); URL.revokeObjectURL(url);
  }
  const state = replayIndex !== null ? data?.events[replayIndex]?.state : data?.state;
  const lesson = findLesson(scenario.lesson);
  const latestReview = data?.reviews[data.reviews.length - 1];
  const disabled = busy || !data || data.state.finished || closed || replayIndex !== null;
  const discarding = !!data?.legal.discarding && replayIndex === null;
  const drawing = (!!data?.legal.drawing || discarding) && replayIndex === null;
  // v6 (14/12/2026): troca e descarte em rodadas completas, sem «Desistir»; as apostas vêm depois.
  const cardRounds = data?.legal.betting_structure === "pineapple_draw_v6" || data?.legal.betting_structure === "pineapple_draw_v7";

  return <div className="study-page">
    <header className="study-heading"><div><Link className="text-gold-soft text-sm" to="/curso">← Zero Tilt Academy</Link><p className="study-eyebrow mt-4">Mesa do módulo · {variantName[scenario.variant]}</p><h1>{moduleTitle}</h1><p>Experimente, acompanhe as respostas dos bots e reveja suas decisões.</p>{scenario.variant === "pineapple_draw" && <p>Sem ante: só small e big blind. No flop, primeiro todos trocam uma carta ou mantêm as três, um por vez, e depois vêm as apostas. No turn, todos trocam ou mantêm, depois todos descartam uma, aberta para a mesa, um por vez, e só então vêm as apostas. O river é como no Hold’em, com duas cartas na mão. Nas rodadas de troca e de descarte não há desistência. Quem está all-in não troca. {data?.legal.betting_structure === "pineapple_draw_v6" ? "Todas as rodadas: aumento limitado ao pote antes do call." : "No Limit, como o Texas Hold’em: aposte até todas as suas fichas."}</p>}</div><span className="study-badge">Fichas de treino · sem valor</span></header>
    <div className="study-toolbar">
      <label>Cenário<select value={scenarioId} disabled={busy} onChange={e => reset(e.target.value)}>{scenarios.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
      <label>Modo<select value={mode} onChange={e => setMode(e.target.value)}><option value="guided">Treino guiado</option><option value="challenge">Desafio sem dicas</option><option value="free">Prática variada do módulo</option></select></label>
      <button className="zt-btn-secondary" disabled={busy} onClick={() => reset(mode === "free" ? scenarios[(scenarios.findIndex(s => s.id === scenarioId) + 1) % scenarios.length].id : scenarioId, true)}>Nova distribuição</button>
      <button className="zt-btn-secondary" disabled={busy} onClick={() => reset()}>Repetir esta mão</button>
    </div>
    <p className="study-objective"><strong>Objetivo:</strong> {scenario.objective} <Link to={`/curso/${scenario.lesson}`}>Revisar a aula →</Link></p>
    <p className="text-xs text-felt-400">As cartas que definem o exercício são preservadas; rivais, cartas futuras não fixadas e respostas variam entre distribuições. Blinds de treino: 50 / 100 fichas (1 BB = 100).</p>
    {error && <div className="study-error" role="alert">{error} <button onClick={() => void load(actions)} className="underline">Tentar novamente</button></div>}
    <div className="study-workspace">
      <section className="study-main" aria-label="Mesa simuladora" aria-busy={busy}>
        <div className="study-table-head"><span>{state ? phaseLabel[state.phase] : "Preparando mesa…"}</span><span>{replayIndex !== null ? `Replay · passo ${replayIndex + 1}` : "Distribuição " + seed}</span></div>
        {state && <div className="study-live">
          <PokerTable
            showcase
            formatAmount={chips}
            players={state.players.map((p, index) => ({
              id: p.id,
              name: index === 0 ? "Você" : `${p.name} · ${profileLabel[scenario.profiles[index - 1]] ?? ""}`,
              chips: p.stack,
              bet: p.bet,
              cards: p.cards,
              folded: p.folded,
              is_active: !state.finished && state.acting === index,
              is_dealer: p.position === "BTN" || p.position === "BTN/SB",
              seat: SEAT_ORDER[state.players.length]?.[index] ?? index,
              is_sitting: true,
              draw_count: p.draw_count ?? null,
              river_discard: p.river_discard ?? null,
            })) as never}
            communityCards={state.board}
            stage={state.phase}
            pots={(state.pot > 0 ? [{ amount: state.pot - state.players.reduce((sum, p) => sum + p.bet, 0), eligible_players: [] }] : []) as never}
            localPlayerId="hero"
            availableActions={[]}
            onAction={() => {}}
            drawing={state.drawing}
            discarding={state.discarding}
            raiseAmount={0}
            onRaiseChange={() => {}}
            callAmount={0}
            minimumWager={0}
            maximumWager={0}
            winners={state.finished && data ? Object.entries(data.payouts).filter(([, value]) => value > 0).map(([id]) => id) : []}
            showdown={(state.finished ? state.players.filter((p) => !p.folded && p.best_five.length === 5).map((p) => ({ player_id: p.id, player_name: p.name, hand_name: p.category ?? "", cards: p.best_five })) : []) as never}
            maxPlayers={6}
          />
          <div className="study-live-foot">
            <span>VOCÊ · {state.players[0].position}</span>
            {state.ante > 0 && <span>Ante do BB {chips(state.ante)} · pago {chips(state.ante_paid)} por {state.players.find(p => p.id === state.ante_player_id)?.name}</span>}
            {(mode === "guided" || state.finished) && state.players[0].category && <strong>{state.players[0].category}</strong>}
          </div>
        </div>}
        {!state && <div className="study-loading"><span className="zt-spinner" /> Carregando a distribuição…</div>}
        {data && !data.state.finished && !closed && replayIndex === null && <div className="study-controls">
          <div className="study-price"><span>Para pagar <b>{chips(data.legal.to_call)}</b></span><span>Seu stack <b>{chips(data.state.players[0].stack)}</b></span>{mode === "guided" && data.legal.to_call > 0 && <span>Preço do call <b>{data.legal.call_price_percent.toFixed(2).replace(".", ",")}%</b></span>}</div>
          {mode !== "free" && data.question && <div className="study-question"><label htmlFor="study-answer">{data.question.prompt}</label>{data.question.options.length ? <select id="study-answer" value={answer} onChange={e => setAnswer(e.target.value)}><option value="">Escolha sua leitura</option>{data.question.options.map(o => <option key={o}>{o}</option>)}</select> : <div className="flex items-center gap-2"><input id="study-answer" inputMode="decimal" autoComplete="off" value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Sua resposta" /><span>{data.question.unit}</span></div>}<small>Responda antes de agir. O cálculo/leitura é avaliado separadamente do resultado da mão.</small></div>}
          {discarding ? <div className="study-actions" aria-label="Descarte do turn"><p className="w-full text-sm">{cardRounds ? "Rodada de descarte aberto: toque na carta que sai, aberta para a mesa. As apostas abrem quando todos descartarem. Você segue com duas até o showdown." : "Agora o descarte do turn: toque na carta que sai, aberta para a mesa; depois você aposta. Você segue com duas até o showdown."}</p><div className="study-pick">{data.state.players[0].cards.map((c, i) => <button key={c} type="button" disabled={disabled} className={swapPick === i ? "on" : ""} aria-pressed={swapPick === i} aria-label={`Selecionar carta ${i + 1}`} onClick={() => setSwapPick(swapPick === i ? null : i)}><PlayingCard code={c} /></button>)}</div><button disabled={disabled || swapPick === null} onClick={() => swapPick !== null && act("discard", swapPick)}>Descartar a carta selecionada</button>{!cardRounds && <button disabled={disabled} onClick={() => act("fold")} className="study-fold">Desistir</button>}</div> : drawing ? <div className="study-actions" aria-label="Troca antes da aposta"><p className="w-full text-sm">{cardRounds ? (data.state.phase === "turn" ? "Rodada de troca do turn: toque numa carta para trocá-la ou mantenha as três. Depois vem a rodada de descarte aberto e só então as apostas." : "Rodada de troca: toque numa carta para trocá-la ou mantenha as três. As apostas abrem quando todos decidirem.") : data.state.phase === "river" ? "Sua vez no river: toque numa carta para trocá-la ou mantenha as três; depois você descarta uma e aposta." : "Sua vez: toque numa carta para trocá-la ou mantenha as três; depois você aposta."}</p><div className="study-pick">{data.state.players[0].cards.map((c, i) => <button key={c} type="button" disabled={disabled} className={swapPick === i ? "on" : ""} aria-pressed={swapPick === i} aria-label={`Selecionar carta ${i + 1}`} onClick={() => setSwapPick(swapPick === i ? null : i)}><PlayingCard code={c} /></button>)}</div><button disabled={disabled} onClick={() => act("keep", 0)}>Manter as três</button><button disabled={disabled || swapPick === null} onClick={() => swapPick !== null && act("swap", swapPick)}>Trocar a carta selecionada</button>{!cardRounds && <button disabled={disabled} onClick={() => act("fold")} className="study-fold">Desistir</button>}</div> : <>
          <div className="study-actions"><button disabled={disabled} onClick={() => act("fold")} className="study-fold">Desistir</button><button disabled={disabled} onClick={() => act(data.legal.can_check ? "check" : "call")}>{data.legal.can_check ? "Check" : `Pagar ${chips(data.legal.to_call)}`}</button>{data.legal.can_all_in && <button disabled={disabled} onClick={() => act("all_in")}>All-in {chips(data.state.players[0].stack)}</button>}</div>
          {data.legal.can_raise && <div className="study-sizing"><label htmlFor="study-total">{data.legal.bet_exists ? "Aumentar para" : "Apostar"} · total na rodada</label><div>{<input id="study-total" type="number" min={data.legal.min_total} max={data.legal.max_total} step="1" value={amount} onChange={e => setAmount(Number(e.target.value))} />}<button disabled={disabled || !Number.isInteger(amount) || amount < data.legal.min_total || amount > data.legal.max_total} onClick={() => act(data.legal.bet_exists ? "raise" : "bet")}>{data.legal.bet_exists ? "Aumentar" : "Apostar"}</button></div><small>Mínimo {chips(data.legal.min_total)} · máximo {chips(data.legal.max_total)} fichas</small></div>}
          </>}
          {busy && <p role="status">Bots respondendo…</p>}
        </div>}
        {closed && <div className="study-result"><h2>Treino encerrado</h2><p>Suas decisões continuam disponíveis no replay. Exporte o caderno para guardar uma cópia.</p><button className="zt-btn-secondary" onClick={() => setClosed(false)}>Retomar esta mão</button></div>}
        {data?.state.finished && replayIndex === null && <div className="study-result"><h2>Mão encerrada</h2><div className="study-payments">{Object.entries(data.payouts).map(([id, amount]) => <span key={id}>{id === "hero" ? "Você" : id.replace("bot-", "Bot ")}: <strong>{chips(amount)}</strong> fichas recebidas</span>)}</div>{data.pots.map((pot, i) => <p key={i} className="text-xs">{i === 0 ? "Pote principal" : `Pote paralelo ${i}`}: {chips(pot.amount)} · elegíveis: {pot.eligible_players.map(id => id === "hero" ? "você" : id.replace("bot-", "bot ")).join(", ")}</p>)}<p>O resultado da mão e a qualidade da decisão são medidas diferentes.</p></div>}
      </section>
      <aside className="study-side">
        {mode === "guided" && replayIndex === null && <section><p className="study-eyebrow">Antes da decisão</p><h2>Um foco por vez</h2><p>{data?.hint ?? scenario.hint}</p><p className="text-xs text-felt-400">Políticas didáticas dos bots, sem promessa de estratégia ótima.</p></section>}
        {latestReview && replayIndex === null && (mode !== "free" || latestReview.answer.trim()) && <section aria-live="polite"><p className="study-eyebrow">Decisão {latestReview.decision}</p><h2>{latestReview.correct ? "Leitura conferida" : latestReview.answer ? "Reveja a conta/leitura" : "Resposta não registrada"}</h2><p>{latestReview.prompt}</p><p className="text-gold-bright">Resposta: {latestReview.expected}</p><p>{latestReview.explanation}</p><small>Sua ação: {actionLabel[latestReview.action]}. A nota cobre a pergunta objetiva, não certifica uma estratégia.</small></section>}
        <section>
          <p className="study-eyebrow">Caderno de estudo</p>
          <label htmlFor="study-notes">Qual foi seu plano e o que o faria mudar?</label>
          <textarea id="study-notes" rows={5} maxLength={3000} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Range suposto, preço, alternativas e limite da sessão…" />
          <div className="flex flex-wrap gap-2">
            <button className="zt-btn-secondary" disabled={!owner || !data || busy} onClick={save}>Salvar sessão</button>
            <button className="zt-btn-secondary" disabled={!data || busy} onClick={download}>Exportar</button>
          </div>
          {saved && <p role="status">{saved}</p>}
          {profileFailed && <p role="status">Não foi possível confirmar sua conta.{" "}
            <button className="underline" onClick={() => { setProfileFailed(false); setProfileAttempt(n => n + 1); }}>Tentar confirmar a conta</button>
          </p>}
          <small>{session ? "As sessões desta conta ficam salvas neste navegador." : "Como visitante, você pode exportar suas anotações. Entre na sua conta para salvar neste navegador."}</small>
        </section>
        <section><h2>Prática do módulo</h2><p>{records.filter(r => scenarios.some(s => s.id === r.scenario)).length} sessões salvas.</p><p>Refaça o desafio em outro dia e compare suas justificativas.</p><div className="study-saved">{records.filter(r => scenarios.some(s => s.id === r.scenario)).slice(0, 6).map(r => <button key={r.id} disabled={busy} onClick={() => restore(r)}><strong>{scenarios.find(s => s.id === r.scenario)?.title}</strong><small>{new Date(r.when).toLocaleDateString("pt-BR")} · {r.correct}/{r.decisions} leituras conferidas · Reabrir</small></button>)}</div><button className="zt-btn-secondary" disabled={busy || !data} onClick={() => { setClosed(true); save(); }}>Encerrar treino</button></section>
      </aside>
    </div>
    {data && <section className="study-replay"><div className="flex flex-wrap justify-between gap-2"><div><p className="study-eyebrow">Replay da mão</p><h2>Volte à informação disponível naquele instante</h2></div><div className="flex gap-2"><button className="zt-btn-secondary" disabled={busy || actions.length === 0} onClick={() => { setClosed(false); void load(actions.slice(0, -1)); }}>Voltar uma decisão e comparar</button>{replayIndex !== null && <button className="zt-btn-primary" onClick={() => setReplayIndex(null)}>Voltar à mesa</button>}</div></div><div className="study-events">{data.events.map((event, i) => <button key={i} className={replayIndex === i ? "is-current" : ""} onClick={() => setReplayIndex(i)}><span>{String(i + 1).padStart(2,"0")} · {phaseLabel[event.state.phase]}</span><strong>{event.actor === "hero" ? "Você" : event.actor.replace("bot-", "Bot ")}: {actionLabel[event.action]}</strong><small>{event.amount > 0 ? `+ ${chips(event.amount)} fichas` : event.setup ? "Preparação do cenário" : ""}</small></button>)}</div><p className="text-xs text-felt-400">O replay preserva as cartas ocultas de cada instante. Voltar uma decisão reconstrói a mesma distribuição até esse ponto; sua nova ação pode mudar a continuação.</p></section>}
    <div className="zt-panel p-4"><Link className="text-gold-soft" to={`/curso/${scenario.lesson}`}>Teoria e exercícios: {lesson?.title} →</Link><CourseSources sourceIds={lesson?.sources} /></div>
  </div>;
}
