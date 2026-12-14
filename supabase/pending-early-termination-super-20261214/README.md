# 系統欄位更改通報：提前解約只有管理員可以改

**狀態：已套用 2026-12-14（處長 12/14「套用 上正式版」；migration bsc_early_termination_super_20261214）。**

套用後驗證（唯讀）：函數含新段落；613 筆案件中只有 #513、#537、#542 由「可自行修改」變成「需管理員」，其餘 610 筆不變，與套用前模擬一致。

## 來由

處長 2026-12-14：「得提前解約」改成「不得」只有管理員可以改。
所以內容提到「提前解約」的案件不可自行修改，處長與行政都要能按「轉交管理員」。

## 規則

`public.biz_system_change_is_self_editable(p_extra, p_content, p_nodes)` 新增一段：

- 判斷文字 `v_text` ＝ `transfer_extra.modifyFields` ＋ 換行 ＋ 內容。
- 若 `v_text ~ '提\s*前\s*解\s*約'`（字與字之間可有空白）→ `return false`（不可自行修改，需管理員）。
- 不看需修改節點、不論契約狀態、不論新舊單。

## 位置（判斷順序）

1. 物件押金（物件資料節點＋「押金」）→ 需管理員（不變，仍最優先）
2. **提前解約 → 需管理員（本次新增）**
3. 房客存摺（房客相關資料節點＋「存摺／存折」、沒寫「房東」）→ 可自行修改（不變）
4. 其餘原本判斷（系統問題、契約狀態、節點）不變

也就是押金優先，提前解約優先於房客存摺。

前台 `js/biz-system-change.js` 的 `isSelfEditableCase(r)` 已鏡像同一規則（`index.html` 快取字串 `?v=20261214-earlyterm1`）。

## 檔案

- `apply.sql`：以共用資料庫唯讀讀出的定義（`live_self_editable.sql`，md5 `7b536e06ac0c84622b048372ff95aba3`）為基礎，只新增上述一段；其餘逐位元組相同。不含 grant／revoke，不動其他函數或資料列。
- `rollback.sql`：原樣還原套用前定義。

## 驗證方式（套用後）

```sql
-- 1) 內容提到提前解約 → false（即使是可自行修改的狀態與節點）
select public.biz_system_change_is_self_editable(
  '{"systemIssue":"true","contractStatus":"預審中","modifyFields":"契約書內容"}'::jsonb,
  '得提前解約改成不得', '["契約書內容"]'::jsonb);            -- 預期 false

-- 2) 字間有空白也算
select public.biz_system_change_is_self_editable(
  '{"systemIssue":"true","contractStatus":"預審中","modifyFields":"提前 解約"}'::jsonb,
  '', '["契約書內容"]'::jsonb);                              -- 預期 false

-- 3) 提前解約優先於房客存摺
select public.biz_system_change_is_self_editable(
  '{"modifyFields":"房客存摺"}'::jsonb,
  '房客存摺更正，並提前解約', '["房客相關資料"]'::jsonb);      -- 預期 false

-- 4) 沒提到提前解約 → 與原本相同
select public.biz_system_change_is_self_editable(
  '{"modifyFields":"房客存摺"}'::jsonb,
  '房客存摺更正', '["房客相關資料"]'::jsonb);                -- 預期 true

-- 5) 確認定義已含新段落
select position('提前解約：只有管理員可以改' in pg_get_functiondef(
  'public.biz_system_change_is_self_editable(jsonb,text,jsonb)'::regprocedure)) > 0;  -- 預期 true
```

前台：開「系統欄位更改通報」，內容含「提前解約」的案件不再顯示可自行修改，處長與行政都能按「轉交管理員」。

## 回滾方式

執行 `rollback.sql`，再確認：

```sql
select md5(pg_get_functiondef(
  'public.biz_system_change_is_self_editable(jsonb,text,jsonb)'::regprocedure));
-- 預期與套用前讀出值相同（7b536e06ac0c84622b048372ff95aba3，視讀出方式的結尾換行而定）
```

前台回滾：還原 `js/biz-system-change.js` 中 `EARLY_TERMINATION_RE` 的判斷，並更新 `index.html` 快取字串。
