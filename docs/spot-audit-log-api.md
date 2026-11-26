# 自動化抽查：抽查小幫手寫入格式

位置：行政專區 › 行政績效中心 › 「自動化抽查」頁籤（與「小組長抽查」頁完全分開）

## 一筆紀錄（JSON）

```json
{
  "id": "B11511-0001|物審|2026-11-26T10:12",
  "checkedAt": "2026-11-26T10:12:00+08:00",
  "caseNo": "B11511-0001",
  "address": "桃園市桃園區○○路100號5樓",
  "caseType": "物審",
  "caseDate": "2026-11-25",
  "reviewer": "審件人姓名（人力明細上的名字）",
  "checker": "抽查人姓名，或 抽查小幫手",
  "spotKey": "（選填參考碼，只存不連動良率）",
  "items": [
    { "no": "1", "content": "權狀與謄本地址一致", "result": "pass", "rule": "物件審核執行要點 第2點" },
    { "no": "2", "content": "照片含住警器", "result": "fail", "reason": "缺少住警器照片", "rule": "照片拍攝指引 第4項" },
    { "no": "3", "content": "戶籍成員一致", "result": "pending", "reason": "謄本模糊待調原件", "rule": "房客審核執行要點 第3點" }
  ]
}
```

- `caseType`：物審、房客審核、合約預審、複審、修繕審核、解約審核、其他（也接受 房客／預審）。
- `result`：`pass`／`fail`／`pending`（頁面匯入也接受 通過／不通過／未通過／待確認）。不通過一定要有 `reason`。
- 整體結果自動算：有任一不通過＝不通過；否則有待確認＝待確認；全部通過＝通過。
- 小組長：依人力明細（admin_points_staff.leader）自動帶，不用填；查不到時可用 `leader` 補。
- 不通過會自動產生通知草稿，待通知對象＝該組小組長＋審件人本人。**系統不會自動發 LINE。**
- 同一個 `id` 再寫一次＝覆蓋（重判）；已標示「已通知」的會保留。

一次可以送一筆、陣列，或 `{"records":[…]}`。

## 寫入方式

1. 測試版：自動化抽查頁按「匯入 JSON（抽查小幫手）」貼上或選檔；或在瀏覽器執行 `SpotAuditLog.ingest(json)`。測試版只存在該瀏覽器，不寫正式資料庫、不發 LINE。
2. 正式版（需先執行 `supabase/admin-points-spot-log.sql`，處長同意後）：
   `POST {SUPABASE_URL}/rest/v1/rpc/admin_points_spot_log_ingest`
   body：`{"p_token": null, "p_bot_key": "<小幫手金鑰>", "p_records": [ …紀錄陣列… ]}`
   回傳：`{"ok":true,"saved":N,"errors":[]}`

這份紀錄獨立存放，不讀不寫小組長抽查的資料（admin_points_check），不影響內部審件良率與點數。
