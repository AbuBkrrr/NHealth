#!/usr/bin/env bash
# Read-only health check for every app on this Docker server: containers, databases (size, tables, rows),
# websites through the proxy, recent errors and backups. Changes nothing.
#   curl -fsSL https://raw.githubusercontent.com/AbuBkrrr/NHealth/main/deploy/server/check-apps.sh | bash
G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; B=$'\e[1m'; Z=$'\e[0m'
step() { echo; echo "${B}==> $*${Z}"; }

step "Containers (state, health, restarts)"
for c in $(docker ps -a --format '{{.Names}}' | sort); do
  s=$(docker inspect -f '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.RestartCount}}|{{index .Config.Labels "com.docker.compose.project"}}' "$c")
  IFS='|' read -r st he rc p <<<"$s"
  col=$G; [ "$st" != running ] && col=$R; [ "$he" = unhealthy ] && col=$R; [ "${rc:-0}" -gt 3 ] && col=$Y
  printf '  %s%-24s%s %-12s %-10s %-9s restarts=%s\n' "$col" "$c" "$Z" "${p:--}" "$st" "${he:--}" "$rc"
done

step "Databases (each app's data)"
for c in $(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /postgres|postgis/ {print $1}' | sort); do
  p=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$c")
  vol=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{if .Name}}{{.Name}}{{else}}{{.Source}}{{end}}{{end}}{{end}}' "$c")
  if ! docker exec "$c" sh -c 'pg_isready -q -d postgres -U "${POSTGRES_USER:-postgres}"'; then echo "  ${R}$c ($p): NOT ACCEPTING CONNECTIONS${Z}"; continue; fi
  echo "  ${G}$c${Z} (app $p, data volume ${vol:-none})"
  docker exec "$c" sh -c '
    U="${POSTGRES_USER:-postgres}"
    for d in $(psql -U "$U" -d postgres -Atc "select datname from pg_database where not datistemplate order by 1"); do
      psql -U "$U" -d "$d" -Atc "select '"'"'    '"'"' || current_database() || '"'"': '"'"' || pg_size_pretty(pg_database_size(current_database())) || '"'"', '"'"' || count(*) || '"'"' tables, ~'"'"' || coalesce(sum(n_live_tup),0) || '"'"' rows'"'"' from pg_stat_user_tables having not (current_database() = '"'"'postgres'"'"' and count(*) = 0)"
    done'
done
for c in $(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /redis|valkey/ {print $1}'); do
  d=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$c")
  pw=$(sed -n 's/^REDIS_PASSWORD=//p' "$d/.env" 2>/dev/null)
  if [ -n "$pw" ]; then n=$(docker exec "$c" redis-cli --no-auth-warning -a "$pw" dbsize 2>&1); else n=$(docker exec "$c" redis-cli dbsize 2>&1); fi
  echo "  ${G}$c${Z}: redis keys=$n"
done

step "Which networks can reach each database (should be its own app only)"
for c in $(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /postgres|postgis|redis|valkey|mysql|mariadb|mongo/ {print $1}' | sort); do
  p=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$c")
  others=""
  for n in $(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$c"); do
    for o in $(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$n"); do
      op=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$o" 2>/dev/null)
      [ "$op" != "$p" ] && others="$others $o"
    done
  done
  if [ -n "$others" ]; then echo "  ${R}$c${Z}: also reachable by$others"; else echo "  ${G}$c${Z}: only $p"; fi
done

step "Websites through the proxy"
CF=/opt/edge/Caddyfile; [ -f "$CF" ] || CF=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' $(docker ps -q --filter publish=443 | head -1) 2>/dev/null)
ENVF=$(dirname "$CF")/.env
for s in $(awk '/^[^[:space:]#(@{]/ && /\{[[:space:]]*$/ {sub(/\{[[:space:]]*$/, ""); gsub(/,/, " "); print} /^\{\$/ && /\}[^{]*\{[[:space:]]*$/ {sub(/[[:space:]]*\{[[:space:]]*$/, ""); print}' "$CF"); do
  if [[ "$s" == *'{$'* ]]; then v=$(echo "$s" | sed -E 's/.*\{\$([A-Za-z_0-9]+).*/\1/'); val=$(sed -n "s/^$v=//p" "$ENVF" 2>/dev/null); s=$(echo "$s" | sed -E 's/\{\$[A-Za-z_0-9]+[^}]*\}/@@/'); s=${s//@@/$val}; fi
  sch=https; port=443; [[ "$s" == http://* ]] && { sch=http; port=80; }
  h=${s#https://}; h=${h#http://}; h=${h%%/*}; h=${h%%:*}
  [ -z "$h" ] && continue
  code=$(curl -sk -o /dev/null -m 10 -w '%{http_code}' --resolve "$h:$port:127.0.0.1" "$sch://$h/")
  col=$G; case "$code" in 5*|000) col=$R ;; esac
  printf '  %s%-34s%s %s\n' "$col" "$h" "$Z" "$code"
done

step "Errors in the last 30 minutes (per container)"
for c in $(docker ps --format '{{.Names}}' | sort); do
  n=$(docker logs --since 30m "$c" 2>&1 | grep -ciE 'error|fatal|exception|refused|ECONN' )
  [ "$n" -gt 0 ] && printf '  %s%-24s%s %s lines (see: docker logs --since 30m %s 2>&1 | grep -iE "error|fatal" | tail)\n' "$Y" "$c" "$Z" "$n" "$c"
done
echo "  (containers not listed had no error lines)"

step "Backups"
for d in /var/backups/apps/* /var/backups/nhealth; do
  [ -d "$d" ] || continue
  f=$(ls -t "$d" 2>/dev/null | head -1); [ -n "$f" ] && printf '  %-32s newest: %s (%s)\n' "$d" "$f" "$(du -h "$d/$f" | cut -f1)"
done
echo; echo "Nothing was changed."
