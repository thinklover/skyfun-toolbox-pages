#!/usr/bin/env bash
# 從管報 Worker 的 KV（唯讀 get）把管報用的資料拉到本機資料夾，供 build.js 計算。
# 用法：在「有可寫 node_modules 的資料夾」下執行 scripts/mgr-kpi-snapshot/dump-kv.sh /tmp/mgr-dump（需 wrangler 已登入、可讀該 KV；只讀不寫）
set -euo pipefail
OUT="${1:?dump dir}"; mkdir -p "$OUT"
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
NS="$(grep -A2 'MGR_REPORT_KV' "$HERE/workers/skyfun-mgr-report/wrangler.toml" | sed -n 's/^id *= *"\(.*\)"/\1/p' | head -1)"
g(){ env -u CLOUDFLARE_API_TOKEN npx wrangler kv key get --remote --namespace-id "$NS" "$1" > "$2"; }
g mgr-report:contracts:meta "$OUT/meta.json"
g mgr-report:match-extra:meta "$OUT/extrameta.json"
g mgr-report:renewals "$OUT/renewals.json"
g mgr-report:arrears "$OUT/arrears.json"
CV="$(node -p "require('$OUT/meta.json').version")"; CP="$(node -p "require('$OUT/meta.json').parts")"
XV="$(node -p "require('$OUT/extrameta.json').version")"; XP="$(node -p "require('$OUT/extrameta.json').parts")"
for ((i=0;i<CP;i++)); do g "mgr-report:contracts:v:$CV:$i" "$OUT/c$i.json"; done
for ((i=0;i<XP;i++)); do g "mgr-report:match-extra:v:$XV:$i" "$OUT/x$i.json"; done
echo "dumped contracts=$CP parts, extra=$XP parts -> $OUT"
