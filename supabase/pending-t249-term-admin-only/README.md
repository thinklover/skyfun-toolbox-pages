# pending-t249-term-admin-only（待核准，尚未執行）

T-249：系統欄位更改通報「要修改的欄位」含「期數」時只能由管理員修改。

## 內容
- `apply.sql`：`CREATE OR REPLACE public.biz_system_change_is_self_editable(p_extra jsonb, p_content text, p_nodes jsonb)`，
  在最前面加上期數判斷（回傳 false＝不可自行修改，可轉管理員）。其餘內容與現行定義逐字相同。
  開頭有保護：現行 `md5(prosrc)` 不是 `157daef931061c8369b126a7b619a666`（live-defs.sql 快照）就中止。
- `rollback.sql`：逐字還原現行定義（測試驗證還原後 `md5(prosrc)` = `157daef931061c8369b126a7b619a666`）。

## 判斷（與前端 js/biz-system-change.js `isTermFieldCase` 一致）
- 要修改的欄位＝`transfer_extra.modifyFields`，做與前端 `sanitizeModifyFields` 相同的清理
  （`｜】\r\n` → 空白、連續空白合併、trim、取前 400 字）；清理後為空才回退到內容前綴
  `【系統問題｜契約狀態：…｜細項：…】` 的「細項」。兩者不一致時以 transfer_extra 為準（前後端相同）。
- 含「期數」子字串即判定需管理員：房客社宅期數、物件社宅期數、社宅期數、物件期數、契約期數、轉期數、期數及合約到期日…
- 不論契約狀態、節點、新舊單，優先於物件押金／提前解約／房客存摺。
- 只在「內容」補充說明提到期數（欄位不是期數）的案件不受影響（例如 id 774）。

## 影響的呼叫端（不需修改）
- `biz_system_change_transfer`：轉管理員前呼叫，期數案件不再被「此情況行政、主管（含處長）可自行修改」擋下。
- `biz_system_change_resubmit`：填寫人重送並勾「直接轉給管理員」時呼叫，期數案件可轉。
- 轉管理員的角色限制（處長本人、侯思廷、承辦行政／管理員）不變。

## 與 T-248 的關係
`pending-t248-n4-admin-supp` 只改 `biz_system_change_handler_patch`，本包只改 `biz_system_change_is_self_editable`，
沒有同一函式，兩包可任意順序套用。

## 套用
1. 審查者確認後，於 Supabase SQL editor 執行 `apply.sql`（本任務未執行）。
2. 若需還原，執行 `rollback.sql`。
3. 套用後再部署前端（index.html 的 `js/biz-system-change.js?v=…-t249`）。前端單獨上線也安全：
   前端會顯示轉交管理員，但後端在 apply 前仍會擋，按下會出現原錯誤訊息。
