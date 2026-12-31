import { useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { NoIndex } from "@/components/NoIndex";
import { getMe, isAdminRole } from "@/lib/me";
import { isAuthenticated } from "@/lib/auth";
import { Loading } from "@/components/Loading";

const subLink = ({ isActive }: { isActive: boolean }) =>
  `zt-tab flex-none! ${isActive ? "zt-tab-active" : ""}`;

const PAGES: [string, string][] = [
  ["/admin", "Visão geral"],
  ["/admin/users", "Contas"],
  ["/admin/deposits", "Depósitos e saques"],
  ["/admin/protection", "Atendimento"],
  ["/admin/antifraud", "Antifraude"],
  ["/admin/tables", "Mesas"],
  ["/admin/tournaments", "Torneios"],
  ["/admin/bots", "Bots"],
  ["/admin/presence", "Online"],
  ["/admin/clubs", "Clubes"],
  ["/admin/audit", "Auditoria"],
];

export function AdminLayout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const current = PAGES.find(([to]) => to === pathname.replace(/\/$/, ""))?.[0] ?? "/admin";
  const [ready, setReady] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated()) {
      setReady(true);
      setAllowed(false);
      return;
    }
    void getMe()
      .then((me) => {
        setAllowed(isAdminRole(me?.role));
        if (me && !isAdminRole(me.role)) {
          setError("Acesso restrito a administradores.");
        }
      })
      .catch((e) => {
        setAllowed(false);
        setError(e instanceof Error ? e.message : "Falha ao verificar permissão");
      })
      .finally(() => setReady(true));
  }, []);

  if (!ready) {
    return (
      <Loading>Verificando acesso…</Loading>
    );
  }

  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />;
  }

  if (!allowed) {
    return (
      <div className="zt-panel p-6 text-center">
        <h1 className="text-lg font-bold text-gold-bright">Admin</h1>
        <p className="mt-2 text-sm text-red-200">{error ?? "Sem permissão"}</p>
        <NavLink to="/" className="zt-btn-secondary mt-4 inline-flex">
          Voltar
        </NavLink>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <NoIndex />
      <div>
        <h1 className="zt-page-title">
          Painel administrativo
        </h1>
        <p className="text-sm text-felt-300">Operação da plataforma · acesso de administrador</p>
      </div>
      {/* Celular: 11 telas num seletor, em vez de cinco linhas de abas. */}
      <label className="block text-sm sm:hidden">
        Tela do painel
        <select className="zt-input mt-1 min-h-[44px]" value={current} onChange={(e) => void navigate(e.target.value)}>
          {PAGES.map(([to, label]) => (
            <option key={to} value={to}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <nav aria-label="Telas do painel" className="hidden flex-wrap gap-1 rounded-sm border border-felt-600 bg-felt-950/60 p-1 sm:flex">
        {PAGES.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === "/admin"} className={subLink}>
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
