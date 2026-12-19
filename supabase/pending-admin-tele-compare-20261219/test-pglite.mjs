import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch { ({ PGlite } = require('/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite')); }

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const applySql = fs.readFileSync(path.join(__dirname, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(__dirname, 'rollback.sql'), 'utf8');

const db = new PGlite();

// Stub roles & toolbox_session_user
await db.exec(`
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  END $$;
  CREATE TABLE IF NOT EXISTS public.toolbox_accounts (
    id UUID PRIMARY KEY,
    name TEXT,
    username TEXT
  );
  INSERT INTO public.toolbox_accounts (id, name, username)
  VALUES ('11111111-1111-1111-1111-111111111111', '行政小美', 'admin1')
  ON CONFLICT (id) DO NOTHING;
  CREATE OR REPLACE FUNCTION public.admin_qa_user_id(p_token TEXT)
  RETURNS UUID LANGUAGE plpgsql AS $$
  BEGIN
    IF p_token = 'VALID_ADMIN' THEN
      RETURN '11111111-1111-1111-1111-111111111111'::uuid;
    END IF;
    RETURN NULL;
  END;
  $$;
`);

await db.exec(applySql);

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log('PASS:', name);
}

await check('1. 未登入 token 呼叫 list / upsert / update 皆被拒絕', async () => {
  const r1 = (await db.query("SELECT public.tele_compare_list('BAD') AS res")).rows[0].res;
  assert.equal(r1.ok, false);
  const r2 = (await db.query("SELECT public.tele_compare_upsert_batch('BAD', '[]'::jsonb) AS res")).rows[0].res;
  assert.equal(r2.ok, false);
  const r3 = (await db.query("SELECT public.tele_compare_update_track('BAD', 1, 'fixed', '') AS res")).rows[0].res;
  assert.equal(r3.ok, false);
});

await check('2. 批次匯入比對結果並讀取清單', async () => {
  const batch = JSON.stringify([
    {
      dedupKey: '電服|MA1151217-20|彰化縣員林市光復街10號15樓之7',
      dispatchDate: '2026.12.17',
      source: '電服',
      dispatchNo: 'MA1151217-20',
      address: '彰化縣員林市光復街10號15樓之7',
      normAddr: '彰化縣員林市光復街10號15樓之7',
      groupSales: '莊凰靄',
      rawType: '電服-間媒',
      expectedType: '新媒合-電銷-間',
      matchStatus: 'sales_mismatch',
      sysSales: '王小明',
      sysType: '新媒合-電銷-間'
    },
    {
      dedupKey: '客服|LU1151216-01|臺北市萬華區貴陽街二段164巷12號4樓之12',
      dispatchDate: '2026.12.16',
      source: '客服',
      dispatchNo: 'LU1151216-01',
      address: '臺北市萬華區貴陽街二段164巷12號四樓之12',
      normAddr: '臺北市萬華區貴陽街二段164巷12號4樓之12',
      groupSales: '呂佩臻',
      rawType: '新媒合-客服-間',
      expectedType: '新媒合-客服-間',
      matchStatus: 'ok',
      sysSales: '呂佩臻',
      sysType: '新媒合-客服-間'
    }
  ]);
  const up = (await db.query("SELECT public.tele_compare_upsert_batch('VALID_ADMIN', $1::jsonb) AS res", [batch])).rows[0].res;
  assert.equal(up.ok, true);
  assert.equal(up.upserted, 2);

  const list = (await db.query("SELECT public.tele_compare_list('VALID_ADMIN') AS res")).rows[0].res;
  assert.equal(list.ok, true);
  assert.equal(list.rows.length, 2);
});

await check('3. 註記「已修正」與「不算電服件」並儲存備註', async () => {
  const list = (await db.query("SELECT public.tele_compare_list('VALID_ADMIN') AS res")).rows[0].res;
  const id1 = list.rows[0].id;
  const id2 = list.rows[1].id;

  const u1 = (await db.query("SELECT public.tele_compare_update_track('VALID_ADMIN', $1, 'fixed', '已於 12/19 修正系統業務') AS res", [id1])).rows[0].res;
  assert.equal(u1.ok, true);
  assert.equal(u1.row.trackStatus, 'fixed');
  assert.equal(u1.row.trackNote, '已於 12/19 修正系統業務');
  assert.equal(u1.row.updatedBy, '行政小美');

  const u2 = (await db.query("SELECT public.tele_compare_update_track('VALID_ADMIN', $1, 'not_tele', '不算電服件：自行開發') AS res", [id2])).rows[0].res;
  assert.equal(u2.ok, true);
  assert.equal(u2.row.trackStatus, 'not_tele');
  assert.equal(u2.row.trackNote, '不算電服件：自行開發');
});

await check('4. 重新匯入同一筆 dedupKey 時，更新系統比對狀態但保留既有的 track_status 與 track_note', async () => {
  const reBatch = JSON.stringify([
    {
      dedupKey: '電服|MA1151217-20|彰化縣員林市光復街10號15樓之7',
      dispatchDate: '2026.12.17',
      source: '電服',
      dispatchNo: 'MA1151217-20',
      address: '彰化縣員林市光復街10號15樓之7',
      normAddr: '彰化縣員林市光復街10號15樓之7',
      groupSales: '莊凰靄',
      rawType: '電服-間媒',
      expectedType: '新媒合-電銷-間',
      matchStatus: 'ok',
      sysSales: '莊凰靄',
      sysType: '新媒合-電銷-間'
    }
  ]);
  const up = (await db.query("SELECT public.tele_compare_upsert_batch('VALID_ADMIN', $1::jsonb) AS res", [reBatch])).rows[0].res;
  assert.equal(up.ok, true);

  const list = (await db.query("SELECT public.tele_compare_list('VALID_ADMIN', 'fixed', '電服') AS res")).rows[0].res;
  assert.equal(list.rows.length, 1);
  assert.equal(list.rows[0].matchStatus, 'ok');
  assert.equal(list.rows[0].trackStatus, 'fixed');
  assert.equal(list.rows[0].trackNote, '已於 12/19 修正系統業務');
});

await check('5. 無效 track_status 被拒絕', async () => {
  const bad = (await db.query("SELECT public.tele_compare_update_track('VALID_ADMIN', 1, 'invalid_status', '') AS res")).rows[0].res;
  assert.equal(bad.ok, false);
});

await check('5b. apply.sql 使用線上 admin_qa_user_id 並通知 PostgREST 重載 schema', async () => {
  assert.match(applySql, /public\.admin_qa_user_id\(p_token\)/);
  assert.doesNotMatch(applySql, /toolbox_session_user/);
  assert.match(applySql, /NOTIFY pgrst, 'reload schema'/);
});

await check('6. rollback.sql 可完整清除資料表與 RPC', async () => {
  await db.exec(rollbackSql);
  const chk = (await db.query("SELECT to_regclass('public.tele_case_compare_records') AS tbl")).rows[0].tbl;
  assert.equal(chk, null);
});

console.log('ALL PGLITE TESTS PASSED:', passed);
await db.close();
