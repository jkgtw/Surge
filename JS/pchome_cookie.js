/* PChome Daily Sign v20261207.01 — capture only the two sign-in endpoints. */
const SESSION = 'pchome.signin.session.v2';
function read(k) { try { return JSON.parse($persistentStore.read(k) || 'null'); } catch (_) { return null; } }
function values(h, name) {
  const pairs = Array.isArray(h) ? h.map(x => [x.field, x.value]) : Object.entries(h || {});
  return pairs.filter(([k]) => String(k).toLowerCase() === name.toLowerCase()).flatMap(([,v]) => Array.isArray(v) ? v : [v]).filter(v => typeof v === 'string' && v.trim());
}
function cookies(s) {
  return s.split(';').map(x => x.trim()).filter(x => x.indexOf('=') > 0);
}
function names(s) { return new Set(cookies(s).map(x => x.slice(0,x.indexOf('=')))); }
try {
  const req = $request;
  const match = String(req.url || '').match(/^https:\/\/ecapi\.pchome\.com\.tw\/fsapi\/marketing\/signingift\/v1\/(activity|signin)(?:\?|$)/);
  if (!match) throw new Error('unexpected endpoint');
  const endpoint = match[1];
  const cookie = cookies(values(req.headers, 'cookie').join('; ')).join('; ');
  const ua = values(req.headers, 'user-agent')[0] || '';
  const method = String(req.method || '').toUpperCase();
  if (!cookie || !ua || !/PChome[_ /-]?APP/i.test(ua)) {
    console.log('[PChome] skip: missing cookie or PChome App UA');
  } else if ((endpoint === 'signin' && method === 'POST') || (endpoint === 'activity' && method === 'GET')) {
    const old = read(SESSION);
    const prev = old && old.cookie || $persistentStore.read('pchome.signin.cookie') || '';
    const oldNames = names(prev), newNames = names(cookie);
    // Never replace a more complete sign-in session with an incomplete page cookie.
    if (endpoint === 'activity' && prev && [...oldNames].some(n => !newNames.has(n))) {
      console.log('[PChome] activity cookie incomplete; retained previous session');
    } else {
      const changed = prev !== cookie;
      const record = {cookie, ua, capturedAt: new Date().toISOString(), source: endpoint};
      if (!$persistentStore.write(JSON.stringify(record), SESSION)) throw new Error('store write failed');
      console.log(`[PChome] ${endpoint}: ${newNames.size} cookie names; ${changed ? 'updated' : 'unchanged'}`);
      if (changed || !old) $notification.post('🧧 PChome 登入狀態已擷取', `來源：${endpoint}`, 'Cookie 已儲存於 Surge 本機；不代表伺服器已驗證登入。');
    }
  }
} catch (_) { console.log('[PChome] capture failed; request unchanged'); }
finally { $done({}); }
