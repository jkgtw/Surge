/* PChome Daily Sign v20261207.01 — single account, normal daily limit. */
const BASE = 'https://ecapi.pchome.com.tw/fsapi/marketing/signingift/v1/';
const SESSION = 'pchome.signin.session.v2';
const STATE = 'pchome.signin.state.v2';
const PLAN = 'pchome.signin.plan.v2';
const RESULT = 'pchome.signin.last_result';
const DAY = 86400000;
const PAGE = 'https://24h.pchome.com.tw/sign/';
function read(k) { try { return JSON.parse($persistentStore.read(k) || 'null'); } catch (_) { return null; } }
function write(k, v) { if (!$persistentStore.write(JSON.stringify(v), k)) throw new Error('STORE_ERROR'); }
function log(s) { console.log('[PChome] ' + s); }
function notify(title, detail) { $notification.post('🧧 PChome ' + title, '', detail, {url: PAGE}); }
// Shift Taiwan local clock by the 08:00 activity boundary. Taiwan UTC+8 cancels it.
function activityDay(ms) { return Math.floor(ms / DAY); }
function dateKey(ms) { return new Date(activityDay(ms)*DAY).toISOString().slice(0,10); }
function parseDate(s, isEnd) {
  if (typeof s !== 'string') return NaN;
  s = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s+'T08:00:00+08:00') + (isEnd ? DAY-1 : 0);
  s = s.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(s)) s += '+08:00';
  return Date.parse(s);
}
function giftFor(current, now) {
  if (!current || !current.activity_id) throw new Error('ACTIVITY_MISSING');
  const start = parseDate(current.activity_star_date || current.activity_start_date, false);
  const end = parseDate(current.activity_end_date, true);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('ACTIVITY_DATE_INVALID');
  if (now < start || now > end) throw new Error('ACTIVITY_OUTSIDE');
  const day = activityDay(now) - activityDay(start) + 1;
  const gifts = current.activity_duration;
  if (!Array.isArray(gifts) || day < 1) throw new Error('GIFT_MISSING');
  // Do not fall back to array order if explicit day metadata contradicts it.
  const hasDays = gifts.some(g => g && g.day !== undefined && g.day !== null && g.day !== '');
  const matches = hasDays ? gifts.filter(g => g && Number(g.day) === day) : [gifts[day-1]];
  const gift = matches.length === 1 ? matches[0] : null;
  if (!gift || !gift.gift_id) throw new Error('GIFT_MISSING');
  return {activity_id:current.activity_id, gift_id:gift.gift_id, day, p_coin:gift.p_coin};
}
function minutes(field) {
  const out = new Set();
  for (const part of String(field || '').split(',')) {
    const m = part.match(/^(\d{1,2})(?:-(\d{1,2}))?$/);
    if (!m) return [];
    const a = +m[1], b = m[2] === undefined ? a : +m[2];
    if (a > b || b > 59) return [];
    for (let i=a;i<=b;i++) out.add(i);
  }
  return [...out].sort((a,b)=>a-b);
}
function scheduleAllows(now, date, manual) {
  if (manual) return true;
  const cron = typeof $cronexp === 'undefined' ? '' : String($cronexp).trim();
  const fields = cron.split(/\s+/);
  const list = fields.length === 5 ? minutes(fields[0]) : [];
  if (list.length < 2) return true;
  // Cron is evaluated in device local time, not Taiwan time; activity day is independent.
  const minute = new Date(now).getMinutes();
  if (!list.includes(minute)) return false;
  let p = read(PLAN);
  if (!p || p.date !== date || p.cron !== cron || !list.includes(p.minute)) {
    const remaining = list.filter(x => x >= minute);
    // Leave one opportunity for a GET retry when possible.
    const pool = remaining.length > 1 ? remaining.slice(0,-1) : remaining;
    p = {date, cron, minute:pool[Math.floor(Math.random()*pool.length)]};
    write(PLAN,p);
  }
  return minute >= p.minute;
}
function session() {
  return read(SESSION) || {cookie:$persistentStore.read('pchome.signin.cookie'), ua:$persistentStore.read('pchome.signin.ua'), capturedAt:$persistentStore.read('pchome.signin.last_capture'),source:'legacy'};
}
function http(method, endpoint, s, body) {
  return new Promise((resolve,reject) => {
    const headers = {'Accept':'application/json, text/plain, */*','Content-Type':'application/json','Origin':'https://24h.pchome.com.tw','Referer':'https://24h.pchome.com.tw/','User-Agent':s.ua,'Accept-Language':'zh-TW,zh-Hant;q=0.9','Cookie':s.cookie};
    const opts = {url:BASE+endpoint,headers,timeout:8,'auto-cookie':false,'auto-redirect':false,'full-header-mode':true};
    if (body) opts.body=JSON.stringify(body);
    $httpClient[method](opts,(err,res,data)=>{
      if (err || !res) return reject(new Error('NETWORK'));
      let json=null; try { json=JSON.parse(data); } catch (_) {}
      resolve({status:Number(res.status || res.statusCode || 0),headers:res.headers,json});
    });
  });
}
function statusOf(r) { const j=r.json; return j && typeof j==='object' ? String(j.status || j.code || '') : ''; }
function headerValues(headers,name) {
  const pairs=Array.isArray(headers) ? headers.map(h=>[h.field,h.value]) : Object.entries(headers||{});
  return pairs.filter(([k])=>String(k).toLowerCase()===name).flatMap(([,v])=>Array.isArray(v)?v:[v]).filter(v=>typeof v==='string');
}
// Update only existing cookie names, only after a successful response from the same origin,
// and only if the Set-Cookie scope covers BOTH API paths. Do not guess additional credentials.
function rotate(s,r) {
  if (r.status<200 || r.status>=300 || !r.json) return s;
  const oldParts=s.cookie.split(';').map(x=>x.trim()).filter(x=>x.indexOf('=')>0);
  const map=new Map(oldParts.map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));
  if(map.size!==oldParts.length) return s; // ambiguous duplicate names
  for(const line of headerValues(r.headers,'set-cookie')) {
    if(/,\s*[^;,=\s]+\s*=/.test(line)) continue; // combined headers ambiguous
    const parts=line.split(';').map(x=>x.trim());
    const i=parts[0].indexOf('='); if(i<1) continue;
    const n=parts[0].slice(0,i), v=parts[0].slice(i+1);
    if(!map.has(n)) continue;
    const attrs={}; for(const a of parts.slice(1)){const k=a.indexOf('=');attrs[(k<0?a:a.slice(0,k)).toLowerCase()]=k<0?'':a.slice(k+1);}
    const domain=String(attrs.domain||'ecapi.pchome.com.tw').toLowerCase().replace(/^\./,'');
    if(!['ecapi.pchome.com.tw','pchome.com.tw'].includes(domain)) continue;
    const path=attrs.path || '/fsapi/marketing/signingift/v1';
    if(!['/fsapi/marketing/signingift/v1/activity','/fsapi/marketing/signingift/v1/signin'].every(p=>p===path || p.startsWith(path.endsWith('/')?path:path+'/'))) continue;
    const expired=attrs['max-age']!==undefined ? Number(attrs['max-age'])<=0 : Number.isFinite(Date.parse(attrs.expires)) && Date.parse(attrs.expires)<=Date.now();
    if(expired || !v) map.delete(n); else map.set(n,v);
  }
  const cookie=[...map].map(([k,v])=>`${k}=${v}`).join('; ');
  if(cookie===s.cookie) return s;
  const latest=session();
  if(latest.cookie!==s.cookie || latest.ua!==s.ua) throw new Error('SESSION_CHANGED');
  const next={...s,cookie,capturedAt:new Date().toISOString(),source:'server-response'};
  write(SESSION,next); log('server cookie update saved'); return next;
}
async function main() {
  const now=Date.now(), date=dateKey(now);
  const manual=(typeof $script!=='undefined' && $script.type==='generic') || (typeof $trigger!=='undefined' && ['editor','http-api','intent','button'].includes($trigger));
  let st=read(STATE); if(!st || st.date!==date) st={date,attempts:0,phase:'ready'};
  if(['success','already','full','post_unknown','pending'].includes(st.phase)) {log('today stopped: '+st.phase); if(manual) notify('今日已停止執行',st.phase==='post_unknown'||st.phase==='pending'?'上次簽到結果不明，請在 App 確認，不會再自動送出。':st.phase);return;}
  if(!scheduleAllows(now,date,manual)) return;
  let s=session();
  if(!s.cookie || !s.ua) { if(st.phase!=='auth' || manual) notify('需要重新登入','請開啟 App 簽到頁或手動簽到一次。'); write(STATE,{...st,phase:'auth'});return; }
  if(st.phase==='auth' && st.capturedAt===s.capturedAt && !manual) return;
  if(st.phase==='rate_limited' || st.phase==='stopped') {if(manual)notify('今日已停止執行','請檢查 App 簽到狀態；不再自動重試。');return;}
  if(st.phase==='auth' && st.capturedAt!==s.capturedAt) st={date,attempts:0,phase:'ready'};
  if(st.attempts>=2 && !manual) return;
  st={...st,phase:'get',attempts:st.attempts+1,capturedAt:s.capturedAt}; write(STATE,st);
  function finish(phase,message,details={}) { write(STATE,{...st,phase}); write(RESULT,{date,time:new Date().toISOString(),result:phase,...details}); log(phase);notify(message,details.detail||''); }
  let a;
  try { a=await http('get','activity',s); } catch (_) {finish('retry_get','活動查詢暫時失敗',{detail:'未送出簽到；排程內最多再試一次。'});return;}
  if(a.status===401||a.status===403||(a.status>=300&&a.status<400)) {finish('auth','登入狀態需確認',{detail:`HTTP ${a.status}；請在 App 重新登入。`});return;}
  if(a.status===429){finish('rate_limited','伺服器限流',{detail:'HTTP 429，今日不再重試。'});return;}
  if(a.status>=500){finish('retry_get','活動查詢暫時失敗',{detail:`HTTP ${a.status}；未送出簽到。`});return;}
  if(a.status<200||a.status>=300||!a.json||!a.json.current){finish('stopped','活動資料異常',{detail:`HTTP ${a.status}；請在 App 確認。`});return;}
  const current=a.json.current;
  if(current.current_activity_status==='BUDGETS_FULL'){finish('full','今日名額已滿');return;}
  if(current.current_activity_status!=='IN_PROGRESS'){finish('stopped','活動未開放',{detail:'未送出簽到。'});return;}
  let gift;
  try {gift=giftFor(current,now);s=rotate(s,a);} catch(e){finish('stopped','活動或登入資料異常',{detail:String(e.message)});return;}
  if(!s.cookie){finish('auth','登入狀態已失效',{detail:'請開啟 App 簽到頁。'});return;}
  if(dateKey(Date.now())!==date || session().cookie!==s.cookie){finish('stopped','活動日或登入狀態已改變',{detail:'未送出簽到，請在 App 確認。'});return;}
  // Persist before sending POST; on timeout/crash, never blindly repeat a state-changing request.
  write(STATE,{...st,phase:'pending'});
  let b;
  try{b=await http('post','signin',s,{activity_id:gift.activity_id,gift_id:gift.gift_id});}catch(_){finish('post_unknown','簽到結果不明',{detail:'請求可能已送達，請在 App 確認；不再自動重送。'});return;}
  const code=statusOf(b), detail=`第 ${gift.day} 天${gift.p_coin!==undefined&&gift.p_coin!==''?'｜預定 '+gift.p_coin+' P幣':''}`;
  const meta={activity_id:gift.activity_id,gift_id:gift.gift_id,http_status:b.status,detail};
  if(b.status>=200&&b.status<300&&code.toLowerCase()==='success'){try{rotate(s,b);}catch(_){log('cookie update skipped');} finish('success','簽到成功',meta);}
  else if((b.status===400||(b.status>=200&&b.status<300))&&code==='400-004')finish('already','今日已簽到',meta);
  else if(b.status===401||b.status===403||(b.status>=300&&b.status<400))finish('auth','登入狀態需確認',{detail:`HTTP ${b.status}；請開啟 App。`});
  else if(b.status===429)finish('rate_limited','伺服器限流',{detail:'HTTP 429；不再重試。'});
  else finish('post_unknown','簽到結果需確認',{detail:`HTTP ${b.status}；請在 App 確認，不再自動重送。`});
}
(async()=>{try{await main();}catch(_){log('unexpected error; no automatic POST replay');notify('執行異常','請查看 Surge 日誌或開啟 App 確認。');}finally{$done();}})();
