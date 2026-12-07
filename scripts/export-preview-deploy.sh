#!/usr/bin/env bash
# 從單一部署來源匯出「測試站上傳目錄」（不含 .git、workers、supabase 等 repo 專用目錄）。
# 會帶上本機、未進 git 的 functions/_config.js（Pages Functions 需要），請勿把匯出目錄再 commit 或外傳。
# 不會部署。使用方式：
#   ./scripts/export-preview-deploy.sh
#   env -u CLOUDFLARE_API_TOKEN wrangler pages deploy /workspace/spotlog-preview-export --project-name skyfun-toolbox-preview --branch main
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-/workspace/spotlog-preview-export}"

if [[ ! -f "$SRC/functions/_config.js" ]]; then
  echo "缺少 $SRC/functions/_config.js（本機金鑰檔，未進 git）。請先從既有測試站部署目錄複製，再匯出。" >&2
  exit 1
fi

rm -rf "$DEST"
mkdir -p "$DEST"
rsync -a \
  --exclude '.git/' \
  --exclude '.cursor/' \
  --exclude '.vscode/' \
  --exclude '.github/' \
  --exclude 'workers/' \
  --exclude 'supabase/' \
  --exclude 'scripts/' \
  --exclude 'services/' \
  --exclude 'node_modules/' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '.dev.vars' \
  --exclude 'DEPLOY-SOURCE.md' \
  --exclude 'assets/lal/*.ttf' \
  --exclude 'archive/' \
  "$SRC/" "$DEST/"

# 匯出目錄不要帶 ignore 規則，以免 wrangler 誤跳過 functions/_config.js
rm -f "$DEST/.gitignore" "$DEST/.cfignore"

echo "已匯出到 $DEST（含本機 functions/_config.js，請勿 commit 或外傳此目錄）"
