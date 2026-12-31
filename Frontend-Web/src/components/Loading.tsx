/** Espera única do site, com o que está sendo carregado. */
export function Loading({ children = "Carregando…" }: { children?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 p-8 text-sm text-felt-300" role="status">
      <span className="zt-spinner" aria-hidden />
      {children}
    </div>
  );
}
