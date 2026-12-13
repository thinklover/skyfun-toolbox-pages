# 系統欄位更改通報：送單行政離職防呆（T-124）

**狀態：未套用，待處長說「套用」**（只寫了待套用檔，沒有連線共用 DB）

- `apply.sql`：建立新函式 4 個，並改寫既有函式 6 個。用 begin／commit 包起來，可重複執行，結尾有 `notify pgrst, 'reload schema'`。
- `rollback.sql`：被改的函式還原成套用前共用 DB 上的版本（live-fn 全文），並刪掉新函式。可重複執行。
- 兩個檔都由 `/workspace/bsc-resigned-20261211/test/gen-sql.py` 產生，請不要手改。產生方式是拿 live-fn 現行全文做精準字串替換，每一處都 assert 恰好命中 1 次。

## 需求

處長 12/11（T-124）：「系統欄位更改通報，要有一個防呆機制，如果送單的行政離職，要幫我直接轉給小組長」。

送單人（author）如果是**已離職的行政**，原本的流程會把通知、退件交回給「已經不在的人」，案件就卡住。做法：

1. 系統自動改交給該行政的**小組長**。
2. 在案件歷程和畫面上清楚註記。
3. 找不到小組長時，最後防呆交給行政管理部窗口**黃怡婷**，絕不靜默漏單。

## 現況發現

**需要通知或交回「送單人」的節點**（原本都寫死用 author_name／user_id）：

| 函式 | 原本的行為 |
|---|---|
| `mark_done` | 完成後 LINE 給 author_name |
| `reject` | 退回後 handler_level 改成 'author'，LINE 給 author_name |
| `admin_update`（後台退回） | 同 reject，推播寫在 exception 子區塊內 |
| `for_me` | author 層級的案件只有 `user_id = 我` 看得到 |
| `resubmit` | `user_id <> 我` 就擋，錯誤訊息「只能修改自己的通報」 |

**離職的資料來源**：行政離職時帳號通常**沒有被停用**，所以不能只看 `toolbox_accounts.status`。

- `admin_points_staff.status = '離職'`（行政人力明細）
- `admin_org_leave`（在組織圖按「離職」時會寫入）
- `toolbox_accounts.status <> 'active'`：只有在「同名沒有任何 active 帳號」而且「人力明細沒有同名在職列」時才採用。例如林盈家、魏汕洝都有同名的 disabled 和 active 帳號，但其實在職。

**小組長的資料來源**（依序）：

1. `admin_points_staff.leader`：和財會的 `fin_report_leader_members` 是同一份資料，比對時同樣去掉空白。
2. 組織圖 `admin_org_chart.data.groups[].lead`：此人所在組的組長；如果組織圖已經沒有這個人，改用 `admin_org_leave.group_name` 找到那一組，再取組長。
3. 最後防呆：黃怡婷。

**實際待處理案例**

- **#420**：王思涵已離職。12/02 被管理員退回，停在 handler_level='author' 卡住；她的小組長是童翊桓。
- **#371**：林薇均已離職。案件在處長葉建志手上，完成後原本會推播給她；她的小組長是李芷琳。

## 設計與函式規格

### 新函式

新函式一律 `security definer`、`search_path = public`，並且對 public／anon／authenticated／service_role 全部 `revoke all`。前端只呼叫既有 RPC；既有 RPC 都是 security definer，以擁有者身分呼叫這些新函式，所以仍然可以用（測試 10 已證明）。

| 函式 | 規格 |
|---|---|
| `biz_system_change_author_resigned(p_name, p_uid, p_team default '') → boolean`（stable） | 只判斷「行政身分」：p_team='行政管理部'、該 uid 帳號 team='行政管理部'，或人力明細有這個姓名。不是行政（業務）一律回 false，行為完全不變。判斷規則見文末。 |
| `biz_system_change_author_successor(p_name, p_uid, p_team default '') → jsonb`（stable） | 沒離職回 `{resigned:false}`。已離職回 `{resigned, author, successor, leader, fallback, reason, notice}`。<br>候選人依序：①人力明細 leader（離職那一列的 leader 也採用）；②組織圖組長。<br>合格條件：有 active 帳號、不是人力明細離職或 admin_org_leave 的人、不是送單人本人。都不合格就 fallback 給黃怡婷（fallback=true）。<br>successor 回傳的是**帳號上的姓名**（LINE 推播用這個姓名比對）。 |
| `biz_system_change_notify_author(p_row, p_msg) → json` | 作者在職：原樣執行 `admin_points_line_push(author_name, msg)`，回傳格式不變。<br>作者離職：訊息加前綴後推給 successor；successor 收件人數為 0 時再推給黃怡婷。<br>會寫一行「系統自動轉交」歷程（同一位 successor 已有同樣開頭的行就不重複，截斷沿用現有寫法），並寫 `transfer_extra.authorNotified = {to, at, fallback, recipients}`。<br>回傳 `{recipients, error, successor}`；全部失敗時 error 會有中文原因。 |
| `biz_system_change_resigned_author_sweep(p_dry_run default true) → jsonb` | 只能由資料庫擁有者在 SQL editor 手動執行，**apply.sql 不會執行它**。見下方「sweep 用法」。 |

### 被改的函式（其餘一字不動，language／security definer／search_path／ACL 都不變）

| 函式 | 改了什麼 |
|---|---|
| `biz_system_change_row_json` | 在最後加 4 個鍵：`authorResigned`、`authorSuccessor`、`authorSuccessorFallback`、`authorNotice`。只有 status='pending' 時才查；非行政在第一步就 return，其他情況一律 false／null。 |
| `biz_system_change_for_me` | rows 的 author 層級多兩種情況可以看到：(a) successor＝我的姓名（去空白比對）；(b) 我是 super，而且作者已離職。其他分支一字不動。 |
| `biz_system_change_mark_done`、`biz_system_change_reject` | 推給 author_name 的那一行改成呼叫 `notify_author`，之後**重新 select 一次 v_row**，讓回傳的 row.adminNote 含新註記。super 的轉發仍然拿這個 v_row。 |
| `biz_system_change_admin_update` | 後台退回的推播改成 `notify_author`，仍放在原本的 exception 子區塊內；之後重新 select v_row。 |
| `biz_system_change_resubmit` | 原本只要 `user_id <> 我` 就擋；改成「不是本人，**而且**不是（作者離職且 successor＝我，或我是 super）」才擋，錯誤文字不變。<br>user_id 為 null 的情況維持原行為。<br>由接手人重送時，寫入 `transfer_extra.authorTakeover = {from, to, at, fallback}`，並在 admin_note 補一行系統自動轉交（已有就不補）。<br>`user_id`／`author_name` 不改，後續處長完成時仍經 `notify_author` 導向 successor。 |

### 經過 row_json 的 RPC（新鍵會自動帶出）

`admin_list`、`for_me`、`mine`、`mark_done`、`reject`、`admin_update`、`resubmit`、`handler_patch`、`transfer`。

**自己組 json、不經 row_json 的函式**：

- `biz_system_change_submit`：回傳 `{ok, id, line}`，沒有 row。
- `biz_system_change_super_forward_line`：內部推播用。

live-fn 沒有收錄 `admin_delete`、`ask_admin`、`admins`，我沒有看到全文，套用前可以再確認。

## LINE 訊息範例

推給小組長（退回）：

```
【原送單行政 王思涵 已離職，系統自動轉由小組長 童翊桓 接手】
↩️ 系統欄位更改通報已退回
處理人：葉建志
地址：…
```

查無小組長（fallback）時的前綴：

```
【原送單行政 離職戊 已離職，查無在職小組長，轉由行政管理部窗口 黃怡婷】
```

小組長沒綁 LINE 時，改推給黃怡婷的備援訊息：

```
【備援通知】原送單行政 離職庚 已離職，系統轉由小組長 未綁長 接手，但小組長未收到 LINE（尚未綁定 LINE），請協助轉達或處理
（原訊息）
```

**歷程（admin_note）**

- 一般：`系統自動轉交｜原送單行政 王思涵 已離職，轉由小組長 童翊桓 接手｜2026/12/11 15:00`
- fallback：`系統自動轉交｜原送單行政 ○○ 已離職，查無在職小組長，轉由行政管理部窗口 黃怡婷 接手｜…`
- 全部推播失敗時，行尾加 `（LINE 通知未送達）`

**全部失敗時 line.error 的文字**（前端沿用現有 toast 顯示）：

```
原送單行政 離職辛 已離職，案件已轉由 未綁長 接手，但 LINE 通知未送達（未綁長：尚未綁定 LINE；黃怡婷：尚未綁定 LINE）
```

## 前端

**`js/biz-system-change.js`**（index.html 的快取字串改成 `?v=20261208-deposit1-resg1`）：

- 案件卡在填寫人那一行下方顯示提示條：一般是黃底；fallback 是紅橘色，class 為 `is-fallback`。
  - 內容用 `authorNotice`；後端沒給時前端自己組字。
  - 用 inline style，因為這次不能改 css。
- 填寫人那一行會顯示「王思涵（已離職）」。
- `isMyReturned` 新增：`authorResigned` 且（successor＝我，或我是 super）也算「待你修改」，會顯示「修改並重新送出」按鈕。
  - 非接手人的標籤是「待接手人修改」，沒有按鈕。
  - 修改視窗的提示會寫「代為修改重送」。
- 同一個離職行政案件已經在我的「待處理」時，「已轉出」和「已完成（退件紀錄）」不再重複列出（只對 authorResigned 的列生效）。
- 完成／退回的 toast：離職案件改寫成「已 LINE 通知接手人 ○○（原送單行政已離職）」；line.error 沿用現有的 `lineNote` 顯示。
- **後端尚未套用時**：列沒有新鍵，畫面逐字和舊版相同（jsdom 快照比對了四種角色的所有分頁）。

**`admin/biz-system-change-dashboard.html`**：

- 填寫欄加小標籤「原送單行政已離職→○○」，並顯示提示條。
- 「系統自動轉交｜」行列入歷程，後台儲存備註時保留（和退回紀錄同一組、順序不變），不會混進處理備註輸入框。
- 頁面引用的外部 js／css 這次都沒改，所以沒有動它們的快取字串。

## 風險與回滾

**效能**

- row_json 對每一筆 pending 列會呼叫 successor（幾個小表查詢）。
- 本機測試 2000 筆資料：`admin_list` 500 列、黃怡婷的 `for_me` 都遠低於 1.5 秒（實際毫秒數見 pg-test.out）。
- 人力明細和帳號表都很小，所以沒有加索引。

**行為改變的範圍**：只影響「作者被判定為離職的行政」的案件。業務、在職行政走原本的程式路徑，LINE 回傳格式也完全相同。

**誤判風險**：如果在職的行政在人力明細被誤標為離職，她的案件會轉給小組長。修正人力明細之後立即恢復（判斷是即時算的，不寫死在案件上）。

**回滾**：執行 `rollback.sql`。已寫入的歷程行和 `transfer_extra.authorNotified`／`authorTakeover` 會保留，不清除。

## 套用後驗證與 sweep 用法

1. 先看清單，dry run 不寫入、不推播：

   ```sql
   select public.biz_system_change_resigned_author_sweep();
   ```

   確認清單有 #420，successor 是童翊桓。
2. 再確認畫面與 RPC：
   - 用童翊桓的帳號看 `biz_system_change_for_me`，應該看得到 #420；
   - 前台卡片應出現提示條和「修改並重新送出」。
3. 由處長決定時機，執行補通知：

   ```sql
   select public.biz_system_change_resigned_author_sweep(false);
   ```

   - 每一案寫一行歷程，並 LINE 通知 successor。
   - 冪等：同一案、同一位 successor 已經通知過（`transfer_extra.authorNotified.to` 相同且上次 recipients>0）就跳過。上次全部沒送達的會再補推一次，歷程不重複。
4. #371：處長完成後，LINE 會推給李芷琳，不需要跑 sweep。

## 後續建議

- `biz_system_change_admins`、`managers` 這些選人清單這次沒改。離職行政的帳號多半仍是 active，**可能仍然被選為轉單對象**，建議另案過濾。
- 長期建議：行政離職時同步停用帳號（`toolbox_accounts.status`），判斷會更可靠。
- 接手人重送後，案件不會出現在接手人自己的「已送出」（mine 只依 user_id），只能從歷程和處長端追。若有需要，可以另案在 for_me 加一個「我接手的」清單。

## 判斷離職的規則與已知限制

送單人必須先是「行政身分」，才往下判斷。依序：

1. 人力明細有同名「在職」列 → **不算離職**。這條優先於其他所有來源，也能處理重新到職的人。
2. 人力明細同名列 status='離職' → 離職。
3. admin_org_leave 有這個姓名 → 離職。
4. 送單帳號 status<>'active'，而且同名沒有任何 active 帳號 → 離職。

姓名比對一律去掉空白，包括全形空白。

**已知限制**

- 用姓名比對。如果有同名同姓的不同人，會互相影響（和財會小組長邏輯相同）。
- 組織圖 `people[].status` 沒有拿來判斷離職，只用來找組長。
- `admin_org_leave` 沒有「復職」欄位；復職的人必須在人力明細改回「在職」才會解除。
- 如果送單人本身就是黃怡婷而且被判定離職，fallback 仍然是黃怡婷（實務上不會發生）。
- 由 super 完成案件時，successor 如果剛好就是承辦行政或處經理，可能會同時收到 `super_forward_line` 和 `notify_author` 兩則 LINE。

## 測試

在 `/workspace/bsc-resigned-20261211/test`，都不在 wt 內：

- `pg-test.sh` → `pg-test.out`：本機 embedded PG，不是共用 DB，LINE 用 stub。
- `bsc.test.js` → `bsc.test.out`：前台 jsdom。
- `dash-bsc.test.js` → `dash-bsc.test.out`：後台 jsdom。
- `syntax.out`：`node --check`。
