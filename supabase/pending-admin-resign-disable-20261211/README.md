# 離職行政自動停用工具箱帳號（T-125，待套用）

處長 12/11：「離職行政要直接把他的帳號停用」。

行政被標記離職時，系統會自動把他的工具箱帳號停用（`toolbox_accounts.status='disabled'`），並刪掉 `toolbox_sessions`，讓已登入的裝置馬上登出。目前已經標記離職、但帳號還是 active 的人，另外用補停用檔處理（**處長看過名單後才套用**）。

## 檔案

| 檔案 | 用途 |
|---|---|
| `apply.sql` | 紀錄表、helper、3 個 trigger。可重複執行，套用時不改任何資料 |
| `rollback.sql` | 只移除 trigger 與函式，**保留紀錄表**，不會把任何帳號改回 active。可重複執行 |
| `backfill-preview.sql` | 補停用預覽（純查詢，用 dry_run，不改資料），需在 apply.sql 之後執行 |
| `backfill-existing.sql` | 補停用。頂端 `v_names` 是名單（12/11 實查 6 人），可以刪人。可重複執行 |
| `backfill-rollback.sql` | 還原補停用的帳號（只還原 source=backfill 的）。可重複執行 |
| `optional-line-push-active-only.sql` | （選用）`admin_points_line_push` 只推給 active 帳號 |
| `optional-line-push-active-only-rollback.sql` | 還原上面那支，改回現行全文（逐字相同） |

## 標記行政離職的入口盤點

| # | 入口 | 寫入 | 本次怎麼涵蓋 |
|---|---|---|---|
| 1 | 前台行政組織圖按「離職」（js/admin-org.js → `admin_org_user_save` 的 p_leave） | 先 insert `admin_org_leave`，再 update `admin_points_staff.status='離職'` | 兩張表都掛 trigger。insert 離職紀錄時人力明細還是在職，屬於正常順序，所以先不動也不記錄；接著人力明細改成離職時才停用。人力明細沒有這個人時，由 admin_org_leave 的 trigger 停用 |
| 2 | 後台「行政人力明細」儲存或新增（`admin_points_admin_save_staff`） | `admin_points_staff` insert／update status | staff trigger |
| 3 | 直接改資料表（SQL／REST 管理員） | 同上兩表 | trigger（所有路徑都會經過） |
| — | `admin_org_sync_staff_from_chart` | 只會把人設成「在職」 | 復職提醒（rehire_notice） |
| — | 租管師組織圖 rentmgr_org_leave、人資回報 hr_reports、離職交接 toolbox_handover_case | 不是行政，或只是通報、人工佐證 | **不掛**（交接單現有 7 筆都是 draft 測試單，避免草稿誤停人） |

## 停用時做哪些事（helper `admin_resign_disable_accounts(p_name, p_source, p_dry_run)`）

1. 姓名先去掉半形和全形空白再比對（帳號名稱空白時改用 username，和現行 `admin_points_line_push`／選人清單的寫法一致）。
2. **人力明細有同名「在職」→ 不動**，記 `skipped_rehired`。來源是 admin_org_leave 時不記，原因見上表入口 1。這是為了林盈家、魏汕洝這種「同名一個 active、一個 disabled，人力明細在職」的情況。
3. 找同名、status='active' 的帳號，**不限 team**（韋安俞的帳號 team 是「高一處」）。
   - `role='admin'` 或姓名是 簡為倢／黃怡婷／邱奕棋 → 不動，記 `skipped_protected`。
   - 其他 → `status='disabled'`。note 後面加上「｜離職自動停用 yyyy-mm-dd（來源 xxx）」：原 note 會先截短，確保總長 ≤ 500 而且註記完整保留。同時 `reviewed_at=now()`、刪除該帳號全部 `toolbox_sessions`，再記 `disabled`（含 prev_status、sessions_cleared）。同名有多個 active 帳號時全部停用，detail 會註明個數。
   - pending／rejected／已 disabled 的帳號不動。
4. 完全找不到同名帳號 → 記 `no_account`。
5. `p_dry_run=true`：不改資料、不寫紀錄，只回傳 `would_disable[{name,account_id,username,team,active_sessions}]`、`skipped`、`no_account`。
6. **line_bindings 不動**（理由見下）。

停用後，toolbox_enter 會回「此帳號已停用」；toolbox_me 會刪 session 並回非 ok。選人清單 `biz_system_change_admins`、`complaint_desk_admin_search_accounts`／`_viewers` 本來就只列 active，所以停用後會自動排除（已實測）。

## 紀錄表 `admin_resign_disable_log`

event：disabled／skipped_rehired／skipped_protected／no_account／rehire_notice／restored／error。
source：admin_points_staff／admin_org_leave／backfill／manual_enable。

權限：RLS 開、不建 policy、anon／authenticated 沒有任何權限，只有 postgres／service_role 可讀。

常用查詢：

```sql
-- 最近的停用／提醒／錯誤
select created_at, event, source, name, username, sessions_cleared, detail, restored_at
from public.admin_resign_disable_log order by id desc limit 50;
-- 待處理：復職提醒、trigger 錯誤
select * from public.admin_resign_disable_log where event in ('rehire_notice', 'error') order by id desc;
```

## 設計選擇

- **為什麼用資料庫 trigger**：入口有前台 RPC、後台 RPC、直接改表三種。trigger 掛在表上，所有路徑都會經過，以後新增入口也不會漏；不用改任何既有函式（既有函式 md5／ACL 套用前後完全不變，已測）。
- **trigger 絕不讓原本的儲存失敗**：每個 trigger function 都包 `exception when others`。出錯時只 `raise warning`，並盡量寫一筆 `error` 紀錄。helper 在子交易裡執行，失敗會整段回滾（不會出現「帳號停了但 session 沒清」這種半套狀態）。**代價**：出錯時那個人**不會被停用**，要看 `error` 紀錄補做。
- **復職不自動啟用**：復職的人可能換了新帳號，也可能是誤標離職，自動重新啟用有資安風險；現行也沒有任何自動把 disabled 改回 active 的流程。改成留提醒：人力明細由離職改回在職（後台 RPC 或組織圖同步都算）時，如果有被離職自動停用、還沒重新啟用的帳號，就寫一筆 `rehire_notice`。管理員在後台帳號管理（`toolbox_admin_set_status`）重新啟用時，`toolbox_accounts` 的 trigger 會把紀錄標上 `restored_at`，並記一筆 `restored`（manual_enable）。
- **line_bindings 不動**：現行手動停用流程也不刪；保留可以留下紀錄，復職重新啟用後也不用重新綁定。
- **補停用用明確名單**：自動掃描可能把同名不同人、資料打錯的人一起停用；明確名單讓處長逐一確認，helper 的防呆照樣生效。
- **不限 team**：人力明細本身就是行政名單，以它的姓名為準（韋安俞的帳號 team 是高一處）。

## 重要發現：LINE 推播不看帳號狀態（optional 檔）

`admin_points_line_push(p_name, p_msg)` 依「姓名 → toolbox_accounts → line_bindings」發 LINE，**完全不看帳號 status**。所以離職的人帳號停用後，只要 LINE 還綁著，仍然會收到抽查未通過等通知，送到他私人的 LINE（本機已重現）。同名一個 disabled、一個 active 的人（林盈家式）也會兩個 LINE 都收到。

`optional-line-push-active-only.sql` 只在 where 加上 `and a.status = 'active'`，其他一字不改（language、security definer、search_path、ACL 都不變）。檔案開頭會先比對現行函式的 md5，不是 12/11 版本（也不是已套用版本）就中止，避免蓋掉別人改過的版本。

- **好處**：離職、停用的人不會再收到公司通知（個資、內部資訊外流風險降低）；同名舊帳號不會重複收到。
- **壞處／風險**：影響**所有**走這支函式的通知。帳號還在 pending、或被誤停用的人也會收不到；目前人力明細頁的「已綁定」標示不看 status，可能出現「顯示已綁定但收不到」。
- 不放進 apply.sql，由處長決定要不要套；隨時可以用 rollback 檔還原。

## 套用順序

1. `apply.sql`（之後新標的離職就會自動停用）
2. `backfill-preview.sql` → 處長看名單（結果 1：會停用；結果 2：跳過的人；結果 3：沒有帳號、不需處理；結果 4：可直接貼進 v_names）
3. `backfill-existing.sql`（名單依處長意見刪減；執行時 notice 會列出摘要）
4. （選用）`optional-line-push-active-only.sql`
5. 前端（js/admin-org.js、admin/admin-points-dashboard.html、index.html 快取字串 `-rsgdis1`）上正式版。**提示文字假設資料庫已經套用，所以一定要在第 1 步之後才上線。**

## 回滾

- 補停用：`backfill-rollback.sql`。只還原 source=backfill、還沒還原、而且帳號目前仍是 disabled 的帳號，status 改回 prev_status（active）。不補回 session（本人重新登入即可）；note 的註記保留當作歷程。不依賴 apply.sql 的函式，rollback.sql 之後也能跑。
- trigger 造成的停用：到後台帳號管理逐一重新啟用。
- 功能本身：`rollback.sql`（只移除 trigger 與函式）。紀錄表確定不要時再手動執行：`drop table if exists public.admin_resign_disable_log;`
- LINE optional：`optional-line-push-active-only-rollback.sql`

## 注意事項

- **同名不同人**：helper 以姓名比對、不限 team。如果離職行政剛好和某位在職業務**同名**，而且人力明細沒有那位業務（人力明細只有行政），那位業務的帳號也會被停用。補停用可以從預覽看出來；trigger 是即時的，事後請看 `disabled` 紀錄的 username／team（detail 有記 team）。目前實查沒有這種情況。
- 共用 DB 的 `toolbox_accounts` 如果有其他 UPDATE trigger，本機無法驗證（本機只有 stub）。新 trigger 只在 status 從非 active 變成 active 時才會觸發。
- `toolbox_enter` 沒有現行全文可以載入，所以沒測；它對 disabled 本來就會擋。
- 停用時 `reviewed_at` 會被覆寫成停用時間（和 `toolbox_admin_set_status` 一致）。

## 測試結果（本機暫時 PG17，不連共用 DB；LINE 全是 stub）

測試放在 `/workspace/admin-resign-disable-20261211/test`（`run-all.sh`），結果是**合計 160 項：PASS 160、FAIL 0**：

- `pg-test.sh` 133 項：apply×2、既有函式 md5／ACL／trigger 不變；三個入口（以 authenticated／anon 角色呼叫既有 RPC）；不誤停；復職；dry_run、preview、補停用×3、補停用回滾×2；trigger 防護（3 種弄壞方式，都只有 WARNING）；選人清單停用前後；rollback×2、re-apply 後 md5 相同；optional LINE 套用×2、回滾×2、md5 防呆。
- `fe.test.js` 22 項（jsdom）：組織圖提示、人力明細 confirm（取消不呼叫 RPC、離職改回在職不跳 confirm、新增離職也 confirm），並和 HEAD 舊版對照。
- `syntax.js` 5 項。
- 另外做了 mutation 檢查：把保護名單和 admin_org_leave 不記錄的邏輯拿掉後，會有 13 項 FAIL，證明測試真的會抓到錯。
