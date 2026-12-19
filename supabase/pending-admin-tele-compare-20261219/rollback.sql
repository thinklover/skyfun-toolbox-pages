-- 回滾：行政專區「電服案件比對」資料表與 RPC
DROP FUNCTION IF EXISTS public.tele_compare_update_track(TEXT, BIGINT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.tele_compare_upsert_batch(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.tele_compare_list(TEXT, TEXT, TEXT);
DROP TABLE IF EXISTS public.tele_case_compare_records;
