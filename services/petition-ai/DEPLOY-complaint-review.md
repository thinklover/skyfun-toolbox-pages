# 客訴回覆 AI 檢查：Render 上線步驟（待處長核准）

後端：`POST /api/complaint-review`（services/petition-ai/server.mjs）。
前端：`js/complaint-ai-review.js` 在 toolbox.skyfunsystem.com 預設打 `https://skyfun-petition-ai.onrender.com/api/complaint-review`；
`window.SKYFUN_COMPLAINT_AI_URL = 'off'` 可緊急關閉（回覆直接送出）。

1. 把 `services/petition-ai/server.mjs` 這個 commit 放到 Render 服務監看的分支（main 或 petition-ai；到 Render 後台 Settings → Build & Deploy 確認）。
2. Render 後台確認 Auto-Deploy 為 Yes；否則按 Manual Deploy → Deploy latest commit。
3. 不需新增環境變數（沿用 GEMINI_API_KEY、SUPABASE_URL、SUPABASE_ANON_KEY、ALLOWED_ORIGINS）。
4. 驗證：`curl https://skyfun-petition-ai.onrender.com/health`；`POST /api/complaint-review` 帶假 token 應回 401（不是 404）。
5. 前端再上正式版（快取 20261207-ainp2）。
