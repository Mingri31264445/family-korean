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
    const o = { ...p, name: String(p.name || '挑戰者').slice(0, 12), w: p.w || {}, d: p.d || {}, cup: int(p.cup, 0, 1e6, 1000) };
    o.top = int(p.top, 0, 1e6, Math.max(1000, o.cup));
    for (const [k, max] of [['fr', 12], ['pl', 7], ['ht', 3], ['bg', 4]]) o[k] = int(p[k], 0, max, 0);
    if (p.av != null) o.av = int(p.av, 0, 15, 0);
    if (p.gift != null) o.gift = int(p.gift, 0, 4, 0);
    if (p.lvl != null) o.lvl = int(p.lvl, 0, 16, 0);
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

  // ---------- 安裝教學 ----------
  const ua = navigator.userAgent, inApp = /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger/i.test(ua);
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let ask = null; // Android 可以直接跳出安裝視窗
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; if (document.getElementById('steps')) guide(guide.back); });
  addEventListener('appinstalled', () => { ask = null; if (document.getElementById('steps')) box('裝好了！', '到手機桌面找到 Kkami，從那裡打開就可以登入。', ''); });
  const ICON = {
    share: '<svg viewBox="0 0 32 32"><path d="M16 20V4M10 9l6-6 6 6M9 13H6v16h20V13h-3" fill="none" stroke="#2f6fd6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    add: '<svg viewBox="0 0 32 32"><rect x="4" y="4" width="24" height="24" rx="6" fill="none" stroke="#3b2a1e" stroke-width="2.6"/><path d="M16 10v12M10 16h12" stroke="#3b2a1e" stroke-width="2.6" stroke-linecap="round"/></svg>',
    more: '<svg viewBox="0 0 32 32"><g fill="#3b2a1e"><circle cx="16" cy="6" r="3"/><circle cx="16" cy="16" r="3"/><circle cx="16" cy="26" r="3"/></g></svg>',
    app: '<img src="icons/180.png" alt="">',
  };
  function guide(back) {
    guide.back = back;
    const steps = ios ? [['share', '按「分享」', '在瀏覽器下方或網址列旁。沒看到的話，先按「⋯」'], ['add', '選「加入主畫面」', '要往下滑一點，再按右上角「加入」'], ['app', '從桌面打開 Kkami', '裝好後再登入，之後就不用重新登入']]
      : ask ? [['app', '安裝 Kkami', '按下面的按鈕，再按「安裝」'], ['app', '從桌面打開', '裝好後再登入就可以了']]
      : [['more', '按右上角的「⋮」', '瀏覽器的選單'], ['add', '選「加到主畫面」或「安裝應用程式」', '再按一次確認'], ['app', '從桌面打開 Kkami', '裝好後再登入就可以了']];
    gate(`<div><svg viewBox="456 187 114 113" class="mate" aria-hidden="true">${api.bird()}</svg><h2>先把 Kkami 放到桌面</h2><p>像一般 App 一樣打開，也比較好找。</p><ol id="steps">${steps.map(([i, t, d], n) => `<li><i>${ICON[i]}</i><div><b>${n + 1}. ${t}</b><br><span class="mute">${d}</span></div></li>`).join('')}</ol>${ask ? '<button class="go one" id="ginst">安裝 Kkami</button>' : ''}<button class="one" id="gskip">${back ? '返回' : '先不用，直接登入'}</button></div>`);
    if (ask) document.getElementById('ginst').onclick = () => { const a = ask; ask = null; a.prompt(); a.userChoice.then(c => { if (c.outcome !== 'accepted') guide(back); }); };
    document.getElementById('gskip').onclick = () => { try { localStorage.setItem('kkami-guide', '1'); } catch {} back ? back() : login(); };
  }
  function outside() { // LINE、FB 等 App 內建瀏覽器不能用 Google 登入
    const url = location.origin + location.pathname;
    box('請用瀏覽器打開', `這個 App 裡面不能用 Google 登入。請複製網址，貼到${ios ? ' Safari ' : ' Chrome '}打開。`, '<button class="go one" id="gcopy">複製網址</button>');
    document.getElementById('gcopy').onclick = async e => { try { await navigator.clipboard.writeText(url); e.target.textContent = '已複製，去瀏覽器貼上'; } catch { document.getElementById('gt').textContent = url; } };
  }

  function login(note) {
    box('Kkami', note || '用 Google 帳號登入，換手機進度也不會不見。', '<button class="go one" id="gin">用 Google 登入</button><p style="margin-top:18px;font-size:15px"><a href="privacy.html" style="color:var(--mute)">隱私權說明</a></p>');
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
    if (inApp && !installed()) {
      if (/\bLine\//i.test(ua) && !/openExternalBrowser/.test(location.search)) location.replace(location.pathname + '?openExternalBrowser=1'); // LINE 看到這個參數會自動改用 Safari 或 Chrome 打開
      return outside();
    }
    if (!window.SUPABASE_URL || /YOUR-PROJECT/.test(SUPABASE_URL)) return box('還沒設定完成', '請先在 config.js 填入 Supabase 的網址和 publishable key。', '');
    sb = (window.makeClient || supabase.createClient)(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } });
    box('Kkami', '載入中…', '');
    const bad = new URLSearchParams(location.search).get('error_description');
    const { data: { session } } = await sb.auth.getSession();
    if (location.search) history.replaceState(null, '', location.pathname);
    if (!session) {
      let seen = false; try { seen = !!localStorage.getItem('kkami-guide'); } catch {}
      return bad ? login('登入沒有成功，請再試一次。') : (ios || android) && !installed() && !seen ? guide() : login();
    }
    uid = session.user.id; email = session.user.email;

    let cached = null; try { cached = JSON.parse(localStorage.getItem(LS + ':' + uid)); } catch {}
    const db = api.db();
    if (cached?.people?.length) { ({ base, rev, wbase, wrev } = cached); hits = cached.hits || []; Object.assign(db, { people: cached.people, bots: cached.bots, sim: cached.sim, snd: cached.snd, cur: 0 }); }
    else { db.people = [clean({ name: session.user.user_metadata?.given_name || session.user.user_metadata?.name || '我' })]; db.cur = 0; delete db.sim; }
    try {
      const allowed = ok(await sb.rpc('is_member')) || (await sb.rpc('join_kkami')).data === true; // 開放期間會自動加入
      if (!allowed) { box('這個帳號還沒開通', `請把 ${email} 傳給邀請你的人，開通後就能加入挑戰。`, '<button class="one" id="gout">換一個帳號</button>'); document.getElementById('gout').onclick = async () => { await sb.auth.signOut({ scope: 'local' }); location.reload(); }; return; }
      await sync(true);
    } catch (e) {
      if (!cached?.people?.length) { box('連不上伺服器', '請檢查網路，再重新整理一次。', '<button class="go one" id="gre">重新整理</button>'); document.getElementById('gre').onclick = () => location.reload(); return; }
    }
    on = true; gate(''); api.start();
    document.getElementById('acct').textContent = email;
    document.getElementById('out').onclick = logout;
    const put = document.getElementById('put'); put.hidden = !(ios || android) || installed();
    put.onclick = () => { document.getElementById('opt').close(); guide(() => gate('')); };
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
