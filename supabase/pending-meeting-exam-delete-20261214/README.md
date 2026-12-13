# 行政周會考試成績後台：刪除成績（軟刪除）

狀態：**已套用 2026-12-14**（處長 12/14 01:3x「套用」；約 01:37 台北時間以 execute_sql 套用到共用 Supabase xpbownhiedurytlyqszu）。

套用前已備份 5 支函式定義，與線上一致。套用後以測試帳號「測試用」驗證：刪除需修改密碼、一般後台密碼被拒、非 meet 課程被拒；刪除後後台列表、成績榜、本人進度都不再顯示；SQL 還原後重新出現；開始考試與交卷正常；測試資料已全部清除。測試版畫面實際操作刪除也成功。

## 做了什麼
- `course_exam_attempts` 加 `deleted_at`、`deleted_by`、`delete_note`。刪除＝填 deleted_at，資料不實際刪除。
- 新函式 `course_exam_admin_delete(p_secret, p_ids bigint[], p_note)`（SECURITY DEFINER）：
  - 只接受**修改密碼**（`toolbox_check_admin_edit`，與帳號管理密碼）；一般後台密碼只能看、不能刪。前端已加進 `js/admin-edit-secret.js` 的 WRITE_RPCS，會在需要時跳出「需要修改密碼」。
  - 只動 `course like 'meet%'`（行政周會小考）；其他課程、業務週會（quiz_attempts）完全不受影響。
  - 一次最多 200 筆；已刪除、作廢（abandoned）的不處理。
- 以下 5 支函式加上 `deleted_at is null` 條件：`course_exam_admin_list`（people 另外多回傳 `ids`）、`course_exam_overview`（成績榜）、`course_exam_progress`、`course_exam_start`、`course_exam_submit`。
  - 效果：被刪的成績不出現在後台與成績榜；若刪掉的是該同仁唯一的滿分紀錄，他可以重新考試。
- 套用前，前端會顯示「資料庫尚未啟用刪除成績功能」，不會出錯。

## 套用／回滾
- 套用：整份 `apply.sql`（冪等）。
- 回滾：`rollback.sql`（還原 5 支函式、移除刪除函式；欄位保留，被刪成績會重新出現）。

## 還原被刪的成績（SQL）
```sql
-- 先查
select id, user_name, course, correct, total, deleted_at from public.course_exam_attempts where deleted_at is not null order by deleted_at desc;
-- 還原指定幾筆
update public.course_exam_attempts set deleted_at = null, deleted_by = null, delete_note = null where id in (/* ids */);
```

## 驗證建議（套用後）
1. 後台輸入後台密碼 → 刪除一筆測試成績 → 跳出修改密碼 → 成功後列表消失。
2. 用一般後台密碼直接呼叫 `course_exam_admin_delete` 應回「密碼錯誤」。
3. 成績榜（行政周會 › 成績）同步少一筆。
