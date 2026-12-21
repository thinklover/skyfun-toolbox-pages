-- T-193｜115/12/21 行政週會小考（meetadm1221，30 題）＋業務專區「實價登錄錯誤樣態測驗」（lvrerr1221，20 題）
-- 狀態：待為倢核准後套用（測試站與正式站共用資料庫；本檔未執行）。可重複執行。
--
-- 1) course_exam_keys 新增可為空的 explanation 欄位（解析）。course_exam_keys 已 revoke anon/authenticated，前端讀不到。
-- 2) 寫入兩個課程的答案與解析：meetadm1221 = a01–a10 + r01–r20；lvrerr1221 = r01–r20（答案與 meetadm1221 的 r01–r20 相同）。
-- 3) 新函式 course_exam_review(p_token, p_attempt_id)：本人「已交卷且滿分通過」的考卷才回傳逐題正解與解析，
--    且只開放白名單課程 lvrerr1221（業務測驗：通過後才看解析；未通過不回傳正解與解析）。
--    行政週會小考等其他課程維持「只回傳對錯」。
-- 不改 course_exam_start / course_exam_submit / course_exam_progress / course_exam_overview：
--    題數 30 → 限時 30 分鐘（cardinality(qids) × 1 分鐘）、passed = (correct = total) 即 100 分才通過，
--    且 course_exam_start 對已通過者回「已經滿分通過」（滿分通過即完成、不可重考），現行函式已支援。
begin;

alter table public.course_exam_keys add column if not exists explanation text;

delete from public.course_exam_keys where course in ('meetadm1221', 'lvrerr1221');

insert into public.course_exam_keys (course, qid, answer, explanation) values
  ('meetadm1221', 'a01', '2', '公告 01：公會或中心相關客訴，一律登錄至「行政專區 → 客訴專區」。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 01（簡報第 1 張）。'),
  ('meetadm1221', 'a02', '4', '公告 01：收到主管回覆後，請立即看過內容並通知公會。如有疑慮，請與主管確認或與總公司討論。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 01（簡報第 1 張）。'),
  ('meetadm1221', 'a03', '1', '公告 02：工具箱將新增「公會實地訪查專區」，可記錄訪查資料，並通知主管與業務。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 02（簡報第 1 張）。'),
  ('meetadm1221', 'a04', '3', '公告 02：目前測試中，若測試順利，下週將安排操作教學。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 02（簡報第 1 張）。'),
  ('meetadm1221', 'a05', '4', '公告 03：轉租契約「是否列入應收」會影響財務出入帳，如需變更，請通知財務人員修改（會議記錄另說明：勿再填單給行政經理）。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 03（簡報第 2 張）。'),
  ('meetadm1221', 'a06', '2', '公告 04：契約進入「待產編」前，主管與行政皆可修改；凡已辦理實價登錄的契約，一律不得修改，以確保登錄資料與紙本契約一致。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 04（簡報第 2 張）。'),
  ('meetadm1221', 'a07', '3', '公告 05 對照表：電銷-間／客服-間 → 業務＝電服或客服、代管＝接案業務、簽約＝接案業務。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 05（簡報第 3 張）。'),
  ('meetadm1221', 'a08', '1', '公告 05 對照表：多元-直 → 業務＝多元廠商名稱（多元-XXX）、代管＝公司、簽約＝接案業務。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 05（簡報第 3 張）。'),
  ('meetadm1221', 'a09', '3', '公告 05 常見錯誤：「新媒合-電銷-間」的業務勿選營業處業務；「新媒合-電銷-直」的代管勿選業務本人。其餘三個選項都是對照表的正確填法。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 05（簡報第 3 張）。'),
  ('meetadm1221', 'a10', '2', '公告 06：本週起，由 AI 秘書負責會議紀錄，同仁無須再排班做紀錄。出處：115/12/21 行政管理部公告「客訴、訪查與契約作業暨派案提醒」 06（簡報第 3 張）。'),
  ('meetadm1221', 'r01', '3', '採領款收據處理費用時，進件與系統填報都必須確實勾選領據相關欄位。只附紙本領據、系統未勾選，會造成實價登錄或帳務與實際收款不一致。'),
  ('meetadm1221', 'r02', '2', '續轉包若採領款收據、沒有匯款紀錄，送件時若忘記勾選管理費，後續缺少匯款線索，審件時也容易一併遺漏。續轉包仍可能需要管理費，系統也不會自動勾選。'),
  ('meetadm1221', 'r03', '4', '正常包租進帳為「2 押 1 租」。月租 10,000 元應匯入 30,000 元，也就是押金 2 個月加上租金 1 個月。'),
  ('meetadm1221', 'r04', '1', '包租匯入金額高於「2 押 1 租」時，多出的金額通常是 1 個月管理費。例如月租 10,000 元卻匯入 31,500 元，應再次確認合約與系統是否漏勾管理費，不可直接當成溢繳租金、車位租金或第 3 個月押金。'),
  ('meetadm1221', 'r05', '3', '審閱期必須在簽約日前至少 4 天，且中間須有完整 3 天。不可與簽約日同一天，不可只提前 1 天，也不可在簽約日之後補上。'),
  ('meetadm1221', 'r06', '4', '簽約日 12/10 往前至少 4 天是 12/06；12/06 與 12/10 之間有 12/07、12/08、12/09 完整 3 天。若審閱日為 12/07，中間只有 2 天，不符合規定。'),
  ('meetadm1221', 'r07', '1', '審閱期與簽約日填成同一天，屬嚴重錯誤且違反基本作業規定。簽約與審件階段都必須嚴格把關，不可因口頭同意、只改系統日期或事後補簽名而放行。'),
  ('meetadm1221', 'r08', '3', '紙本表單二若手動新增家電與家具，系統必須同步新增相同項目，確保紙本與系統完全一致。不可只看簽章、以系統舊資料為準，也不可等實價登錄後再補登。'),
  ('meetadm1221', 'r09', '2', '紙本手動填入金額，或劃掉管理費與停車費時，系統必須同步輸入手寫金額、同步刪除劃掉的費用，與紙本完全一致。不可只改金額，也不可維持系統原樣。'),
  ('meetadm1221', 'r10', '4', '只要紙本契約或表單有任何塗改或增刪，一律須核對系統並保持一致，不限特定營業處、金額異動或案件類型。'),
  ('meetadm1221', 'r11', '1', '發現紙本與系統不一致時，權限內可直接修改者應自行修正；權限鎖定無法修改者，務必填單請經理修改。不可維持原狀，也不可把紙本改成跟錯誤的系統資料一樣。'),
  ('meetadm1221', 'r12', '2', '契約書後方須檢附第一類建物謄本，且物件地址必須正確。不可用其他類謄本或戶籍謄本代替，也不能只核對建號而忽略地址。'),
  ('meetadm1221', 'r13', '3', '直接用 PDF 編輯軟體修改契約書，畫面上沒有塗改痕跡，容易造成紙本與系統內容不一致，例如透天或屋型資訊落差，進而導致實價登錄錯誤。正確做法是從系統更正後重新產出契約。'),
  ('meetadm1221', 'r14', '4', '建物謄本總樓層只有一層、租賃標的也是一層時，建物型態應填選透天厝，不可填公寓、華廈或獨立套房。'),
  ('meetadm1221', 'r15', '1', '合約勾選無出租車位時，就不應出現停車位管理費。這屬於車位資訊未統一，合約、表 2 與系統必須一致；不能當成沒有錯，也不能只改系統或改勾有車位卻不收租金。'),
  ('meetadm1221', 'r16', '3', '契約約定租金含管理費時，仍須依實際約定在紙本契約、表單與系統如實勾選「租金含管理費」並填寫管理費資訊，保持三者完全一致；不可填 0 元、留空或僅手寫備註，避免實價登錄金額與管理組織資訊失真遭地政抽查。'),
  ('meetadm1221', 'r17', '2', '包租約管理費勾選包租業負擔時，轉租約的管理費應勾選由承租人負擔。不可再勾出租人或公司負擔，也不可不勾選。'),
  ('meetadm1221', 'r18', '4', '社宅合約的房屋面積不可包含車位。若計算錯誤，表 1、三份合約與系統都須同步更正，不可只改系統，也不可因差距不大而不修正。'),
  ('meetadm1221', 'r19', '1', '地政抽查詢問有管理組織卻沒有管理員時，最常見原因是物件其實有管理員，但管理費被包入租金，導致資料看起來沒有管理員。'),
  ('meetadm1221', 'r20', '3', '已辦理實價登錄的契約一律不得自行修改。若私下更改租期或契約內容且未告知，會造成地政抽查時租期或契約資料錯誤，也會使登錄資料與紙本契約不一致。');

-- 業務測驗 lvrerr1221：直接複製 meetadm1221 的 r01–r20（同一份答案與解析，不另外維護）
insert into public.course_exam_keys (course, qid, answer, explanation)
select 'lvrerr1221', qid, answer, explanation
from public.course_exam_keys
where course = 'meetadm1221' and qid like 'r%';

-- 逐題解析：只開放白名單課程、本人、已交卷、滿分通過、未被刪除的考卷。
-- 未通過時只回錯誤與分數，不回傳 items／正解／解析。
create or replace function public.course_exam_review(p_token text, p_attempt_id bigint)
returns json language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid; v_row public.course_exam_attempts%rowtype;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_row from public.course_exam_attempts
  where id = p_attempt_id and user_id = v_uid and deleted_at is null;
  if not found then return json_build_object('ok', false, 'error', '找不到這份考卷'); end if;
  if not (v_row.course = any (array['lvrerr1221'])) then
    return json_build_object('ok', false, 'error', '這個課程不提供逐題解析');
  end if;
  if v_row.status <> 'submitted' then
    return json_build_object('ok', false, 'error', '交卷後才能看逐題解析');
  end if;
  if not v_row.passed then
    return json_build_object('ok', false, 'error', '通過後才能看逐題解析',
      'correct', v_row.correct, 'total', v_row.total, 'passed', false);
  end if;
  return json_build_object('ok', true, 'attemptId', v_row.id, 'course', v_row.course, 'retake', v_row.retake,
    'correct', v_row.correct, 'total', v_row.total, 'passed', v_row.passed,
    'items', coalesce((
      select json_agg(json_build_object(
        'qid', q.qid,
        'answer', k.answer,
        'explain', k.explanation,
        'yours', v_row.answers ->> q.qid,
        'ok', coalesce((v_row.results ->> q.qid)::boolean, false)
      ) order by q.ord)
      from unnest(v_row.qids) with ordinality as q(qid, ord)
      left join public.course_exam_keys k on k.course = v_row.course and k.qid = q.qid
    ), '[]'::json));
end; $$;

revoke all on function public.course_exam_review(text, bigint) from public;
grant execute on function public.course_exam_review(text, bigint) to anon, authenticated;

commit;

-- 驗證（唯讀）：
-- select course, count(*) from public.course_exam_keys where course in ('meetadm1221', 'lvrerr1221') group by course;  -- 30、20
-- select count(*) from public.course_exam_keys a join public.course_exam_keys b on b.qid = a.qid
--   where a.course = 'lvrerr1221' and b.course = 'meetadm1221' and a.answer = b.answer;                               -- 20
