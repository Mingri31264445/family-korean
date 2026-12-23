// 雲端：Google 登入、白名單檢查、進度同步。遊戲本身在 index.html。
(() => {
  const LS = 'family-korean-cloud-v1';           // 這台裝置的離線備份
  const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  // 資料庫會重排 JSON 欄位順序，所以比較前先排成同樣順序
  const flat = x => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(n => [n, v[n]])) : v);
  const same = (a, b) => flat(a) === flat(b);
  const int = (x, lo, hi, d) => Number.isInteger(x) && x >= lo && x <= hi ? x : d;
  let sb, api, uid, email, timer, busy = null, again = false, on = false;
  let base = null, rev = 0, world = null, wrev = 0, wbase = null, hits = [];

  // 從雲端讀回來的資料先檢查範圍，避免壞資料讓畫面當掉
  function clean(p) {
    p = p && typeof p === 'object' ? p : {};
    const o = { ...p, name: String(p.name || '家人').slice(0, 12), w: p.w || {}, d: p.d || {}, cup: int(p.cup, 0, 1e6, 1000) };
    o.top = int(p.top, 0, 1e6, Math.max(1000, o.cup));
    for (const [k, max] of [['fr', 8], ['pl', 7], ['ht', 3], ['bg', 4]]) o[k] = int(p[k], 0, max, 0);
    if (p.av != null) o.av = int(p.av, 0, 15, 0);
    o.h = (Array.isArray(p.h) ? p.h : []).filter(e => e && Number.isFinite(e.f) && Number.isFinite(e.c)).slice(-60);
    return o;
  }

  // 兩台裝置都改過時合併：b 上次同步的版本、l 這台、r 雲端
  function merge(b, l, r) {
    const o = { ...r };
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) if (!same(l[k], b?.[k])) o[k] = l[k]; // 這台改過的欄位用這台的
    o.w = { ...r.w }; for (const k in l.w) if (!o.w[k] || (l.w[k].t || 0) > (o.w[k].t || 0)) o.w[k] = l.w[k]; // 每個字取較新的
    o.d = { ...r.d }; for (const k in l.d) o.d[k] = (r.d[k] || 0) + Math.max(0, l.d[k] - (b?.d?.[k] || 0));
    for (const k of ['cup', 'win', 'lose', 'draw']) { const d = (l[k] ?? 0) - (b?.[k] ?? (k === 'cup' ? 1000 : 0)); if (l[k] != null || r[k] != null) o[k] = Math.max(0, (r[k] ?? 0) + d); }
    o.top = Math.max(l.top || 0, r.top || 0, o.cup);
    const old = new Set((b?.h || []).map(flat));
    o.h = [...(r.h || []), ...(l.h || []).filter(e => !old.has(flat(e)))].slice(-60);
    if (l.rv && r.rv && l.rv.d === r.rv.d) o.rv = { d: l.rv.d, n: r.rv.n + Math.max(0, l.rv.n - (b?.rv?.d === l.rv.d ? b.rv.n : 0)) };
    if (l.tk && r.tk && l.tk.d === r.tk.d) o.tk = { d: l.tk.d, n: Math.max(0, r.tk.n + l.tk.n - (b?.tk?.d === l.tk.d ? b.tk.n : 0)) };
    return clean(o);
  }
  window.CloudTest = { merge, clean };

  const ok = r => { if (r.error) throw r.error; return r.data; };
  const me = () => api.db().people[0];
  const worldNow = () => ({ bots: api.db().bots, sim: api.db().sim });

  function keep() { // 離線備份
    try { localStorage.setItem(LS + ':' + uid, JSON.stringify({ base, rev, wbase, wrev, hits, people: api.db().people, ...worldNow(), snd: api.db().snd })); } catch {}
  }

  async function pull() {
    const [rows, w] = await Promise.all([sb.from('players').select('user_id,data,rev'), sb.from('world').select('data,rev').eq('id', 1).maybeSingle()]);
    ok(rows); ok(w);
    const db = api.db(), mine = rows.data.find(x => x.user_id === uid);
    if (mine && mine.rev !== rev) {
      const remote = clean(mine.data);
      db.people[0] = rev && !same(me(), base) ? merge(base, me(), remote) : remote;
      base = clone(remote); rev = mine.rev;
    }
    db.people = [db.people[0], ...rows.data.filter(x => x.user_id !== uid).sort((a, b) => a.user_id < b.user_id ? -1 : 1).map(x => clean(x.data))];
    db.cur = 0;
    if (w.data && w.data.rev !== wrev) takeWorld(w.data);
    return !!mine;
  }

  function takeWorld(w) { // 用雲端的電腦玩家，再補上這台還沒上傳的對戰結果
    const db = api.db(); db.bots = clone(w.data.bots); db.sim = w.data.sim; wbase = clone(w.data); wrev = w.rev;
    for (const [i, d] of hits) if (db.bots[i]) db.bots[i].cup = Math.max(0, db.bots[i].cup + d);
  }

  async function push() {
    for (let n = 0; n < 4; n++) {
      let clash = false;
      if (!rev || !same(me(), base)) {
        const data = clone(me());
        if (!rev) { ok(await sb.from('players').upsert({ user_id: uid, data, rev: 1 }, { onConflict: 'user_id', ignoreDuplicates: true })); const r = ok(await sb.from('players').select('data,rev').eq('user_id', uid).single()); if (same(r.data, data)) { base = data; rev = r.rev; } else clash = true; }
        else { const r = ok(await sb.from('players').update({ data, rev: rev + 1 }).eq('user_id', uid).eq('rev', rev).select('rev')); if (r.length) { base = data; rev++; } else clash = true; }
      }
      if (!wrev || !same(worldNow(), wbase)) {
        const data = clone(worldNow()), sent = hits.length;
        if (!wrev) { ok(await sb.from('world').upsert({ id: 1, data, rev: 1 }, { onConflict: 'id', ignoreDuplicates: true })); takeWorld(ok(await sb.from('world').select('data,rev').eq('id', 1).single())); hits = hits.slice(sent); }
        else { const r = ok(await sb.from('world').update({ data, rev: wrev + 1 }).eq('id', 1).eq('rev', wrev).select('rev')); if (r.length) { wbase = data; wrev++; hits = hits.slice(sent); } else clash = true; }
      }
      if (!clash) break;
      await pull(); // 別台先存了：抓回來合併再試一次
    }
  }

  function sync(first) {
    if (busy) { again = true; return busy; }
    clearTimeout(timer);
    busy = (async () => {
      try { const was = first || flat([api.db().people, worldNow()]); if (!first) await push(); await pull(); state('已同步'); if (!first && was !== flat([api.db().people, worldNow()])) api.refresh(); }
      catch (e) { console.warn('sync', e); state(navigator.onLine === false ? '目前離線，連線後會自動同步' : '同步失敗，稍後會再試一次'); timer = setTimeout(sync, 30000); if (first) throw e; }
      finally { keep(); busy = null; if (again) { again = false; timer = setTimeout(sync, 1500); } }
    })();
    return busy;
  }
  const state = t => { const e = document.getElementById('sync'); if (e) e.textContent = t; };

  // ---------- 登入畫面 ----------
  function gate(html) {
    const g = document.getElementById('gate'); g.innerHTML = html; g.hidden = !html;
    document.body.classList.toggle('gated', !!html);
  }
  const box = (title, text, btn) => gate(`<div><svg viewBox="456 187 114 113" class="mate" aria-hidden="true">${api.bird()}</svg><h2>${title}</h2><p id="gt"></p>${btn}</div>`) || (document.getElementById('gt').textContent = text);

  function login(note) {
    box('家庭韓語教室', note || '用 Google 帳號登入，換手機進度也不會不見。', '<button class="go one" id="gin">用 Google 登入</button>');
    document.getElementById('gin').onclick = async () => {
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
      if (error) login('登入沒有成功：' + error.message);
    };
  }
  async function logout() {
    if (busy) await busy;
    if (!same(me(), base)) { try { await push(); } catch { state('還有進度沒上傳，連上網路後再登出'); return; } }
    try { localStorage.removeItem(LS + ':' + uid); } catch {}
    await sb.auth.signOut({ scope: 'local' }); location.reload();
  }

  async function boot(a) {
    api = a;
    if (!window.SUPABASE_URL || /YOUR-PROJECT/.test(SUPABASE_URL)) return box('還沒設定完成', '請先在 config.js 填入 Supabase 的網址和 publishable key。', '');
    sb = (window.makeClient || supabase.createClient)(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } });
    box('家庭韓語教室', '載入中…', '');
    const bad = new URLSearchParams(location.search).get('error_description');
    const { data: { session } } = await sb.auth.getSession();
    if (location.search) history.replaceState(null, '', location.pathname);
    if (!session) return login(bad ? '登入沒有成功，請再試一次。' : '');
    uid = session.user.id; email = session.user.email;

    let cached = null; try { cached = JSON.parse(localStorage.getItem(LS + ':' + uid)); } catch {}
    const db = api.db();
    if (cached?.people?.length) { ({ base, rev, wbase, wrev } = cached); hits = cached.hits || []; Object.assign(db, { people: cached.people, bots: cached.bots, sim: cached.sim, snd: cached.snd, cur: 0 }); }
    else { db.people = [clean({ name: session.user.user_metadata?.given_name || session.user.user_metadata?.name || '我' })]; db.cur = 0; delete db.sim; }
    try {
      const allowed = ok(await sb.rpc('is_member'));
      if (!allowed) { box('還沒加入家人名單', `${email} 還不在名單上，請管理的人把這個信箱加進白名單。`, '<button class="one" id="gout">換一個帳號</button>'); document.getElementById('gout').onclick = async () => { await sb.auth.signOut({ scope: 'local' }); location.reload(); }; return; }
      await sync(true);
    } catch (e) {
      if (!cached?.people?.length) { box('連不上伺服器', '請檢查網路，再重新整理一次。', '<button class="go one" id="gre">重新整理</button>'); document.getElementById('gre').onclick = () => location.reload(); return; }
    }
    on = true; gate(''); api.start();
    document.getElementById('acct').textContent = email;
    document.getElementById('out').onclick = logout;
    sync();
    addEventListener('online', () => sync());
    document.addEventListener('visibilitychange', () => document.hidden ? (keep(), sync()) : sync());
    setInterval(() => { if (!document.hidden) sync(); }, 60000);
  }

  window.Cloud = {
    boot,
    touch() { if (!on) return; keep(); clearTimeout(timer); timer = setTimeout(sync, 1500); },
    foe(i, d) { hits.push([i, d]); },
  };
})();
