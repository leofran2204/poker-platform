import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PokerTable } from "./PokerTable";

const base: ComponentProps<typeof PokerTable> = {
  players: [{ id: "me", name: "Eu", chips: 9900, bet: 100, cards: [], is_active: true, is_dealer: true, seat: 0 }],
  localPlayerId: "me", communityCards: [], pots: [{ name: "Main", amount: 200, eligible_players: ["me"] }],
  stage: "preflop", bettingStructure: "pineapple_draw_v4",
  availableActions: ["fold", "check", "raise"], callAmount: 0,
  minimumWager: 200, maximumWager: 350, raiseAmount: 350,
  onRaiseChange: () => {}, onAction: () => {},
};
const render = (props: Partial<typeof base> = {}) => renderToStaticMarkup(createElement(PokerTable, { ...base, ...props }));

describe("contrato de apostas do Brazilian Pineapple na mesa", () => {
  it("distingue ante nominal, parcial e pagador sem abater o call", () => {
    const html = render({ ante: 100, antePaid: 50, antePlayerId: "me", availableActions: ["fold", "call"], callAmount: 100 });
    expect(html).toContain("Ante do BB 1,00");
    expect(html).toContain("pago 0,50 por Eu");
    expect(html).toContain("Pagar 1,00");
  });
  it("oferece o seletor pré-flop dentro dos limites enviados pelo motor", () => {
    const html = render();
    expect(html).toContain("Todas as rodadas");
    expect(html).toContain('max="3.5"');
    expect(html).toContain("Aumentar para 3,50");
    expect(html).toContain('type="number"');
    expect(html).not.toContain("All-in");
  });

  it("limita o seletor pós-flop e bloqueia um total acima do máximo", () => {
    const html = render({ stage: "flop", minimumWager: 1000, maximumWager: 2000, callAmount: 500, raiseAmount: 2001 });
    expect(html).toContain("aumento limitado ao pote antes do call");
    // v7 (20/12/2026): No Limit, sem o limite do pote.
    const noLimit = render({ stage: "flop", bettingStructure: "pineapple_draw_v7", minimumWager: 1000, maximumWager: 2000, callAmount: 500 });
    expect(noLimit).toContain("No Limit: aposte até todas as suas fichas");
    expect(noLimit).not.toContain("limitado ao pote");
    expect(html).toContain('max="20"');
    expect(html).toContain("Máximo");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Aumentar para/);
    expect(html).not.toContain("All-in");
  });

  it("na vez do jogador, a troca vem antes da aposta e desistir continua possível", () => {
    const players = [
      { ...base.players[0], cards: ["As", "Ks", "Ah"], bet: 0 },
      { id: "op", name: "Oponente", chips: 9800, bet: 200, cards: [], is_active: false, is_dealer: false, seat: 1, draw_count: 1 },
    ];
    const html = render({ stage: "flop", drawing: true, players, availableActions: ["keep", "swap", "fold"], callAmount: 200, communityCards: ["Ad", "Qc", "2s"] });
    expect(html).toContain("Sua vez: escolha uma carta para trocar ou mantenha as três; depois você aposta.");
    expect(html).toContain("A pagar: 2,00.");
    expect(html).toContain("Manter as três");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Trocar carta/);
    expect(html).toContain(">Desistir<");
    expect(html.match(/Selecionar carta \d para trocar/g)).toHaveLength(3);
    expect(html).toContain("Trocou 1");
    expect(html).not.toContain("Aumentar para");
    const others = players.map((p) => ({ ...p, is_active: p.id === "op" }));
    const waiting = render({ stage: "flop", drawing: true, players: others, availableActions: [] });
    expect(waiting).toContain("Oponente decide a troca antes de apostar.");
    // Enquanto o outro troca, a ação antecipada continua disponível.
    expect(waiting).toContain("Ação antecipada");
  });

  it("no river, a troca vem antes do descarte e o selo conta só a troca", () => {
    const players = [
      { ...base.players[0], cards: ["As", "Ks", "Ah"], bet: 0 },
      { id: "op", name: "Oponente", chips: 9800, bet: 0, cards: [], is_active: false, is_dealer: false, seat: 1, draw_count: 1 },
    ];
    const river = { stage: "river", players, callAmount: 0, communityCards: ["Ad", "Qc", "2s", "7h", "9d"] };
    const swap = render({ ...river, drawing: true, availableActions: ["keep", "swap", "fold"] });
    expect(swap).toContain("Sua vez no river: troque uma carta ou mantenha as três; depois você descarta uma e aposta.");
    expect(swap).toContain("Manter as três");
    expect(swap).toContain("Trocou 1");
    expect(swap).not.toContain("Descartou");
    const discard = render({ ...river, discarding: true, availableActions: ["discard", "fold"] });
    expect(discard).toContain("Agora o descarte do river");
    expect(discard).not.toContain("Manter as três");
    expect(discard.match(/Selecionar carta \d para descartar/g)).toHaveLength(3);
  });

  it("na v5, o descarte é no turn e o river não tem troca", () => {
    const players = [
      { ...base.players[0], cards: ["As", "Ks", "Ah"], bet: 0 },
      { id: "op", name: "Oponente", chips: 9800, bet: 0, cards: [], is_active: false, is_dealer: false, seat: 1, draw_count: 1 },
    ];
    const turn = { stage: "turn", players, callAmount: 0, bettingStructure: "pineapple_draw_v5", communityCards: ["Ad", "Qc", "2s", "7h"] };
    const swap = render({ ...turn, drawing: true, availableActions: ["keep", "swap", "fold"] });
    expect(swap).toContain("Sua vez no turn: troque uma carta ou mantenha as três; depois você descarta uma e aposta.");
    const discard = render({ ...turn, discarding: true, availableActions: ["discard", "fold"] });
    expect(discard).toContain("Agora o descarte do turn");
    expect(discard).not.toContain("descarte do river");
  });

  it("na v6, troca e descarte são rodadas completas, sem «Desistir», antes das apostas", () => {
    const players = [
      { ...base.players[0], cards: ["As", "Ks", "Ah"], bet: 0 },
      { id: "op", name: "Oponente", chips: 9800, bet: 0, cards: [], is_active: false, is_dealer: false, seat: 1, draw_count: 1 },
    ];
    const flop = { stage: "flop", players, callAmount: 0, bettingStructure: "pineapple_draw_v6", communityCards: ["Ad", "Qc", "2s"] };
    const swap = render({ ...flop, drawing: true, availableActions: ["keep", "swap"] });
    expect(swap).toContain("Rodada de troca: troque uma carta ou mantenha as três. As apostas abrem quando todos decidirem.");
    expect(swap).toContain("Manter as três");
    expect(swap).not.toContain("Desistir");
    const turn = { ...flop, stage: "turn", communityCards: ["Ad", "Qc", "2s", "7h"] };
    expect(render({ ...turn, drawing: true, availableActions: ["keep", "swap"] })).toContain("Rodada de troca do turn");
    const discard = render({ ...turn, discarding: true, availableActions: ["discard"] });
    expect(discard).toContain("Rodada de descarte aberto: escolha a carta que sai");
    expect(discard).not.toContain("Desistir");
    const waiting = [{ ...players[0], is_active: false }, { ...players[1], is_active: true }];
    expect(render({ ...turn, players: waiting, discarding: true, availableActions: [] })).toContain("Rodada de descarte aberto: vez de Oponente.");
  });

  it("mostra o relógio no anel do avatar de quem está na vez", () => {
    const players = [
      { ...base.players[0], is_active: false },
      { id: "op", name: "Oponente", chips: 9800, bet: 0, cards: [], is_active: true, is_dealer: false, seat: 1 },
    ];
    // 15 s normais: com 9 s restantes, o anel está em 60% (faltam 40 para fechar).
    const normal = render({ stage: "flop", players, availableActions: [], seatClock: { left: 9, reserve: 5 } });
    expect(normal.match(/role="timer"/g)).toHaveLength(1);
    expect(normal).toContain("Oponente: 9 segundos para agir");
    expect(normal).toContain("stroke-dashoffset:40");
    expect(normal).not.toContain("TEMPO EXTRA");
    // Tempo extra: anel vermelho, com o aviso e a contagem dos 5 s embaixo da placa.
    const extra = render({ stage: "flop", players, availableActions: [], seatClock: { left: 0, reserve: 4 } });
    expect(extra).toContain('class="zt-seat-timer extra"');
    expect(extra).toContain("Oponente: 4 segundos de tempo extra");
    expect(extra).toContain("stroke-dashoffset:20");
    expect(extra).toMatch(/TEMPO EXTRA (<!-- -->)?4(<!-- -->)?s/);
    expect(render({ stage: "flop", players, availableActions: [] })).not.toContain('role="timer"');
  });

  it("exibe all-in curto somente quando o motor permite e oculta aumento no teto", () => {
    const short = render({ availableActions: ["fold", "call", "allin"], minimumWager: 0, maximumWager: 0 });
    expect(short).toContain("All-in");
    expect(short).not.toContain("Aumentar para");
    const capped = render({ availableActions: ["fold", "call"], minimumWager: 0, maximumWager: 0 });
    expect(capped).not.toContain("All-in");
    expect(capped).not.toContain("Aumentar para");
  });
});

describe("pote no centro da mesa", () => {
  it("mostra cada pote como três pilhas de fichas com o valor em cima, sem a palavra «Pote total»", () => {
    const pots = [
      { name: "Main", amount: 3000, eligible_players: ["me"] },
      { name: "Side 1", amount: 1200, eligible_players: ["me"] },
    ];
    const html = render({ stage: "flop", pots });
    expect(html).not.toContain("Pote total");
    expect(html.match(/class="zt-pot"/g)).toHaveLength(2);
    expect(html).toContain("30,00");
    expect(html).toContain("12,00");
    // Leitor de tela continua sabendo qual é o principal e qual é o side pot.
    expect(html).toContain("Pote principal");
    expect(html).toContain("Side pot 1");
    // Vermelha, azul e preta em cada pote; o maior pote tem as pilhas mais altas.
    expect(html.match(/zt-pot-stack (red|blue|black)/g)).toEqual(["zt-pot-stack red", "zt-pot-stack blue", "zt-pot-stack black", "zt-pot-stack red", "zt-pot-stack blue", "zt-pot-stack black"]);
    expect(html.match(/--n:\d/g)).toEqual(["--n:3", "--n:4", "--n:2", "--n:2", "--n:3", "--n:1"]);
  });

  it("sem pote, guarda o lugar invisível para as cartas comunitárias não pularem", () => {
    const html = render({ pots: [] });
    expect(html).toContain('class="invisible zt-pots"');
  });
});
