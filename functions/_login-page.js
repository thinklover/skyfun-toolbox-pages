/**
 * 輕量登入頁（未登入時由 _middleware.js 直接回傳，取代 1.4MB 的 index.html 與內部頁）。
 * 只載入白名單的 /js/supabase-config.js（公開 anon key）與 /js/skyfun-departments.js（註冊處別），
 * 以 fetch 直接呼叫既有 RPC：toolbox_enter／toolbox_register／toolbox_reset_password，
 * 成功後向 /api/docs-session 換 tbx_docs cookie，再重新載入原本的網址（含 ?page= 與 #hash）。
 * 內容固定、不嵌入任何請求資料。
 */
export const LOGIN_PAGE_HTML = `<!DOCTYPE html>
<html lang="zh-TW"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>星鴻工具箱｜登入</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Noto Sans TC","Microsoft JhengHei",sans-serif;background:radial-gradient(120% 80% at 50% -10%,#134e4a 0%,#0f172a 42%,#020617 100%);color:#0f172a;padding:16px}
.card{background:#fff;border-radius:18px;padding:26px 22px;width:100%;max-width:380px;box-shadow:0 20px 50px rgba(0,0,0,.35)}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.brand img{width:48px;height:48px;object-fit:contain}
h1{font-size:1.25rem;margin:0}
.tag{margin:2px 0 0;color:#64748b;font-size:.85rem}
.hint{font-size:.85rem;color:#475569;margin:0 0 10px}
label{display:block;font-size:.85rem;font-weight:600;margin:10px 0 4px;color:#334155}
input,select{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:1rem;background:#fff}
input:focus,select:focus{outline:2px solid #14b8a6;border-color:#14b8a6}
#submit{width:100%;margin-top:16px;padding:12px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-size:1rem;font-weight:700;cursor:pointer}
#submit:disabled{opacity:.6;cursor:wait}
#msg{margin:10px 0 0;font-size:.88rem;color:#0f766e;min-height:1em}
#msg.err{color:#dc2626}
.sw{display:flex;justify-content:space-between;gap:8px;margin-top:12px}
.lnk{border:0;background:none;color:#0f766e;font-size:.85rem;cursor:pointer;padding:4px 0;text-decoration:underline}
.hidden{display:none!important}
</style></head>
<body><main class="card">
<div class="brand"><img src="/assets/skyfun-logo.png" alt=""><div><h1>星鴻工具箱</h1><p class="tag" id="tag">帳號登入</p></div></div>
<p class="hint" id="hint">輸入帳號與密碼即可進入。第一次登入請先註冊。</p>
<form id="f" novalidate class="hidden">
<label for="u">帳號</label><input id="u" maxlength="40" autocomplete="username" placeholder="請與公司系統相同（身分證字號）">
<div id="pw-box"><label for="p">密碼</label><input id="p" type="password" maxlength="72" autocomplete="current-password" placeholder="請與公司系統相同（身分證字號）"></div>
<div id="reg" class="hidden">
<label for="p2">確認密碼</label><input id="p2" type="password" maxlength="72" autocomplete="new-password" placeholder="再輸入一次身分證字號">
<label for="dn">姓名</label><input id="dn" maxlength="30" autocomplete="name" placeholder="請輸入本名（與身分證相同）">
<label for="team">處別</label><select id="team"><option value="">請選擇處別</option></select>
</div>
<div id="fgt" class="hidden"><label for="rn">姓名</label><input id="rn" maxlength="30" autocomplete="name" placeholder="請輸入本名（與註冊相同）"></div>
<button type="submit" id="submit">進入工具箱</button>
</form>
<p id="msg" role="status">正在確認登入狀態…</p>
<div class="sw hidden" id="sw"><button type="button" class="lnk" id="to-reg">還沒有帳號？申請註冊</button><button type="button" class="lnk" id="to-fgt">忘記密碼？</button></div>
</main>
<script src="/js/supabase-config.js"></script>
<script src="/js/skyfun-departments.js"></script>
<script>
(function(){
'use strict';
var KEY='skyfun-toolbox-auth-supabase-v1',EXP='skyfun-docs-cookie-exp',AUTO='tbx-login-auto';
var LC=[10,11,12,13,14,15,16,17,34,18,19,20,21,22,35,23,24,25,26,27,28,29,32,30,31,33];
var mode='login';
function $(i){return document.getElementById(i);}
function say(t,err){var m=$('msg');m.textContent=t||'';m.className=err?'err':'';}
function norm(v){return String(v||'').replace(/\\s/g,'').toUpperCase();}
function idOk(v){var s=norm(v);if(!/^[A-Z][1289]\\d{8}$/.test(s))return false;var n=LC[s.charCodeAt(0)-65],sum=Math.floor(n/10)+(n%10)*9;for(var i=1;i<9;i++)sum+=Number(s[i])*(9-i);return (sum+Number(s[9]))%10===0;}
function nameOk(v){var s=String(v||'').replace(/\\s/g,'');return /^[\\u4e00-\\u9fff]{2,4}$/.test(s)||/^[\\u4e00-\\u9fff]{1,10}([·‧・．][\\u4e00-\\u9fff]{1,10})+$/.test(s);}
function stored(){try{return JSON.parse(localStorage.getItem(KEY)||'null');}catch(e){return null;}}
function rpc(name,args){
  var c=window.SKYFUN_SUPABASE||{},url=String(c.url||'').trim().replace(/\\/$/,''),key=String(c.anonKey||c.anon_key||'').trim();
  if(!url||!key)return Promise.reject(new Error('登入設定讀取失敗，請重新整理'));
  var ctl=window.AbortController?new AbortController():null,t=setTimeout(function(){if(ctl)ctl.abort();},12000);
  return fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(args),signal:ctl?ctl.signal:undefined})
    .then(function(r){return r.json().catch(function(){return null;}).then(function(d){if(!r.ok)throw new Error((d&&d.message)||'伺服器錯誤（'+r.status+'）');return d;});},function(){throw new Error('無法連線，請檢查網路後再試');})
    .finally(function(){clearTimeout(t);});
}
function docsSession(token){
  return fetch('/api/docs-session',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token})})
    .then(function(r){return r.json().catch(function(){return {};});}).then(function(d){
      if(d&&d.ok){try{localStorage.setItem(EXP,String(d.exp||0));}catch(e){}return true;}return false;
    },function(){return false;});
}
/* 重新載入同一網址：保留 pathname、?page= 與 #hash（hash 不會送到伺服器，reload 由瀏覽器保留） */
function enter(){location.reload();}
function persist(token,u){
  u=u||{};
  try{localStorage.setItem(KEY,JSON.stringify({supabaseToken:token,user:{id:u.id,username:u.username,name:u.name||u.username,role:u.role||'business',status:u.status,team:u.team||'',jobTitle:u.jobTitle||u.job_title||''},supabaseUser:u}));}catch(e){}
}
function finish(d){
  if(!d||!d.ok||!d.token)throw new Error((d&&d.error)||'無法登入');
  persist(d.token,d.user);
  return docsSession(d.token).then(function(ok){
    if(!ok)throw new Error('帳號已登入，但無法建立工具箱連線，請稍後再試');
    try{sessionStorage.setItem(AUTO,String(Date.now()));}catch(e){}
    say('登入成功，正在進入…');enter();
  });
}
function setMode(m){
  mode=m;
  $('reg').classList.toggle('hidden',m!=='register');
  $('fgt').classList.toggle('hidden',m!=='forgot');
  $('pw-box').classList.toggle('hidden',m==='forgot');
  $('to-fgt').classList.toggle('hidden',m!=='login');
  $('to-reg').textContent=m==='login'?'還沒有帳號？申請註冊':'返回登入';
  $('tag').textContent=m==='register'?'申請帳號':m==='forgot'?'忘記密碼':'帳號登入';
  $('hint').textContent=m==='register'?'帳號與密碼請填身分證字號，送出後請等待管理員核准。':m==='forgot'?'輸入帳號與註冊時的姓名，密碼將重設為身分證字號。':'輸入帳號與密碼即可進入。第一次登入請先註冊。';
  $('submit').textContent=m==='register'?'送出註冊申請':m==='forgot'?'重設密碼並登入':'進入工具箱';
  say('');
}
function showForm(msg,err){
  $('f').classList.remove('hidden');$('sw').classList.remove('hidden');
  var sel=$('team'),list=window.SKYFUN_DEPARTMENTS||[];
  if(sel.options.length<2)list.forEach(function(x){var o=document.createElement('option');o.value=o.textContent=x;sel.appendChild(o);});
  say(msg||'',err);$('u').focus();
}
function submit(e){
  e.preventDefault();
  var u=$('u').value.trim(),p=$('p').value,p2=$('p2').value,dn=$('dn').value.trim(),team=$('team').value.trim(),rn=$('rn').value.trim(),job;
  if(!u)return say('請輸入帳號',true);
  if(mode==='forgot'){
    if(!idOk(u))return say('帳號請輸入身分證字號（與公司系統相同）',true);
    if(!rn)return say('請輸入姓名',true);
    job=rpc('toolbox_reset_password',{p_username:u,p_name:rn}).then(function(d){if(!d||!d.ok||!d.token)throw new Error((d&&d.error)||'重設失敗');say(d.message||'密碼已重設，已直接登入');return finish(d);});
  }else if(!p){return say('請輸入密碼',true);}
  else if(mode==='register'){
    if(!idOk(u))return say('帳號請輸入身分證字號（與公司系統相同）',true);
    if(norm(p)!==norm(u))return say('密碼請輸入身分證字號（與公司系統相同）',true);
    if(norm(p)!==norm(p2))return say('兩次密碼不一致',true);
    if(!nameOk(dn))return say('姓名請填本名（與身分證相同）',true);
    if(!team)return say('請選擇處別',true);
    job=rpc('toolbox_register',{p_username:u,p_password:p,p_name:dn,p_team:team}).then(function(d){
      if(!d||!d.ok)throw new Error((d&&d.error)||'註冊失敗');
      setMode('login');$('p').value='';$('p2').value='';say(d.message||'註冊成功，請等待核准');
    });
  }else{
    job=rpc('toolbox_enter',{p_username:u,p_password:p}).then(finish);
  }
  var b=$('submit'),label=b.textContent;b.disabled=true;b.textContent='連線中…';say('');
  job.catch(function(err){say(err.message||'操作失敗',true);}).then(function(){b.disabled=false;b.textContent=label;});
}
$('f').addEventListener('submit',submit);
$('to-reg').addEventListener('click',function(){setMode(mode==='login'?'register':'login');});
$('to-fgt').addEventListener('click',function(){setMode('forgot');});
/* 已有工具箱登入（localStorage token）：自動換 cookie 一次；用 sessionStorage 旗標避免 reload 迴圈 */
var s=stored(),tok=s&&(s.supabaseToken||s.token),last=0;
try{last=Number(sessionStorage.getItem(AUTO)||0);}catch(e){}
if(tok&&!(last&&Date.now()-last<60000)){
  try{sessionStorage.setItem(AUTO,String(Date.now()));}catch(e){}
  docsSession(tok).then(function(ok){if(ok){say('正在進入…');enter();}else showForm('登入已失效，請重新登入。',true);});
}else{
  try{sessionStorage.removeItem(AUTO);}catch(e){}
  showForm(tok?'自動登入未成功，請重新登入（若持續發生，請確認瀏覽器允許 Cookie）。':'',!!tok);
}
})();
</script></body></html>`;
