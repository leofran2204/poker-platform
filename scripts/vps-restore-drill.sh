#!/usr/bin/env bash
# Ensaio de restauração: restaura um dump do PostgreSQL num banco isolado do
# mesmo contêiner, confere dinheiro, Academy e certificados, mede o tempo e
# apaga o banco do ensaio no fim. O banco vivo só é lido (para comparar).
#
# Uso (na VPS, como root, a partir de qualquer diretório):
#   bash /opt/poker-platform/scripts/vps-restore-drill.sh [caminho/do.dump]
#
# Sem argumento, usa o dump mais recente em $POKER_ROOT/backups/release-*/
# (os dois dumps que a vps-release-attested.sh grava a cada publicação).
# Termina com ENSAIO_OK ou ENSAIO_FALHOU.
set -euo pipefail

POKER_ROOT="${POKER_ROOT:-/opt/poker-platform}"
PG="${PG_CONTAINER:-poker_postgres}"
DUMP="${1:-}"
if [[ -z "$DUMP" ]]; then
  DUMP=$(ls -t "$POKER_ROOT"/backups/release-*/postgres*.dump 2>/dev/null | head -1 || true)
fi
if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "ERRO: dump não encontrado (${DUMP:-nenhum})" >&2
  exit 1
fi

U=$(docker exec "$PG" printenv POSTGRES_USER)
LIVE=$(docker exec "$PG" printenv POSTGRES_DB)
DRILL="restore_drill_$(date -u +%Y%m%d_%H%M%S)"

psql_q() { docker exec -i "$PG" psql -U "$U" -v ON_ERROR_STOP=1 -tA -F '=' "$@"; }
# Bancos de teste montados com psql não têm _sqlx_migrations: mostra "?".
migration_max() {
  psql_q -d "$1" -c "SELECT 'migration_max', max(version)::text FROM _sqlx_migrations" 2>/dev/null     || echo "migration_max=?"
}
cleanup() { psql_q -d postgres -c "DROP DATABASE IF EXISTS \"$DRILL\"" >/dev/null 2>&1 || true; }
trap cleanup EXIT

CHECKS="
SELECT 'usuarios', count(*)::text FROM users
UNION ALL SELECT 'saldo_real_cents', coalesce(sum(balance_real), 0)::text FROM users
UNION ALL SELECT 'saldo_pm_cash_cents', coalesce(sum(balance_pm_cash), 0)::text FROM users
UNION ALL SELECT 'saldo_pm_mtt_cents', coalesce(sum(balance_pm_mtt), 0)::text FROM users
UNION ALL SELECT 'livro_linhas', count(*)::text FROM wallet_ledger
UNION ALL SELECT 'livro_divergencias', count(*)::text FROM wallet_ledger_mismatches
UNION ALL SELECT 'saques_pendentes', count(*)::text FROM wallet_transactions
  WHERE transaction_type = 'WITHDRAW' AND status = 'PENDING'
UNION ALL SELECT 'academy_progresso', count(*)::text FROM course_progress
UNION ALL SELECT 'academy_exames', count(*)::text FROM course_exam_attempts
UNION ALL SELECT 'certificados', count(*)::text FROM course_certificates
UNION ALL SELECT 'maos', count(*)::text FROM hand_history"

echo "Dump: $DUMP ($(du -h "$DUMP" | cut -f1), gravado em $(date -u -r "$DUMP" +%FT%TZ))"
echo "Banco do ensaio: $DRILL (apagado no fim)"

t0=$(date +%s)
psql_q -d postgres -c "CREATE DATABASE \"$DRILL\"" >/dev/null
docker exec -i "$PG" pg_restore -U "$U" -d "$DRILL" --no-owner --exit-on-error < "$DUMP"
t1=$(date +%s)
RESTORED=$(migration_max "$DRILL"; psql_q -d "$DRILL" -c "$CHECKS")
t2=$(date +%s)
# Comparação só informativa: se o vivo não responder, a coluna fica vazia.
NOW=$(migration_max "$LIVE"; psql_q -d "$LIVE" -c "$CHECKS" 2>/dev/null || true)

echo "Restauração: $((t1 - t0)) s · conferência: $((t2 - t1)) s"
echo
printf '%-22s %18s %18s\n' "item" "restaurado" "vivo agora"
while IFS='=' read -r key value; do
  live=$(printf '%s\n' "$NOW" | awk -F'=' -v k="$key" '$1 == k { print $2 }')
  printf '%-22s %18s %18s\n' "$key" "$value" "$live"
done <<< "$RESTORED"
echo "(o vivo pode ter mudado desde o dump; divergência do livro precisa ser zero)"

get() { printf '%s\n' "$RESTORED" | awk -F'=' -v k="$1" '$1 == k { print $2 }'; }
if [[ "$(get livro_divergencias)" == "0" && "$(get usuarios)" -gt 0 ]]; then
  echo "ENSAIO_OK em $((t2 - t0)) s"
else
  echo "ENSAIO_FALHOU: livro com divergências ou banco vazio" >&2
  exit 2
fi
