#!/usr/bin/env bash
# 把工具箱前端的行政點數核心複製到 Worker（前後端同一份；Worker 測試會比對兩份是否完全相同）
set -euo pipefail
cp /workspace/miss-auto/wt/js/admin-points-core.js /workspace/admin-points-monthly/worker/shared/admin-points-core.js && sha256sum /workspace/miss-auto/wt/js/admin-points-core.js /workspace/admin-points-monthly/worker/shared/admin-points-core.js
