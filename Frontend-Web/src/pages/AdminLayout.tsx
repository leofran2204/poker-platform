import { useEffect, useState } from "react";
import { NavLink, Navigate, Outlet } from "react-router";
import { NoIndex } from "@/components/NoIndex";
import { getMe, isAdminRole } from "@/lib/me";
import { isAuthenticated } from "@/lib/auth";
import { Loading } from "@/components/Loading";

const subLink = ({ isActive }: { isActive: boolean }) =>
  `zt-tab ${isActive ? "zt-tab-active" : ""}`;

export function AdminLayout() {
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
      <Loading>Verificando acesso admin…</Loading>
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
        <NavLink to="/" className="zt-btn-secondary mt-4 inline-flex text-xs!">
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
      <div className="flex flex-wrap gap-1 rounded-sm border border-felt-600 bg-felt-950/60 p-1">
        <NavLink to="/admin" end className={subLink}>
          Overview
        </NavLink>
        <NavLink to="/admin/users" className={subLink}>
          Users
        </NavLink>
        <NavLink to="/admin/deposits" className={subLink}>
          Depósitos
        </NavLink>
        <NavLink to="/admin/tables" className={subLink}>
          Mesas
        </NavLink>
        <NavLink to="/admin/tournaments" className={subLink}>
          Torneios
        </NavLink>
        <NavLink to="/admin/presence" className={subLink}>
          Online
        </NavLink>
        <NavLink to="/admin/clubs" className={subLink}>
          Clubes
        </NavLink>
        <NavLink to="/admin/antifraud" className={subLink}>
          Antifraude
        </NavLink>
        <NavLink to="/admin/audit" className={subLink}>
          Audit
        </NavLink>
        <NavLink to="/admin/bots" className={subLink}>
          Bots
        </NavLink>
        <NavLink to="/admin/protection" className={subLink}>
          Proteção
        </NavLink>
      </div>
      <Outlet />
    </div>
  );
}
