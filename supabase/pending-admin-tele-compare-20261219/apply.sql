-- 行政專區：電服案件比對（pending，待正式上線時手動套用；嚴禁直接對共用資料庫執行）
-- 建立資料表 tele_case_compare_records 與 3 支 SECURITY DEFINER RPC：
--   1) tele_compare_list(p_token, p_status, p_source)
--   2) tele_compare_upsert_batch(p_token, p_rows)
--   3) tele_compare_update_track(p_token, p_id, p_track_status, p_track_note)

CREATE TABLE IF NOT EXISTS public.tele_case_compare_records (
  id BIGSERIAL PRIMARY KEY,
  dedup_key TEXT NOT NULL UNIQUE,
  dispatch_date TEXT NOT NULL DEFAULT '',
  dispatch_time TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '電服',
  dispatch_no TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  norm_addr TEXT NOT NULL DEFAULT '',
  group_sales TEXT NOT NULL DEFAULT '',
  offline_sales TEXT NOT NULL DEFAULT '',
  raw_type TEXT NOT NULL DEFAULT '',
  expected_type TEXT NOT NULL DEFAULT '',
  dispatch_note TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '',
  match_status TEXT NOT NULL DEFAULT 'not_found'
    CHECK (match_status IN ('ok', 'sales_mismatch', 'type_mismatch', 'both_mismatch', 'not_found')),
  match_kind TEXT NOT NULL DEFAULT '',
  sys_match_no TEXT NOT NULL DEFAULT '',
  sys_status TEXT NOT NULL DEFAULT '',
  sys_addr TEXT NOT NULL DEFAULT '',
  sys_sales TEXT NOT NULL DEFAULT '',
  sys_office TEXT NOT NULL DEFAULT '',
  sys_type TEXT NOT NULL DEFAULT '',
  sys_lease_start TEXT NOT NULL DEFAULT '',
  track_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (track_status IN ('pending', 'fixed', 'not_tele')),
  track_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tele_compare_match_track
  ON public.tele_case_compare_records (track_status, match_status, dispatch_date DESC);

ALTER TABLE public.tele_case_compare_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tele_case_compare_records FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tele_compare_list(
  p_token TEXT,
  p_status TEXT DEFAULT NULL,
  p_source TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_rows JSONB;
BEGIN
  v_uid := public.admin_qa_user_id(p_token);
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', '請先登入工具箱');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'dedupKey', r.dedup_key,
    'dispatchDate', r.dispatch_date,
    'dispatchTime', r.dispatch_time,
    'source', r.source,
    'dispatchNo', r.dispatch_no,
    'address', r.address,
    'normAddr', r.norm_addr,
    'groupSales', r.group_sales,
    'offlineSales', r.offline_sales,
    'rawType', r.raw_type,
    'expectedType', r.expected_type,
    'dispatchNote', r.dispatch_note,
    'origin', r.origin,
    'matchStatus', r.match_status,
    'matchKind', r.match_kind,
    'sysMatchNo', r.sys_match_no,
    'sysStatus', r.sys_status,
    'sysAddr', r.sys_addr,
    'sysSales', r.sys_sales,
    'sysOffice', r.sys_office,
    'sysType', r.sys_type,
    'sysLeaseStart', r.sys_lease_start,
    'trackStatus', r.track_status,
    'trackNote', r.track_note,
    'updatedBy', r.updated_by,
    'updatedAt', r.updated_at
  ) ORDER BY r.dispatch_date DESC, r.id DESC), '[]'::jsonb)
  INTO v_rows
  FROM public.tele_case_compare_records r
  WHERE (p_status IS NULL OR p_status = '' OR r.track_status = p_status)
    AND (p_source IS NULL OR p_source = '' OR r.source = p_source);

  RETURN jsonb_build_object('ok', true, 'rows', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.tele_compare_upsert_batch(
  p_token TEXT,
  p_rows JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_actor TEXT;
  v_item JSONB;
  v_count INTEGER := 0;
  v_match TEXT;
BEGIN
  v_uid := public.admin_qa_user_id(p_token);
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', '請先登入工具箱');
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'p_rows 必須為陣列');
  END IF;

  SELECT COALESCE(NULLIF(trim(a.name), ''), NULLIF(trim(a.username), ''), '行政人員')
    INTO v_actor
    FROM public.toolbox_accounts a
   WHERE a.id = v_uid;
  v_actor := COALESCE(v_actor, '行政人員');

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_match := COALESCE(v_item->>'matchStatus', 'not_found');
    IF v_match NOT IN ('ok', 'sales_mismatch', 'type_mismatch', 'both_mismatch', 'not_found') THEN
      v_match := 'not_found';
    END IF;

    INSERT INTO public.tele_case_compare_records (
      dedup_key, dispatch_date, dispatch_time, source, dispatch_no,
      address, norm_addr, group_sales, offline_sales, raw_type, expected_type,
      dispatch_note, origin, match_status, match_kind,
      sys_match_no, sys_status, sys_addr, sys_sales, sys_office, sys_type, sys_lease_start,
      created_by, updated_by, updated_at
    ) VALUES (
      COALESCE(NULLIF(v_item->>'dedupKey', ''), md5(v_item::text)),
      COALESCE(v_item->>'dispatchDate', ''),
      COALESCE(v_item->>'dispatchTime', ''),
      COALESCE(NULLIF(v_item->>'source', ''), '電服'),
      COALESCE(v_item->>'dispatchNo', ''),
      COALESCE(v_item->>'address', ''),
      COALESCE(v_item->>'normAddr', ''),
      COALESCE(v_item->>'groupSales', ''),
      COALESCE(v_item->>'offlineSales', ''),
      COALESCE(v_item->>'rawType', ''),
      COALESCE(v_item->>'expectedType', ''),
      COALESCE(v_item->>'dispatchNote', ''),
      COALESCE(v_item->>'origin', ''),
      v_match,
      COALESCE(v_item->>'matchKind', ''),
      COALESCE(v_item->>'sysMatchNo', ''),
      COALESCE(v_item->>'sysStatus', ''),
      COALESCE(v_item->>'sysAddr', ''),
      COALESCE(v_item->>'sysSales', ''),
      COALESCE(v_item->>'sysOffice', ''),
      COALESCE(v_item->>'sysType', ''),
      COALESCE(v_item->>'sysLeaseStart', ''),
      v_actor, v_actor, NOW()
    )
    ON CONFLICT (dedup_key) DO UPDATE SET
      dispatch_date = EXCLUDED.dispatch_date,
      dispatch_time = EXCLUDED.dispatch_time,
      source = EXCLUDED.source,
      dispatch_no = EXCLUDED.dispatch_no,
      address = EXCLUDED.address,
      norm_addr = EXCLUDED.norm_addr,
      group_sales = EXCLUDED.group_sales,
      offline_sales = EXCLUDED.offline_sales,
      raw_type = EXCLUDED.raw_type,
      expected_type = EXCLUDED.expected_type,
      dispatch_note = EXCLUDED.dispatch_note,
      origin = EXCLUDED.origin,
      match_status = EXCLUDED.match_status,
      match_kind = EXCLUDED.match_kind,
      sys_match_no = EXCLUDED.sys_match_no,
      sys_status = EXCLUDED.sys_status,
      sys_addr = EXCLUDED.sys_addr,
      sys_sales = EXCLUDED.sys_sales,
      sys_office = EXCLUDED.sys_office,
      sys_type = EXCLUDED.sys_type,
      sys_lease_start = EXCLUDED.sys_lease_start,
      -- 保留既有的 track_status（已修正／不算電服件）與 track_note
      updated_at = NOW();

    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'upserted', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.tele_compare_update_track(
  p_token TEXT,
  p_id BIGINT,
  p_track_status TEXT,
  p_track_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_actor TEXT;
  v_row public.tele_case_compare_records%ROWTYPE;
BEGIN
  v_uid := public.admin_qa_user_id(p_token);
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', '請先登入工具箱');
  END IF;
  IF p_track_status NOT IN ('pending', 'fixed', 'not_tele') THEN
    RETURN jsonb_build_object('ok', false, 'error', '無效的追蹤狀態');
  END IF;

  SELECT COALESCE(NULLIF(trim(a.name), ''), NULLIF(trim(a.username), ''), '行政人員')
    INTO v_actor
    FROM public.toolbox_accounts a
   WHERE a.id = v_uid;
  v_actor := COALESCE(v_actor, '行政人員');

  UPDATE public.tele_case_compare_records
  SET track_status = p_track_status,
      track_note = COALESCE(p_track_note, ''),
      updated_by = v_actor,
      updated_at = NOW()
  WHERE id = p_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', '找不到指定案件');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'row', jsonb_build_object(
      'id', v_row.id,
      'trackStatus', v_row.track_status,
      'trackNote', v_row.track_note,
      'updatedBy', v_row.updated_by,
      'updatedAt', v_row.updated_at
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.tele_compare_list(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tele_compare_upsert_batch(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tele_compare_update_track(TEXT, BIGINT, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
