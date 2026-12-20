import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { actionBar, actionLabel, BOARD, chipBreakdown, cardsInPlay, freshDiscards, SEATS, STEPS, tableAt, timeline, VOICE_CLIPS, voicePath } from "./pineappleHand3dScript";

type Scene = {
  id: string;
  visual?: {
    players?: { cards: string[]; stack: number; folded?: boolean }[];
    pot?: number;
    events?: { type: string; cards?: string[]; player?: number; to?: number }[];
  };
};

// O roteiro do teaser é o que o motor confere em Motor-Rust/tests/pineapple_draw_film_examples.rs.
const trailer = JSON.parse(readFileSync(new URL("../../../../ZeroTiltCurso/editorial/motion/src/data/pineapple-draw-trailer.json", import.meta.url), "utf8")) as { scenes: Scene[] };
const scene = (id: string) => trailer.scenes.find(s => s.id === id)!.visual!;

describe("mão em 3D da home", () => {
  it("segue a mão do teaser conferida no motor: início do flop, do turn e do river", () => {
    const checkpoints: [string, number][] = [["t02", 0], ["t03", 3], ["t04", 7]];
    for (const [id, index] of checkpoints) {
      const players = scene(id).players!;
      const step = STEPS[index];
      SEATS.forEach((seat, i) => {
        if (players[i].folded) expect(step.folded, `${id} ${seat}`).toContain(seat);
        else expect(step.hands[seat], `${id} ${seat}`).toEqual(players[i].cards);
      });
    }
    const board = trailer.scenes.flatMap(s => s.visual?.events ?? []).filter(e => e.type === "board").flatMap(e => e.cards!);
    expect(board).toEqual(BOARD);
  });

  it("as fichas das placas são as do teaser, e nenhuma ficha some", () => {
    // Fichas no começo de cada cena do teaser = fim do passo anterior na home.
    const starts: [string, number][] = [["t02", 0], ["t03", 3], ["t04", 6]];
    for (const [id, index] of starts) {
      const visual = scene(id);
      expect(STEPS[index].pot, id).toBe(visual.pot);
      SEATS.forEach((seat, i) => expect(STEPS[index].stacks[seat], `${id} ${seat}`).toBe(visual.players![i].stack));
    }
    // Primeira aposta de cada rodada: flop (Ana), turn (Caio) e river (Ana).
    const bets: [string, number][] = [["t02", 3], ["t03", 6], ["t04", 7]];
    for (const [id, index] of bets) {
      const bet = scene(id).events!.find(e => e.type === "bet")!;
      const seat = SEATS[bet.player!];
      expect(STEPS[index - 1].stacks[seat] - STEPS[index].stacks[seat], `${id} ${seat}`).toBe(bet.to);
    }
    const total = SEATS.reduce((sum, seat) => sum + STEPS[0].stacks[seat], STEPS[0].pot);
    for (const step of STEPS) {
      const stacks = SEATS.reduce((sum, seat) => sum + step.stacks[seat], 0);
      expect(stacks + (step.winner ? 0 : step.pot), step.caption).toBe(total);
    }
    const last = STEPS.at(-1)!;
    expect(last.stacks.ana).toBe(STEPS.at(-2)!.stacks.ana + last.pot);
  });

  it("v6: rodada de troca no flop e no turn, rodada de descarte aberto no turn e river sem troca", () => {
    const sizes = STEPS.map(s => s.hands.ana.length);
    expect(sizes).toEqual([3, 3, 3, 3, 3, 2, 2, 2, 2]);
    // Cada rodada é de um tipo só: cartas (troca ou descarte) ou apostas, nunca as duas.
    const kinds = STEPS.map(s => [...new Set(s.actions.map(a => ["swap", "keep"].includes(a.kind) ? "troca" : a.kind === "discard" ? "descarte" : "aposta"))].join("+"));
    expect(kinds).toEqual(["aposta", "", "troca", "aposta", "troca", "descarte", "aposta", "aposta", "aposta"]);
    expect(STEPS.findIndex(s => s.discards.ana)).toBe(STEPS.findIndex(s => s.street === "turn") + 1);
    const river = STEPS.filter(s => s.street === "river" || s.street === "showdown");
    for (const step of river) expect(step.hands).toEqual(river[0].hands);
    expect(STEPS.at(-1)!.winner).toBe("ana");
  });

  it("um descarte por vez, na ordem da mesa: Ana, depois Beto e só então Caio", () => {
    const turns = STEPS.map((_, i) => freshDiscards(i)).filter(t => t.length);
    expect(turns).toEqual([["ana", "beto", "caio"]]);
    // Uma ação por vez: nenhuma começa antes da anterior acabar, e a troca vem antes do descarte.
    STEPS.forEach((_, i) => {
      const { beats } = timeline(i);
      beats.forEach((b, j) => j > 0 && expect(b.start).toBe(beats[j - 1].end));
    });
    const turn = STEPS.flatMap(s => s.street === "turn" ? s.actions : []).filter(a => a.seat === "caio").map(a => a.kind);
    expect(turn).toEqual(["swap", "discard", "bet"]);
    const order = timeline(STEPS.findIndex(s => s.discards.caio)).beats.map(b => b.action.seat);
    expect(order).toEqual(["ana", "beto", "caio"]);
  });

  it("a barra da vez mostra os botões possíveis e acende o da ação do roteiro", () => {
    const pressed = STEPS.flatMap((step, i) => step.actions.map((a, j) => {
      const bar = actionBar(i, j);
      if (bar) expect(bar.options.map(o => o.label), step.caption).toContain(bar.pressed);
      return bar && `${bar.who}: ${bar.pressed}`;
    })).filter(Boolean);
    expect(pressed).toContain("Sua vez: Apostar 1.200");
    expect(pressed).toContain("Vez de Beto: Manter");
    expect(pressed).toContain("Vez de Caio: Apostar 3.000");
    expect(pressed).toContain("Sua vez: Pagar 3.000");
    expect(pressed).toContain("Vez de Duda: Desistir");
    expect(pressed).toContain("Vez de Duda: Manter");
    // Na rodada de troca não há «Desistir» (v6).
    expect(actionBar(2, 0)?.options.map(o => o.label)).toEqual(["Manter", "Trocar carta"]);
    // Diante de aposta não há Check; sem aposta não há Pagar.
    const duda = actionBar(STEPS.findIndex(s => s.actions.some(a => a.seat === "duda" && a.kind === "fold")), 3);
    expect(duda?.options.map(o => o.label)).toEqual(["Desistir", "Pagar 1.200", "Aumentar"]);
  });

  it("cada aposta vira fichas de torneio no padrão: roxa 500, preta 100, amarela 1.000, laranja 5.000", () => {
    expect(chipBreakdown(900)).toEqual([500, 100, 100, 100, 100]);
    expect(chipBreakdown(1200)).toEqual([1000, 100, 100]);
    expect(chipBreakdown(20200)).toEqual([5000, 5000, 5000, 5000, 100, 100]);
    STEPS.flatMap(s => s.actions).forEach(a => a.amount && expect(chipBreakdown(a.amount).reduce((x, y) => x + y, 0)).toBe(a.amount));
  });

  it("as ações levam às fichas de cada passo: apostas, pote e o prêmio da Ana", () => {
    STEPS.forEach((step, i) => {
      const table = tableAt(i);
      expect(table.stacks, step.caption).toEqual(step.stacks);
      const onTable = table.pot + SEATS.reduce((sum, s) => sum + table.bets[s], 0);
      expect(onTable, step.caption).toBe(step.winner ? 0 : step.pot);
      expect(table.folded, step.caption).toEqual(step.folded);
    });
    expect(tableAt(STEPS.length - 1).winner).toBe("ana");
    const labels = STEPS.flatMap(s => s.actions.map(actionLabel));
    for (const label of labels) expect(label).not.toMatch(/R\$|reais/);
    expect(labels).toContain("Aposta 1.200");
  });

  it("nenhuma carta aparece em dois lugares e os textos não falam de dinheiro", () => {
    for (const step of STEPS) {
      const places = [...BOARD.slice(0, step.board), ...SEATS.flatMap(s => step.hands[s]), ...Object.values(step.discards)];
      expect(new Set(places).size, step.caption).toBe(places.length);
      expect(step.caption).not.toMatch(/R\$|reais|\d/);
    }
    expect(new Set(cardsInPlay()).size).toBe(cardsInPlay().length);
  });

  it("tem a voz do Macerio em cada passo, aberta a quem não tem conta", () => {
    const voice = JSON.parse(readFileSync(new URL("../../../../ZeroTiltCurso/editorial/motion/src/data/home-pineapple-hand3d.json", import.meta.url), "utf8")) as { voice: string; scenes: { id: string; voice: string }[] };
    expect(voice.voice).toBe("pt-BR-MacerioMultilingualNeural");
    expect(voice.scenes.map(s => s.id)).toEqual(VOICE_CLIPS);
    expect(VOICE_CLIPS).toHaveLength(STEPS.length);
    // A fala é a legenda; no flop e no turn, só a abertura muda antes de «rodada de troca:».
    const tail = (text: string) => text.split(/rodada de troca:/i)[1];
    STEPS.forEach((step, i) => {
      const spoken = voice.scenes[i].voice;
      if (spoken !== step.caption) expect(tail(spoken), `passo ${i + 1}`).toBe(tail(step.caption));
    });
    const membersOnly = /^\/videos\/zt-(academy|intro|pineapple)-[^/]+\.(mp4|vtt)$/;
    STEPS.forEach((_, i) => {
      expect(voicePath(i)).not.toMatch(membersOnly);
      expect(existsSync(new URL(`../../../public${voicePath(i)}`, import.meta.url)), voicePath(i)).toBe(true);
    });
  });
});
