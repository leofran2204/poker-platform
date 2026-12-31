import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  createAdminTournament,
  listAdminTournamentPlayers,
  listAdminTournaments,
  patchAdminTournament,
  rescheduleAdminTournament,
  updateAdminTournamentRebuyAddon,
  type RebuyAddonInput,
} from "@/api/client";
import type { AdminTournamentItem, AdminTournamentPlayer } from "@/api/types";
import { formatTableAmount } from "@/lib/money";
import { tableNameLabel, tournamentStatusLabel } from "@/lib/gameLabels";
import { askConfirm } from "@/lib/confirm";
import { Notice } from "@/components/Notice";
// Valores da lista sem «R$» (02/12/2026): a lista do admin não traz o modo do torneio, e o Play Money fica só com o número.

function maxSeatsForVariant(variant: string): number {
  return variant === "holdem" ? 9 : variant === "short_deck" ? 8 : 6;
}

function formatAdminSchedule(epoch: number | null): string {
  if (!epoch) return "Sem agenda";
  return new Date(epoch * 1000).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** Campos vazios ficam de fora: o servidor usa o padrão (criação) ou mantém o valor (edição). */
export function readRebuyAddon(fd: FormData): RebuyAddonInput {
  const num = (key: string) => {
    const raw = String(fd.get(key) ?? "").trim();
    return raw === "" ? undefined : Number(raw);
  };
  const cents = (key: string) => {
    const value = num(key);
    return value === undefined ? undefined : Math.round(value * 100);
  };
  return {
    allow_rebuy: fd.get("allow_rebuy") === "on",
    rebuy_cost_cents: cents("rebuy_cost"),
    rebuy_chips: num("rebuy_chips"),
    rebuy_max_count: num("rebuy_max_count"),
    rebuy_max_level: num("rebuy_max_level"),
    rebuy_stack_threshold: num("rebuy_stack_threshold"),
    allow_addon: fd.get("allow_addon") === "on",
    addon_cost_cents: cents("addon_cost"),
    addon_chips: num("addon_chips"),
    addon_max_level: num("addon_max_level"),
  };
}

function rebuyAddonSummary(t: AdminTournamentItem): string {
  const rebuy = t.allow_rebuy
    ? `Rebuy ${t.rebuy_max_count > 0 ? `${t.rebuy_max_count}×` : "sem limite"}, até o nível ${t.rebuy_max_level}`
    : "Sem rebuy";
  const addon = t.allow_addon ? `add-on até o nível ${t.addon_max_level}` : "sem add-on";
  return `${rebuy}; ${addon}`;
}

function RebuyAddonFields({ item, real = false }: { item?: AdminTournamentItem; real?: boolean }) {
  return (
    <div className="space-y-2 border-t border-felt-800 pt-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="allow_rebuy" defaultChecked={item?.allow_rebuy ?? false} />
          Rebuy
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Preço{real ? " R$" : ""}
          <input name="rebuy_cost" type="number" min={0} step="0.01" placeholder="= buy-in" defaultValue={item ? item.rebuy_cost / 100 : undefined} className="zt-input w-24" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Fichas
          <input name="rebuy_chips" type="number" min={0} step={100} placeholder="= iniciais" defaultValue={item?.rebuy_chips} className="zt-input w-24" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Vezes (0 = sem limite)
          <input name="rebuy_max_count" type="number" min={0} max={100} defaultValue={item?.rebuy_max_count ?? 1} className="zt-input w-20" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Até o nível
          <input name="rebuy_max_level" type="number" min={0} max={26} defaultValue={item?.rebuy_max_level ?? 6} className="zt-input w-20" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Fichas até (0 = só eliminado)
          <input name="rebuy_stack_threshold" type="number" min={0} step={100} defaultValue={item?.rebuy_stack_threshold ?? 0} className="zt-input w-28" />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="allow_addon" defaultChecked={item?.allow_addon ?? false} />
          Add-on (1 por jogador)
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Preço{real ? " R$" : ""}
          <input name="addon_cost" type="number" min={0} step="0.01" placeholder="= buy-in" defaultValue={item ? item.addon_cost / 100 : undefined} className="zt-input w-24" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Fichas
          <input name="addon_chips" type="number" min={0} step={100} placeholder="= iniciais" defaultValue={item?.addon_chips} className="zt-input w-24" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Até o nível
          <input name="addon_max_level" type="number" min={0} max={26} placeholder="= rebuy" defaultValue={item?.addon_max_level} className="zt-input w-20" />
        </label>
      </div>
      <p className="text-[12px] text-felt-400">
        Sem taxa em rebuy e add-on: o valor vai inteiro para a premiação. As fichas de quem está na mesa entram no começo da mão seguinte.
      </p>
    </div>
  );
}

function scheduleInputValue(epoch: number | null): string {
  if (!epoch) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(new Date(epoch * 1000))
    .replace(" ", "T");
}

export function AdminTournamentsPage() {
  const [items, setItems] = useState<AdminTournamentItem[]>([]);
  const [players, setPlayers] = useState<AdminTournamentPlayer[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newVariant, setNewVariant] = useState("holdem");
  const [newTableMax, setNewTableMax] = useState(9);
  // Os rótulos de valor seguem o modo escolhido: «R$» só no Jogo Real (02/12/2026).
  const [newMode, setNewMode] = useState<"play" | "real">("play");
  const [editing, setEditing] = useState<AdminTournamentItem | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await listAdminTournaments());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function openPlayers(id: string) {
    setSelected(id);
    try {
      setPlayers(await listAdminTournamentPlayers(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro inscritos");
    }
  }

  async function setStatus(item: AdminTournamentItem, status: "registering" | "paused" | "cancelled") {
    const verb = { registering: "Abrir as inscrições de", paused: "Pausar", cancelled: "Cancelar" }[status];
    const name = tableNameLabel(item.name);
    const ok = await askConfirm({
      title: `${verb} ${name}?`,
      text:
        status === "cancelled"
          ? `${item.registered_players} inscrito(s). O valor da inscrição NÃO volta sozinho: devolva pela tela Contas.`
          : `${item.registered_players} inscrito(s) agora.`,
      action: { registering: "Abrir inscrições", paused: "Pausar torneio", cancelled: "Cancelar torneio" }[status],
      cancel: "Voltar",
      danger: status === "cancelled",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await patchAdminTournament(item.id, status);
      setMsg(`${name}: ${tournamentStatusLabel(status).toLowerCase()}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }

  async function reschedule(id: string, value: string) {
    if (!value) return;
    const epoch = Math.floor(new Date(value).getTime() / 1000);
    if (!Number.isFinite(epoch)) {
      setError("Data/hora inválida");
      return;
    }
    try {
      await rescheduleAdminTournament(id, epoch);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao agendar");
    }
  }

  async function onSaveRebuyAddon(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const input = readRebuyAddon(new FormData(e.currentTarget));
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await updateAdminTournamentRebuyAddon(editing.id, input);
      setMsg(`Rebuy e add-on de "${editing.name}" salvos.`);
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar rebuy e add-on");
    } finally {
      setBusy(false);
    }
  }

  async function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get("name") || "").trim();
    const buyInReais = Number(fd.get("buyin") || 0);
    const stack = Number(fd.get("stack") || 10000);
    const tableMax = Number(fd.get("tablemax") || 9);
    const variant = String(fd.get("variant") || "holdem");
    const mode = String(fd.get("mode") || "play");
    const gtdReais = Number(fd.get("gtd") || 0);
    const when = String(fd.get("when") || "");
    if (!name) {
      setError("Nome obrigatório");
      return;
    }
    const scheduledStartAt = Math.floor(new Date(when).getTime() / 1000);
    if (!when || !Number.isFinite(scheduledStartAt) || scheduledStartAt <= 0) {
      setError("Data e hora de início são obrigatórias");
      return;
    }
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await createAdminTournament({
        name,
        buy_in_cents: Math.round(buyInReais * 100),
        starting_stack: stack,
        table_max_players: tableMax,
        poker_variant: variant,
        money_mode: mode,
        guaranteed_prize_cents: Math.round(gtdReais * 100),
        scheduled_start_at: scheduledStartAt,
        ...readRebuyAddon(fd),
      });
      setMsg("Torneio criado, com até 3 mesas.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone="ok">{msg}</Notice>}
      <details className="zt-admin-fold">
        <summary className="zt-btn-secondary">Criar torneio</summary>
      <form onSubmit={onCreate} className="zt-panel space-y-3 p-4">
        <div className="zt-panel-title">Novo torneio (3 mesas, 26 níveis com Big Blind Ante)</div>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Nome
            <input name="name" className="zt-input" placeholder="Ex.: Noite Texas" required />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Buy-in{newMode === "real" ? " R$" : ""}
            <input name="buyin" type="number" min={0} step="0.01" defaultValue={10} className="zt-input w-24" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Fichas iniciais
            <input name="stack" type="number" min={100} step={100} defaultValue={10000} className="zt-input w-24" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Variante
            <select name="variant" className="zt-input" value={newVariant} onChange={(event) => {
              const variant = event.target.value;
              setNewVariant(variant);
              setNewTableMax(maxSeatsForVariant(variant));
            }}>
              <option value="holdem">Texas Hold'em (9)</option>
              <option value="omaha">No Limit Omaha (6)</option>
              <option value="pineapple_draw">Brazilian Pineapple (6)</option>
              <option value="short_deck">Texas Hold’em Short Deck (8)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Por mesa
            <input name="tablemax" type="number" min={2} max={maxSeatsForVariant(newVariant)} value={newTableMax} onChange={(event) => setNewTableMax(Number(event.target.value))} className="zt-input w-20" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Modo
            <select name="mode" className="zt-input" value={newMode} onChange={(event) => setNewMode(event.target.value === "real" ? "real" : "play")}>
              <option value="play">Treino grátis</option>
              <option value="real">Jogo Real</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Garantido{newMode === "real" ? " R$" : ""}
            <input name="gtd" type="number" min={0} step="0.01" defaultValue={100} className="zt-input w-24" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Início
            <input name="when" type="datetime-local" className="zt-input" required />
          </label>
        </div>
        <RebuyAddonFields real={newMode === "real"} />
        <button type="submit" className="zt-btn-primary" disabled={busy}>
          Criar torneio
        </button>
      </form>
      </details>
      <div className="zt-table-wrap zt-panel overflow-hidden">
        <table className="zt-lobby-table">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Buy-in</th>
              <th>Garantido</th>
              <th>Inscritos</th>
              <th>Situação</th>
              <th>Rebuy · Add-on</th>
              <th>Início (São Paulo)</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id} className="cursor-default!">
                <td className="font-semibold text-cream">{tableNameLabel(t.name)}</td>
                <td className="font-mono text-gold-soft">
                  {t.is_freeroll ? "Grátis" : formatTableAmount(t.buy_in)}
                </td>
                <td className="font-mono">{formatTableAmount(t.guaranteed_prize)}</td>
                <td className="font-mono">
                  {t.registered_players}/{t.max_players}
                  <span className="block text-[12px] text-felt-400">{t.table_max_players} por mesa</span>
                </td>
                <td>{tournamentStatusLabel(t.status)}</td>
                <td className="text-[13px]">
                  {rebuyAddonSummary(t)}
                  {t.total_rebuys + t.total_addons > 0 ? (
                    <span className="block text-felt-400">
                      {formatTableAmount(t.total_rebuys)} · {formatTableAmount(t.total_addons)}
                    </span>
                  ) : null}
                </td>
                <td className="font-mono text-xs">{formatAdminSchedule(t.scheduled_start_at)}</td>
                <td className="min-w-[17rem]">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="datetime-local"
                      className="zt-input w-auto!"
                      aria-label={`Início de ${tableNameLabel(t.name)}`}
                      defaultValue={scheduleInputValue(t.scheduled_start_at)}
                      onChange={(e) => void reschedule(t.id, e.currentTarget.value)}
                    />
                    <button type="button" className="zt-btn-secondary" onClick={() => void openPlayers(t.id)}>
                      Inscritos
                    </button>
                    {t.status === "registering" ? (
                      <button type="button" className="zt-btn-secondary" onClick={() => setEditing(t)}>
                        Rebuy e add-on
                      </button>
                    ) : null}
                    {t.status !== "registering" ? (
                      <button type="button" className="zt-btn-secondary" onClick={() => void setStatus(t, "registering")}>
                        Abrir inscrições
                      </button>
                    ) : null}
                    {t.status !== "paused" ? (
                      <button type="button" className="zt-btn-secondary" onClick={() => void setStatus(t, "paused")}>
                        Pausar
                      </button>
                    ) : null}
                    {t.status !== "cancelled" ? (
                      <button type="button" className="zt-btn-danger" onClick={() => void setStatus(t, "cancelled")}>
                        Cancelar
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <form key={editing.id} onSubmit={onSaveRebuyAddon} className="zt-panel space-y-3 p-4">
          <div className="zt-panel-title">Rebuy e add-on · {tableNameLabel(editing.name)}</div>
          <RebuyAddonFields item={editing} />
          <div className="flex gap-2">
            <button type="submit" className="zt-btn-primary" disabled={busy}>
              Salvar
            </button>
            <button type="button" className="zt-btn-secondary" onClick={() => setEditing(null)}>
              Fechar
            </button>
          </div>
        </form>
      )}

      {selected && (
        <div className="zt-panel overflow-hidden">
          <div className="zt-panel-title">Inscritos · {tableNameLabel(items.find((t) => t.id === selected)?.name ?? "")}</div>
          <div className="zt-table-wrap">
            <table className="zt-lobby-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>E-mail</th>
                  <th>Fichas</th>
                  <th>Rebuys</th>
                  <th>Inscrito em</th>
                </tr>
              </thead>
              <tbody>
                {players.length === 0 ? (
                  <tr className="cursor-default!">
                    <td colSpan={5} className="text-felt-400">
                      Ninguém inscrito
                    </td>
                  </tr>
                ) : (
                  players.map((p) => (
                    <tr key={p.player_id} className="cursor-default!">
                      <td className="text-cream">{p.player_name}</td>
                      <td className="text-[12px] text-felt-300">{p.email ?? "—"}</td>
                      <td className="font-mono">{p.stack.toLocaleString("pt-BR")}</td>
                      <td className="font-mono">{p.rebuys}</td>
                      <td className="text-xs text-felt-400">
                        {new Date(p.registered_at * 1000).toLocaleString("pt-BR")}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
