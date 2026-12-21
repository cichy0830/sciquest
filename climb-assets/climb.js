(function () {
'use strict';
/* 題庫：可以同時放好幾個單元，老師在控制台「開始前設定」選這一次要玩哪一個 */
var UNITS = (window.UNITS && window.UNITS.length) ? window.UNITS : [window.UNIT];
var U = UNITS[0], E = ENGINE, Q = QLIB;
var GCOL = ['#e74c3c', '#f39c12', '#27ae60', '#2980b9', '#8e44ad', '#16a085', '#d35400', '#7f8c8d'];
var STEPN = ['找已知', '找求什麼', '選關係', '作答'];
var P = {}, S = { state: null, roster: [], off: 0, err: '' }, TIMERS = [];
function every(fn, ms) { TIMERS.push(setInterval(fn, ms)); }
function $(s, r) { return (r || document).querySelector(s); }
function h(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function now() { return DEMO ? demoClock() : Date.now() + S.off; }
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
function gcol(g) { var n = parseInt(g, 10); return isNaN(n) ? '#95a5a6' : GCOL[(n - 1) % GCOL.length]; }
function mmss(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
function rmap() { return E.rosterMap(S.roster); }
function nm(r) { if (!r) return '?'; var p = S.state && S.state.players[r.seat]; return r.seat + '號' + (p && p.nick ? ' ' + p.nick : ''); }
function lab(r) { var p = S.state && S.state.players[r.seat]; return p && p.nick ? p.nick : r.seat + '號'; }
function unitById(id) { for (var i = 0; i < UNITS.length; i++) if (UNITS[i].id === id) return UNITS[i]; return UNITS[0]; }
/* 依老師選的題庫切換；換了題庫，學生目前這一題要重新產生 */
function syncUnit() {
  var id = S.state && S.state.game && S.state.game.unit, nu = unitById(id);
  if (nu !== U) { U = nu; L = null; }
}

/* ================= 連線 ================= */
var MODE_GAS = !!CONFIG.gas, DEMO = false;
function api(req) {
  req.cls = P.cls;
  if (MODE_GAS) return new Promise(function (ok, no) { google.script.run.withSuccessHandler(function (t) { ok(JSON.parse(t)); }).withFailureHandler(no).api(JSON.stringify(req)); });
  if (CONFIG.api && !DEMO) return fetch(CONFIG.api + '?q=' + encodeURIComponent(JSON.stringify(req))).then(function (r) { return r.json(); });
  return Promise.resolve(demoApi(req));
}
function load(withRoster) {
  return api({ op: 'get', roster: withRoster ? 1 : 0 }).then(took).catch(function (e) { S.err = '連線失敗：' + (e && e.message || e); });
}
function act(a, pin) {
  return api({ op: 'act', act: a, pin: pin }).then(function (r) { took(r); if (r.err) toast(r.err, 'bad'); return r; })
    .catch(function (e) { toast('連線失敗，請再按一次', 'bad'); throw e; });
}
function took(r) {
  if (!r) return;
  if (r.now) S.off = r.now - Date.now();
  if (r.state) { S.state = r.state; syncUnit(); }
  if (r.roster) S.roster = r.roster;
  S.err = r.err && !r.state ? r.err : '';
}

/* ---- 試玩模式：不用後端，同一台電腦的分頁共用資料，可加入機器人 ---- */
var DEMO_ROSTER = (function () {
  var r = [], seat = 1, roles = ['顧問', '組長', '組員', '組員', '組員'];
  for (var g = 1; g <= 5; g++) for (var j = 0; j < 5; j++) { r.push({ seat: String(seat), group: String(g), role: roles[j] }); seat++; }
  return r;
})();
function demoClk() { var c = null; try { c = JSON.parse(store('climb_demo_clock_' + P.cls) || 'null'); } catch (e) { } if (!c || !c.r) { c = { r: Date.now(), g: Date.now(), sp: parseFloat(P.speed) || 1 }; store('climb_demo_clock_' + P.cls, JSON.stringify(c)); } return c; }
function demoClock() { var c = demoClk(); return c.g + (Date.now() - c.r) * c.sp; }
function demoSpeed(sp) { var t = demoClock(); store('climb_demo_clock_' + P.cls, JSON.stringify({ r: Date.now(), g: t, sp: sp })); }
function demoApi(req) {
  var key = 'climb_demo_' + P.cls, raw = store(key), st = raw ? JSON.parse(raw) : null, t0 = st && st.v >= 3 || (st = E.newState({})), t = demoClock(), out = { now: t };
  if (req.op === 'act') {
    var r = E.apply(st, DEMO_ROSTER, req.act, t);
    if (req.act.type === 'reset') store('climb_demo_clock_' + P.cls, null);
    if (!r.ok) out.err = r.err;
    if (req.act.type === 'join' && req.act.human) { var hs = JSON.parse(store('climb_demo_humans_' + P.cls) || '{}'); hs[req.act.seat] = 1; store('climb_demo_humans_' + P.cls, JSON.stringify(hs)); }
    if (req.act.type === 'reset') store('climb_demo_humans_' + P.cls, null);
    store(key, JSON.stringify(st));
  }
  out.state = st; if (req.roster) out.roster = DEMO_ROSTER;
  out.now = t; S.off = 0;
  return out;
}
/* 機器人：在老師端或戰況頁加上 &bots=1 */
/* 機器人：在老師端或戰況頁打開試玩工具列的「機器人」 */
var BOT = {};
function botTick() {
  var st = S.state; if (!st) return;
  var t = now(), ph = E.phase(st.game, t); if (ph !== 'running') return;
  var humans = JSON.parse(store('climb_demo_humans_' + P.cls) || '{}');
  DEMO_ROSTER.forEach(function (r) {
    var s = r.seat, p = st.players[s];
    if (humans[s]) return;
    if (!p) { demoApi({ op: 'act', act: { type: 'join', seat: s, av: AVATARS[(+s * 7) % AVATARS.length], nick: (+s % 3 === 0) ? ['登山王', '小狐狸', '阿熱', '溫度計', '卡路里', '熱平衡', '火山', '冰山'][(+s) % 8] : undefined } }); return; }
    var b = BOT[s] || (BOT[s] = { next: t + 4000 + Math.random() * 20000, skill: .55 + ((+s * 37) % 40) / 100 });
    if (t < b.next) return;
    b.next = t + 12000 + Math.random() * 30000 / b.skill;
    var inst = Q.at(U, p.q, s);
    if (Math.random() > b.skill) { demoApi({ op: 'act', act: { type: 'step', seat: s, q: p.q, step: Math.floor(Math.random() * 4), wrong: true, stage: 'ans', qid: inst.q.id, opt: inst.q.kind === 'concept' ? (inst.q.ans + 1) % inst.q.opts.length : null, note: '選錯了' } }); if (E.zone(st.game, p.pos) > 0) demoApi({ op: 'act', act: { type: 'slip', seat: s, q: p.q } }); return; }
    var a = { type: 'correct', seat: s, q: p.q, qid: inst.q.id, target: null };
    if (p.side === 'yokai') a.mode = Math.random() < .5 ? 'bite' : 'attack';
    else if (p.side === 'onmyoji' && Math.random() < .35) a.mode = 'repel';
    else {
      var w = E.water(st.game, E.elapsed(st.game, t)), tg = E.targetsFor(st, DEMO_ROSTER, s), best = null;
      tg.forEach(function (x) { var pp = st.players[x] || { pos: 0 }; var danger = w - pp.pos; if (x === s) danger -= 0.6; if (!best || danger > best.d) best = { s: x, d: danger }; });
      a.target = best ? best.s : null;
    }
    demoApi({ op: 'act', act: a });
  });
}

/* ================= 圖片素材 ================= */
/* 放在 sciquest 的 climb-assets/ 資料夾；缺少的圖會用程式畫的替代圖 */
var ASSET_BASE = CONFIG.assets || 'https://cichy0830.github.io/sciquest/climb-assets/';
var ASSET_FILES = { bg: 'bg.jpg', mini: 'bg-mini.jpg', torii: 'torii.png', yokai1: 'yokai1.png', yokai2: 'yokai2.png', yokai3: 'yokai3.png', yokai4: 'yokai4.png', onmyoji: 'onmyoji.png', av1: 'av1.png', av2: 'av2.png', av3: 'av3.png', av4: 'av4.png', av5: 'av5.png', av6: 'av6.png', av7: 'av7.png', av8: 'av8.png', av9: 'av9.png' };
var AVATARS = ['av1', 'av2', 'av3', 'av4', 'av5', 'av6', 'av7', 'av8', 'av9'];
var ASSET = {}, ASSET_RATIO = {};
(function () {
  Object.keys(ASSET_FILES).forEach(function (k) {
    var im = new Image();
    im.onload = function () { ASSET[k] = ASSET_BASE + ASSET_FILES[k]; ASSET_RATIO[k] = im.naturalHeight / im.naturalWidth; [].forEach.call(document.querySelectorAll('svg.map'), function (s) { s._built = null; }); };
    im.src = ASSET_BASE + ASSET_FILES[k];
  });
})();
function yokaiImgs() { return ['yokai1', 'yokai2', 'yokai3', 'yokai4'].filter(function (k) { return ASSET[k]; }); }

/* ================= 表參道地圖（16:9，座標對應背景圖 1672×941） ================= */
var MAP = { W: 1672, H: 941,
  path: [[1450,850],[1100,848],[750,845],[450,830],[280,800],[250,775],[330,745],[550,690],[850,640],[1150,600],[1320,565],[1300,545],[1150,525],[850,495],[600,478],[430,465],[440,448],[650,438],[950,420],[1160,392],[1170,378],[1050,365],[850,350],[700,335],[640,318],[700,300],[900,285],[1080,265],[1130,248],[1050,235],[900,218],[760,198],[725,180],[780,165],[850,152]] };
(function () { var L = [0], P0 = MAP.path; for (var i = 1; i < P0.length; i++) L.push(L[i - 1] + Math.hypot(P0[i][0] - P0[i - 1][0], P0[i][1] - P0[i - 1][1])); MAP.len = L; })();
/* 參道上第 p 座鳥居（可以是小數）的位置；0 = 參道入口，summit = 神社 */
function posXY(p, summit) {
  var f = Math.max(0, Math.min(1, p / summit)), L = MAP.len, t = f * L[L.length - 1], P0 = MAP.path;
  for (var i = 1; i < P0.length; i++) if (L[i] >= t) { var u = (t - L[i - 1]) / ((L[i] - L[i - 1]) || 1); return [P0[i - 1][0] + u * (P0[i][0] - P0[i - 1][0]), P0[i - 1][1] + u * (P0[i][1] - P0[i - 1][1])]; }
  return P0[P0.length - 1].slice();
}
/* 透視：越下面（越近）畫越大 */
function sc(y) { return 0.42 + 0.58 * (y / MAP.H); }
function groupsOf(roster) { var gs = []; roster.forEach(function (r) { if (r.group && gs.indexOf(String(r.group)) < 0 && !(E.isAngel(r) && r.role === '自由顧問')) gs.push(String(r.group)); }); gs.sort(function (a, b) { return (+a) - (+b); }); return gs; }
function figure(col, label, big) {
  return '<line x1="0" y1="-14" x2="0" y2="-2" stroke="' + col + '" stroke-width="4" stroke-linecap="round"/>' +
    '<line x1="0" y1="-2" x2="-5" y2="6" stroke="' + col + '" stroke-width="3" stroke-linecap="round"/><line x1="0" y1="-2" x2="5" y2="6" stroke="' + col + '" stroke-width="3" stroke-linecap="round"/>' +
    '<line x1="-6" y1="-11" x2="6" y2="-15" stroke="' + col + '" stroke-width="3" stroke-linecap="round"/>' +
    '<circle class="head" cy="-21" r="7" fill="' + col + '" stroke="#fff" stroke-width="2"/>' +
    (label ? '<text y="22" text-anchor="middle" font-size="' + (big ? 15 : 13) + '" font-weight="700" fill="#fff" stroke="#1d2433" stroke-width="3" paint-order="stroke">' + h(label) + '</text>' : '');
}
function toriiSvg(x, y, s, n, dim) {
  var w = 118 * s, hh = w * (ASSET_RATIO.torii || 0.65);
  var o = dim ? ' opacity=".45" style="filter:grayscale(.6) brightness(.7)"' : '';
  var img = ASSET.torii ? '<image href="' + ASSET.torii + '" x="' + (x - w / 2).toFixed(1) + '" y="' + (y - hh * .97).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hh.toFixed(1) + '"' + o + '/>' :
    '<g transform="translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ') scale(' + (s * 1.1).toFixed(2) + ')"' + o + '><rect x="-26" y="-50" width="52" height="6" rx="2" fill="#333"/><rect x="-23" y="-44" width="46" height="5" fill="#d6452b"/><rect x="-20" y="-34" width="40" height="4" fill="#d6452b"/><rect x="-17" y="-44" width="5" height="44" fill="#d6452b"/><rect x="12" y="-44" width="5" height="44" fill="#d6452b"/></g>';
  return img + '<text x="' + x.toFixed(1) + '" y="' + (y - hh * .97 - 3).toFixed(1) + '" text-anchor="middle" font-size="' + (11 * s + 4).toFixed(1) + '" font-weight="800" fill="#fff4c2" stroke="#3a1c10" stroke-width="2.5" paint-order="stroke">' + n + '</text>';
}
function pathD(from, to, summit) {
  var d = '', steps = Math.max(2, Math.ceil((to - from) * 6));
  for (var i = 0; i <= steps; i++) { var q = posXY(from + (to - from) * i / steps, summit); d += (i ? ' L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }
  return d;
}
function buildMap(svg, opt) {
  var st = S.state, summit = st.game.summit, x = '';
  x += '<defs><filter id="fogblur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter>' +
    '<radialGradient id="glow"><stop offset="0" stop-color="#b56cff" stop-opacity=".75"/><stop offset="1" stop-color="#5b1a9a" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c3a78"/><stop offset=".6" stop-color="#7a5aa6"/><stop offset="1" stop-color="#2d2246"/></linearGradient></defs>';
  if (ASSET.bg && !opt.mini) x += '<image href="' + ASSET.bg + '" x="0" y="0" width="' + MAP.W + '" height="' + MAP.H + '" preserveAspectRatio="none"/>';
  else if (ASSET.mini && opt.mini) x += '<image href="' + ASSET.mini + '" x="0" y="0" width="' + MAP.W + '" height="' + MAP.H + '" preserveAspectRatio="none"/>';
  else x += '<rect width="' + MAP.W + '" height="' + MAP.H + '" fill="url(#sky)"/><path d="' + pathD(0, summit, summit) + '" stroke="#e9dcc0" stroke-width="34" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>';
  x += '<g id="fog"></g>';
  if (!opt.mini) { x += '<g id="torii"></g>'; }
  x += '<g id="pls"></g><g id="yk"></g><g id="om"></g><g id="fx"></g>';
  svg.setAttribute('viewBox', '0 0 ' + MAP.W + ' ' + MAP.H); svg.innerHTML = x;
  svg._built = { summit: summit }; svg._toriiKey = '';
}
/* 畫一次地圖；opt: {me, hiGroup, mini, big, labels} */
function drawMap(svg, opt) {
  var st = S.state; if (!st) return;
  if (!svg._built || svg._built.summit !== st.game.summit) buildMap(svg, opt);
  var summit = st.game.summit, t = now(), w = E.water(st.game, E.elapsed(st.game, t)), running = E.phase(st.game, t) !== 'idle';
  /* 鬼怪霧：從參道入口一路蓋到追擊線 */
  var fog = '';
  if (w > 0.02) {
    var fp = posXY(w, summit), fs = sc(fp[1]);
    fog = '<path d="' + pathD(0, w, summit) + '" stroke="#4a136e" stroke-opacity=".55" stroke-width="' + (opt.mini ? 70 : 64) + '" fill="none" stroke-linecap="round" stroke-linejoin="round" filter="url(#fogblur)"/>' +
      '<ellipse cx="' + fp[0].toFixed(1) + '" cy="' + fp[1].toFixed(1) + '" rx="' + (90 * fs).toFixed(1) + '" ry="' + (55 * fs).toFixed(1) + '" fill="url(#glow)"/>';
  }
  $('#fog', svg).innerHTML = fog;
  /* 鳥居：被鬼怪越過的變暗 */
  var tg = $('#torii', svg);
  if (tg) {
    var key = summit + '|' + Math.floor(w) + '|' + !!ASSET.torii;
    if (svg._toriiKey !== key) {
      var tx = '';
      for (var k = summit; k >= 1; k--) { var q = posXY(k, summit); tx += toriiSvg(q[0], q[1], sc(q[1]), k === summit ? '⛩' : k, k <= w); }
      tg.innerHTML = tx; svg._toriiKey = key;
    }
  }
  /* 學生 */
  var by = {}, seen = {}, pls = $('#pls', svg);
  S.roster.forEach(function (r) { if (E.isAngel(r)) return; var p = st.players[r.seat]; if (!p || !p.in) return; (by[p.pos] = by[p.pos] || []).push(r); });
  Object.keys(by).forEach(function (pos) {
    var arr = by[pos], q = posXY(+pos, summit), s = sc(q[1]), n = arr.length, top = +pos >= summit;
    arr.forEach(function (r, i) {
      var p = st.players[r.seat], me = opt.me === r.seat, hi = opt.hiGroup && String(opt.hiGroup) === String(r.group);
      var dx, dy = 0;
      if (top) { var row = Math.floor(i / 9), inRow = Math.min(9, n - row * 9); dx = (i % 9 - (inRow - 1) / 2) * 20; dy = -18 - row * 26; }
      var X, Y;
      if (top) { X = q[0] + dx; Y = q[1] + dy + 4; }
      else {
        /* 同一座鳥居的人沿著參道前後排開，不擠成一團 */
        var gap = (opt.mini ? 10 : opt.zoomed ? 30 : 24) * s / (MAP.len[MAP.len.length - 1] / summit), off = (i - (n - 1) / 2) * gap;
        if (Math.abs(off) > 0.46) off = 0.46 * Math.sign(off) * (0.6 + 0.4 * Math.abs(i - (n - 1) / 2) / Math.max(1, (n - 1) / 2));
        var qq = posXY(Math.max(0, Math.min(summit, +pos + off)), summit); X = qq[0]; Y = qq[1] + 4 + (i % 2 ? -5 : 0) * s;
      }
      var k = opt.mini ? 1.6 : (opt.big ? 1.45 : 0.95) * s * 1.5;
      var id = 'pl' + r.seat, el = svg.querySelector('#' + id);
      if (!el) { el = document.createElementNS('http://www.w3.org/2000/svg', 'g'); el.id = id; el.setAttribute('class', 'pl'); pls.appendChild(el); el._pos = p.pos; }
      var caught = running && w > p.pos, lb = opt.mini ? '' : (opt.zoomed && !me && !hi ? '' : lab(r));
      var av = p.av && ASSET[p.av] ? p.av : '';
      var keyp = lb + '|' + me + '|' + caught + '|' + !!opt.mini + '|' + av;
      if (el._key !== keyp) {
        var avH = 40 * (ASSET_RATIO[av] || 1.15);
        el.innerHTML = opt.mini ? '<circle r="' + (me ? 16 : 9) + '" fill="' + (me ? '#fff36b' : gcol(r.group)) + '" stroke="' + (me ? '#d64535' : '#fff') + '" stroke-width="' + (me ? 6 : 3) + '"/>' :
          av ? ((me ? '<ellipse cy="-16" rx="26" ry="30" fill="#fff36b" opacity=".6"/>' : '') +
            '<ellipse cy="2" rx="17" ry="5.5" fill="' + gcol(r.group) + '" stroke="#fff" stroke-width="1.5"/>' +
            '<image href="' + ASSET[av] + '" x="-20" y="' + (2 - avH).toFixed(1) + '" width="40" height="' + avH.toFixed(1) + '"' + (caught ? ' opacity=".6" style="filter:grayscale(.6)"' : '') + '/>' +
            (caught ? '<ellipse cy="-14" rx="22" ry="24" fill="#7b2cbf" opacity=".38"/>' : '') +
            (lb ? '<text y="18" text-anchor="middle" font-size="' + (opt.big ? 14 : 12) + '" font-weight="700" fill="#fff" stroke="' + gcol(r.group) + '" stroke-width="3.5" paint-order="stroke">' + h(lb) + '</text>' : '')) :
          (me ? '<circle cy="-8" r="21" fill="#fff36b" opacity=".75"/>' : '') + (caught ? '<circle cy="-10" r="20" fill="#7b2cbf" opacity=".45"/>' : '') + figure(caught ? '#8e6aa8' : gcol(r.group), lb, opt.big);
        el._key = keyp;
      }
      el.style.transform = 'translate(' + X.toFixed(1) + 'px,' + Y.toFixed(1) + 'px) scale(' + k.toFixed(2) + ')';
      el.style.opacity = opt.hiGroup && !hi && !me ? .45 : 1;
      if (opt.mini && !me && opt.hiGroup && !hi) el.style.opacity = .3;
      if (el._pos != null && p.pos > el._pos) { el.classList.remove('flash'); void el.getBBox(); el.classList.add('flash'); }
      el._pos = p.pos; seen[id] = 1;
    });
  });
  [].forEach.call(pls.children, function (c) { if (!seen[c.id]) c.remove(); });
  /* 鬼怪（顧問中的鬼怪陣營）在追擊線前緣 */
  var yk = '', ys = [], om = [];
  S.roster.forEach(function (r) { var p = st.players[r.seat]; if (!p || !p.in || !E.isAngel(r)) return; if (p.side === 'yokai') ys.push(r); else if (p.side === 'onmyoji') om.push(r); });
  if (running && !ys.length) ys = [null];
  var imgs = yokaiImgs(), bob = (t / 400);
  if (running && !opt.mini) ys.forEach(function (r, i) {
    var q = posXY(Math.max(0, w - 0.25 - 0.35 * (i % 3)), summit), s = sc(q[1]), sz = (opt.big ? 96 : 64) * s, X = q[0] + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * 34 * s), Y = q[1] - 10 * s + Math.sin(bob + i) * 4;
    yk += imgs.length ? '<image href="' + ASSET[imgs[i % imgs.length]] + '" x="' + (X - sz / 2).toFixed(1) + '" y="' + (Y - sz).toFixed(1) + '" width="' + sz.toFixed(1) + '" height="' + (sz * (ASSET_RATIO[imgs[i % imgs.length]] || 1)).toFixed(1) + '"/>' :
      '<text x="' + X.toFixed(1) + '" y="' + Y.toFixed(1) + '" font-size="' + (sz * .8).toFixed(1) + '" text-anchor="middle">👹</text>';
    if (r) yk += '<text x="' + X.toFixed(1) + '" y="' + (Y + 12 * s).toFixed(1) + '" text-anchor="middle" font-size="' + (13 * s + 3).toFixed(1) + '" font-weight="700" fill="#ffd6f5" stroke="#2a0a3a" stroke-width="3" paint-order="stroke">' + h(lab(r)) + '</text>';
  });
  $('#yk', svg).innerHTML = yk;
  /* 陰陽師守在神社前 */
  var ox = '';
  if (running && !opt.mini) om.forEach(function (r, i) {
    var q = posXY(summit, summit), X = q[0] - 150 + (i % 2 ? 300 : 0) + (i % 2 ? 1 : -1) * Math.floor(i / 2) * 42, Y = q[1] + 20 + Math.floor(i / 2) * 6, sz = 46;
    ox += ASSET.onmyoji ? '<image href="' + ASSET.onmyoji + '" x="' + (X - sz / 2) + '" y="' + (Y - sz) + '" width="' + sz + '" height="' + (sz * (ASSET_RATIO.onmyoji || 1)).toFixed(1) + '"/>' : '<text x="' + X + '" y="' + Y + '" font-size="34" text-anchor="middle">🧙</text>';
    ox += '<text x="' + X + '" y="' + (Y + 14) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" stroke="#123" stroke-width="3" paint-order="stroke">' + h(lab(r)) + '</text>';
  });
  $('#om', svg).innerHTML = ox;
}
/* 學生畫面的鏡頭：放大跟著自己 */
function camTo(svg, p, summit, zoom) {
  var q = posXY(p, summit), vw = MAP.W / zoom, vh = MAP.H / zoom;
  var tx = Math.max(0, Math.min(MAP.W - vw, q[0] - vw / 2)), ty = Math.max(0, Math.min(MAP.H - vh, q[1] - vh * 0.58));
  var c = svg._cam || (svg._cam = { x: tx, y: ty });
  c.x += (tx - c.x) * 0.12; c.y += (ty - c.y) * 0.12;
  svg.setAttribute('viewBox', c.x.toFixed(1) + ' ' + c.y.toFixed(1) + ' ' + vw.toFixed(1) + ' ' + vh.toFixed(1));
}

/* ================= 音樂與音效（瀏覽器即時合成，不用音檔） ================= */
var AUD = { ctx: null, on: store('climb_snd') !== '0', bgm: null, vol: 0.35 };
function ac() {
  if (!AUD.ctx) { try { AUD.ctx = new (window.AudioContext || window.webkitAudioContext)(); AUD.master = AUD.ctx.createGain(); AUD.master.gain.value = AUD.vol; AUD.master.connect(AUD.ctx.destination); } catch (e) { return null; } }
  if (AUD.ctx.state === 'suspended') AUD.ctx.resume();
  return AUD.ctx;
}
document.addEventListener('pointerdown', function () { ac(); }, true);
function tone(f, t0, dur, type, vol, f2) {
  var c = AUD.ctx; if (!c) return;
  var o = c.createOscillator(), g = c.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(f, t0); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol || .3, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(AUD.master); o.start(t0); o.stop(t0 + dur + .05);
}
function noise(t0, dur, vol, freq) {
  var c = AUD.ctx; if (!c) return;
  var n = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
  for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  var s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = b; f.type = 'lowpass'; f.frequency.value = freq || 800; g.gain.value = vol || .2;
  s.connect(f); f.connect(g); g.connect(AUD.master); s.start(t0);
}
function taiko(t0, v) { tone(140, t0, .35, 'sine', .7 * (v || 1), 55); noise(t0, .12, .25 * (v || 1), 400); }
function pluck(f, t0, v) { tone(f, t0, .7, 'triangle', .22 * (v || 1)); tone(f * 2, t0, .25, 'sine', .06 * (v || 1)); }
var SCALE = [293.66, 311.13, 392, 440, 466.16, 587.33, 622.25, 783.99]; /* 都節音階 D Eb G A Bb */
function sfx(name) {
  if (!AUD.on) return; var c = ac(); if (!c) return; var t = c.currentTime + 0.01;
  switch (name) {
    case 'correct': tone(1318.5, t, .5, 'sine', .25); tone(1975.5, t + .09, .6, 'sine', .18); break;
    case 'climb': taiko(t, .8); pluck(587.33, t + .05); pluck(783.99, t + .15); break;
    case 'slip': tone(440, t, .35, 'triangle', .25, 220); break;
    case 'bite': tone(110, t, .45, 'sawtooth', .22, 60); noise(t, .3, .3, 600); taiko(t + .02, .6); break;
    case 'caught': taiko(t, .7); taiko(t + .28, .5); tone(146.8, t, 1.2, 'sine', .15, 110); break;
    case 'rescue': [587.33, 783.99, 880, 1174.7].forEach(function (f, i) { pluck(f, t + i * .08); }); break;
    case 'repel': tone(1568, t, .8, 'sine', .22); tone(2093, t + .05, .9, 'sine', .14); noise(t, .25, .08, 4000); break;
    case 'attack': taiko(t, .9); taiko(t + .18, .9); tone(98, t, .6, 'sawtooth', .1, 70); break;
    case 'shrine': [293.66, 392, 440, 587.33, 783.99, 880].forEach(function (f, i) { pluck(f, t + i * .09, 1.1); }); tone(1318.5, t + .6, 1.6, 'sine', .15); break;
    case 'role': tone(110, t, 2.2, 'sine', .4); tone(220, t, 1.8, 'sine', .2); tone(330.8, t, 1.4, 'sine', .1); break;
    case 'tick': tone(1760, t, .08, 'square', .05); break;
  }
}
/* 背景音樂（只在戰況投影播放）：太鼓節奏＋都節音階的三味線風旋律；最後 2 分鐘變快 */
function bgmStart() {
  var c = ac(); if (!c || AUD.bgm) return;
  var beat = 0, next = c.currentTime + .1, note = 3;
  AUD.bgm = setInterval(function () {
    if (!AUD.on) return;
    var st = S.state, g = st && st.game, tt = now(), ph = g ? E.phase(g, tt) : 'idle';
    var left = g ? g.duration - E.elapsed(g, tt) : 999, bpm = ph === 'running' ? (left < 120 ? 112 : 88) : 70, spb = 60 / bpm / 2;
    while (next < c.currentTime + .25) {
      var b = beat % 16;
      if (ph === 'running' || ph === 'paused') {
        if (b === 0 || b === 6 || b === 8) taiko(next, b === 0 ? .9 : .6);
        if (left < 120 && (b === 12 || b === 14)) taiko(next, .5);
      }
      if (b % 2 === 0 && Math.random() < .7) { note = Math.max(0, Math.min(SCALE.length - 1, note + [-2, -1, 1, 1, 2, 0][Math.floor(Math.random() * 6)])); pluck(SCALE[note], next, .8); }
      if (b === 0) tone(146.83, next, spb * 15, 'sine', .08);
      beat++; next += spb;
    }
  }, 60);
}
function sndBtn() {
  return '<button id="snd" title="音效開關" style="padding:6px 10px">' + (AUD.on ? '🔊' : '🔇') + '</button>';
}
function bindSnd(onOn) {
  var b = $('#snd'); if (!b) return;
  b.onclick = function () { AUD.on = !AUD.on; store('climb_snd', AUD.on ? '1' : '0'); b.textContent = AUD.on ? '🔊' : '🔇'; if (AUD.on) { ac(); if (onOn) onOn(); sfx('correct'); } };
}

/* ================= 共用：提示訊息 ================= */
function toast(msg, kind) {
  var d = document.createElement('div');
  d.textContent = msg; d.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);padding:10px 16px;border-radius:10px;z-index:99;font-size:16px;box-shadow:0 4px 18px rgba(0,0,0,.2);background:' + (kind === 'bad' ? '#d64535' : '#1d2433') + ';color:#fff;max-width:90vw';
  document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600);
}

/* ================= 首頁 ================= */
function landing() {
  var base = location.href.split('?')[0], cls = P.cls, extra = DEMO ? '&demo=1' : '';
  $('#app').innerHTML = '<div class="wrap"><h1 style="margin:10px 0 2px">⛩️ 表參道：鬼怪追擊</h1><p class="muted">目前題庫：' + h(U.title) + '｜班級 ' + h(cls) + (DEMO ? '｜<b>試玩模式</b>（不連線，資料只存在這台電腦）' : '') + '</p>' +
    '<div class="land">' +
    '<button data-m="play"><b>🧗 我是學生</b><small>選組別、點名字，答題通過鳥居</small></button>' +
    '<button data-m="teacher"><b>🧑‍🏫 老師控制台</b><small>選題庫、開始／暫停、水速、求救燈號</small></button>' +
    '<button data-m="screen"><b>📺 戰況投影</b><small>投影到黑板，全班看參道</small></button></div>' +
    (DEMO ? '<div class="card"><b>試玩方法</b><p class="muted" style="line-height:1.8">右下角的試玩工具列可以切換學生、老師、戰況三種畫面。<br>1. 打開「🤖 機器人」，其他 24 位假同學會自動答題。<br>2. 切到「老師」，在「開始前設定」選題庫，再按 ▶ 開始；想看快一點，選 5× 或 20×。<br>3. 切到「學生」，選一個名字親自答題；或切到「戰況」看大家爬山。<br>資料只存在這台裝置的瀏覽器，不會傳到任何地方。</p></div>' : '') + '</div>';
  [].forEach.call(document.querySelectorAll('.land button'), function (b) { b.onclick = function () { go(b.getAttribute('data-m')); }; });
  function go(m) { if (DEMO) { P.mode = m; return start(); } if (MODE_GAS) { window.open(CONFIG.execUrl + '?mode=' + m + '&cls=' + encodeURIComponent(cls), '_top'); } else location.href = base + '?mode=' + m + '&cls=' + encodeURIComponent(cls) + extra + (P.speed ? '&speed=' + P.speed : ''); }
}

/* ================= 學生端 ================= */
var L = null; // 目前這一題的作答進度
function student() {
  var seat = store('climb_me_' + P.cls);
  if (!seat || !rmap()[seat]) return pickName();
  var nk = store('climb_nick_' + P.cls);
  api({ op: 'act', act: { type: 'join', seat: seat, human: 1, nick: nk == null ? undefined : nk, av: store('climb_av_' + P.cls) || undefined } }).then(function (r) { took(r); if (r.err) { store('climb_me_' + P.cls, null); return pickName(); } stuFrame(seat); });
}
function pickName(group) {
  var gs = groupsOf(S.roster), x = '<div class="wrap"><h2>選擇你的組別</h2><div class="namegrid">';
  gs.forEach(function (g) { x += '<button data-g="' + g + '" style="border-left:8px solid ' + gcol(g) + (String(group) === g ? ';background:#eef4ff' : '') + '">第 ' + g + ' 組</button>'; });
  var free = S.roster.filter(function (r) { return r.role === '自由顧問' || !r.group; });
  if (free.length) x += '<button data-g="free">😇 自由顧問</button>';
  x += '</div>';
  if (group) {
    var list = S.roster.filter(function (r) { return group === 'free' ? (r.role === '自由顧問' || !r.group) : String(r.group) === String(group) && r.role !== '自由顧問'; });
    x += '<h2>點你的座號</h2><div class="namegrid">' + list.map(function (r) { return '<button data-s="' + h(r.seat) + '">' + h(r.seat) + ' 號<br><small class="muted">' + h(r.role) + '</small></button>'; }).join('') + '</div>';
  }
  $('#app').innerHTML = x + '</div>';
  [].forEach.call(document.querySelectorAll('[data-g]'), function (b) { b.onclick = function () { pickName(b.getAttribute('data-g')); }; });
  [].forEach.call(document.querySelectorAll('[data-s]'), function (b) { b.onclick = function () { var s = b.getAttribute('data-s'); nickBox(s); }; });
}
function nickBox(s) {
  var m = document.createElement('div'), old = (S.state && S.state.players[s] && S.state.players[s].nick) || store('climb_nick_' + P.cls) || '', oldAv = store('climb_av_' + P.cls) || AVATARS[(+s) % AVATARS.length];
  m.className = 'modal';
  m.innerHTML = '<div class="box"><h2>你是 ' + h(s) + ' 號嗎？</h2><p class="muted">可以取一個暱稱（最多 6 個字，可不填），山上會顯示暱稱；不填就顯示座號。請不要用真實姓名。</p>' +
    '<input id="nk" maxlength="6" placeholder="暱稱（選填）" value="' + h(old) + '" style="width:100%;font-size:18px;padding:10px;border:1px solid var(--line);border-radius:10px">' +
    '<p class="muted" style="margin:12px 0 6px">選一個參拜的角色：</p><div class="avgrid">' + AVATARS.map(function (a) { return '<button type="button" data-av="' + a + '"' + (a === oldAv ? ' class="on"' : '') + '>' + (ASSET[a] ? '<img src="' + ASSET[a] + '" alt="">' : a) + '</button>'; }).join('') + '</div>' +
    '<div class="ctrl" style="margin-top:14px"><button class="pri" data-y>是，開始</button><button data-n>不是</button></div></div>';
  document.body.appendChild(m);
  [].forEach.call(m.querySelectorAll('[data-av]'), function (b) { b.onclick = function () { oldAv = b.getAttribute('data-av'); [].forEach.call(m.querySelectorAll('[data-av]'), function (x) { x.classList.toggle('on', x === b); }); }; });
  $('[data-y]', m).onclick = function () { var nk = $('#nk', m).value; m.remove(); store('climb_me_' + P.cls, s); store('climb_nick_' + P.cls, nk); store('climb_av_' + P.cls, oldAv); student(); };
  $('[data-n]', m).onclick = function () { m.remove(); };
}
/* 顧問：老師按開始後公布陣營（只跳一次） */
function roleBox(sd) {
  var key = 'climb_role_' + P.cls + '_' + S.state.game.startAt;
  if (store(key) || document.getElementById('rolebox')) return;
  store(key, '1'); sfx('role');
  var m = document.createElement('div'); m.className = 'modal'; m.id = 'rolebox';
  m.innerHTML = '<div class="box role ' + sd + '"><div class="big">' + (sd === 'yokai' ? (yokaiImgs().length ? '<img src="' + ASSET[yokaiImgs()[(+S.me) % yokaiImgs().length]] + '" style="height:110px">' : '👹') : (ASSET.onmyoji ? '<img src="' + ASSET.onmyoji + '" style="height:110px">' : '🧙')) + '</div><h2>你是「' + E.SIDE_NAME[sd] + '」陣營</h2>' +
    (sd === 'yokai' ? '<p>每答對一題，選一個行動：</p><ul><li>🦷 <b>咬人</b>：系統從最接近鬼怪的 3 位同學隨機咬一位，讓他退一座鳥居（不會咬到你自己小組的人，被咬的人有 20 秒保護）</li><li>👹 <b>進攻神社</b>：鬼怪追擊線往上推一點</li></ul><p>時間到時，全班存活率<b>低於 ' + Math.round((S.state.game.win || .6) * 100) + '%</b>，鬼怪陣營獲勝。</p>' :
      '<p>每答對一題，選一個行動：</p><ul><li>🪢 <b>救人</b>：把一位同學拉上一座鳥居' + (rmap()[S.me].role === '自由顧問' ? '（全班都能救）' : '（救自己小組）') + '</li><li>🛡️ <b>擊退鬼怪</b>：鬼怪追擊線往下退一點（有極限）</li></ul><p>時間到時，全班存活率<b>達到 ' + Math.round((S.state.game.win || .6) * 100) + '%</b>，陰陽師陣營獲勝。</p>') +
    '<button class="pri" data-y>知道了</button></div>';
  document.body.appendChild(m); $('[data-y]', m).onclick = function () { m.remove(); };
}
function confirmBox(msg, yes) {
  var m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = '<div class="box"><h2>' + h(msg) + '</h2><div class="ctrl" style="margin-top:14px"><button class="pri" data-y>確定</button><button data-n>取消</button></div></div>';
  document.body.appendChild(m); $('[data-y]', m).onclick = function () { m.remove(); yes(); }; $('[data-n]', m).onclick = function () { m.remove(); };
}
function roleTag(r, p) {
  if (!E.isAngel(r)) return '第 ' + h(r.group) + ' 組・' + h(r.role);
  if (p && p.side) return (p.side === 'yokai' ? '👹 鬼怪' : '🧙 陰陽師') + (r.group ? '・第 ' + h(r.group) + ' 組顧問' : '・自由顧問');
  return '顧問・開始後公布陣營';
}
function stuFrame(seat) {
  var r = rmap()[seat];
  $('#app').innerHTML = '<div class="hdr"><span class="dot" style="background:' + gcol(r.group) + '"></span><span class="who">' + h(nm(r)) + '</span><span class="pill" id="st-role">' + roleTag(r, S.state.players[seat]) + '</span><span class="sp"></span><span class="pill" id="st-time">--:--</span>' + sndBtn() + '<button id="st-help">🙋 舉手</button></div>' +
    '<div class="wrap wide"><div class="sos" id="st-sos"></div>' +
    '<div class="mapbox"><svg class="map" id="st-map" preserveAspectRatio="xMidYMid slice"></svg><div class="minibox"><svg class="map mini" id="st-mini" preserveAspectRatio="none"></svg></div><div class="dist" id="st-dist"></div><div class="spirit" id="st-spirit"></div></div>' +
    '<div class="muted" id="st-stat" style="margin:6px 2px"></div><div id="st-wait"></div><div class="card" id="qcard"></div><p class="muted" style="text-align:center">不是你嗎？<a href="#" id="st-out">換人登入</a></p></div>';
  $('#st-out').onclick = function (e) { e.preventDefault(); store('climb_me_' + P.cls, null); L = null; pickName(); };
  $('#st-help').onclick = function () { var p = S.state.players[seat]; act({ type: 'help', seat: seat, on: !(p && p.help) }).then(stuTick); };
  bindSnd();
  S.me = seat; S.prev = null; stuTick(); every(function () { load(false).then(stuTick); }, 3000); every(stuClock, 1000);
  var myGen = S.gen; (function loop() { if (S.gen !== myGen) return; var m = $('#st-map'); if (S.state && m) { var p = S.state.players[S.me] || { pos: 0 }; camTo(m, E.isAngel(rmap()[S.me]) ? Math.max(E.water(S.state.game, E.elapsed(S.state.game, now())), 1) : p.pos, S.state.game.summit, 2.6); } requestAnimationFrame(loop); })();
}
/* 求救欄：同組（陰陽師看自己負責的範圍）快被追上或已被追上的人 */
function sosList() {
  var st = S.state, r0 = rmap()[S.me], me = st.players[S.me] || {}, w = E.water(st.game, E.elapsed(st.game, now()));
  if (E.phase(st.game, now()) === 'idle') return [];
  var scope = S.roster.filter(function (r) {
    if (E.isAngel(r) || r.seat === S.me) return false;
    if (E.isAngel(r0)) { if (me.side !== 'onmyoji') return false; return r0.role === '自由顧問' || !r0.group || String(r.group) === String(r0.group); }
    return String(r.group) === String(r0.group);
  });
  return scope.map(function (r) { var p = st.players[r.seat]; return p && p.in && p.pos < st.game.summit ? { r: r, p: p, d: p.pos - w } : null; })
    .filter(function (o) { return o && o.d < 1; }).sort(function (a, b) { return a.d - b.d; });
}
function stuClock() {
  var st = S.state; if (!st || !S.me) return;
  var g = st.game, t = now(), e = E.elapsed(g, t), ph = E.phase(g, t), w = E.water(g, e), p = st.players[S.me] || { pos: 0 }, r = rmap()[S.me], angel = E.isAngel(r);
  $('#st-time').textContent = ph === 'idle' ? '等待開始' : (ph === 'paused' ? '⏸ ' : '') + '⏱ ' + mmss(g.duration - e);
  var zn = ['山腳：完整引導，答錯不會退', '山腰：提示變少，答錯會退一座鳥居', '山頂區：只選關係就作答，選錯關係或答案都會退一座'][E.zone(g, p.pos)];
  var s;
  if (angel) s = p.side === 'yokai' ? '👹 你是鬼怪：答對後選「咬人」或「進攻神社」。' : p.side === 'onmyoji' ? '🧙 你是陰陽師：答對後選「救人」或「擊退鬼怪」。' : '顧問：老師按開始後，系統會公布你是陰陽師還是鬼怪。';
  else s = '<span class="muted">' + zn + '</span>';
  $('#st-stat').innerHTML = s;
  $('#st-role').innerHTML = roleTag(r, p);
  /* 距離與靈力 */
  var dist = $('#st-dist'), sp = $('#st-spirit');
  if (!angel) {
    var dg = p.pos - w;
    dist.innerHTML = '<b>' + (p.pos >= g.summit ? '⛩️ 已抵達神社' : '⛩️ 離神社 ' + (g.summit - p.pos) + ' 座') + '</b><br>' + (ph === 'idle' ? '鬼怪還沒出現' : dg > 0 ? '👹 離鬼怪 ' + dg.toFixed(1) + ' 座' : '<span style="color:#ff9bd2">👹 被鬼怪追上了！</span>');
    if (ph !== 'idle' && dg < 0) { var ox = E.oxygen(p.pos, w); sp.innerHTML = '靈力 <span class="bar"><i style="width:' + Math.round(ox * 100) + '%"></i></span>' + (ox > 0 ? '' : ' 被附身了！快答題逃走或請組員救你'); sp.style.display = ''; }
    else sp.style.display = 'none';
  } else { dist.innerHTML = '<b>👹 追擊線：第 ' + w.toFixed(1) + ' 座</b>'; sp.style.display = 'none'; }
  /* 求救欄 */
  var sos = sosList();
  $('#st-sos').innerHTML = sos.length ? sos.map(function (o) { return '<span class="sosc' + (o.d < 0 ? ' in' : '') + '"><span class="dot" style="background:' + gcol(o.r.group) + '"></span>' + h(nm(o.r)) + (o.d < 0 ? ' 🆘 被鬼怪追上了！' : ' ⚠️ 鬼怪快追上了') + '</span>'; }).join('') + '<span class="muted small">答對一題就能救他</span>' : '';
  drawMap($('#st-map'), { hiGroup: angel ? (r.group || null) : r.group, me: S.me, zoomed: true });
  drawMap($('#st-mini'), { hiGroup: r.group, me: S.me, mini: true });
}
/* 偵測自己被咬、被追上、被救、抵達神社，播放音效 */
function stuWatch(p, w) {
  var pv = S.prev; S.prev = { pos: p.pos, bitten: p.bitten || 0, caught: w > p.pos };
  if (!pv) return;
  if ((p.bitten || 0) > pv.bitten) { sfx('bite'); toast('🦷 你被鬼怪咬了，退回一座鳥居！（20 秒內不會再被咬）', 'bad'); }
  else if (w > p.pos && !pv.caught) { sfx('caught'); toast('👹 鬼怪追上你了！快答題逃走', 'bad'); }
  if (p.pos > pv.pos && !S.selfMove) { sfx('rescue'); toast('🪢 有人把你拉上一座鳥居！'); }
  if (p.pos >= S.state.game.summit && pv.pos < S.state.game.summit) sfx('shrine');
  S.selfMove = false;
}
function stuTick() {
  var st = S.state; if (!st || !S.me) return;
  var p = st.players[S.me];
  if (!p) { if (!S.joining) { S.joining = 1; act({ type: 'join', seat: S.me, human: 1 }).then(function () { S.joining = 0; L = null; stuTick(); }); } return; }
  var ph = E.phase(st.game, now()), w = E.water(st.game, E.elapsed(st.game, now()));
  if (E.isAngel(rmap()[S.me]) && p.side && ph !== 'idle') roleBox(p.side);
  if (ph !== 'idle') stuWatch(p, w);
  $('#st-help').textContent = p.help ? '🙋 已舉手' : '🙋 舉手';
  $('#st-help').style.background = p.help ? '#fff0ee' : '';
  $('#st-wait').innerHTML = '';
  /* 只有遊戲進行中才能作答：開始前、暫停、時間到都鎖住題目 */
  if (ph !== 'running') {
    var lk = ph === 'idle' ? '⛩️ 等老師按「開始」，題目就會出現。<br><small>先看看地圖，找到自己的位置吧！</small>' : ph === 'paused' ? '⏸ 老師暫停中，等一下再繼續。' : '🏁 時間到！<br><small>請看大螢幕上的結果和錯題排行。</small>';
    if (!$('#qcard .locked') || $('#qcard .locked').getAttribute('data-ph') !== ph) $('#qcard').innerHTML = '<div class="locked" data-ph="' + ph + '">' + lk + '</div>';
    if (ph === 'ended') [].forEach.call(document.querySelectorAll('.modal:not(#rolebox)'), function (m) { m.remove(); });
    L = null;
  } else if (!L) newQ(p.q);
  else if (!L.done && p.q !== L.i) { if (!(L.ahead && p.q === L.i - 1)) newQ(p.q); }
  else if (L.ahead && p.q === L.i) L.ahead = false;
  stuClock();
}

function newQ(i) {
  var inst = Q.at(U, i, S.me), pp = S.state.players[S.me] || { pos: 0 }, zn = E.isAngel(rmap()[S.me]) ? 1 : E.zone(S.state.game, pp.pos);
  var sub0 = zn > 0 && inst.steps ? inst.steps.length - 1 : 0;
  L = { i: i, inst: inst, zone: zn, slipped: false, sub0: sub0, stage: zn === 2 ? 2 : 0, sel: {}, w: [0, 0, 0, 0], fb: '', fbk: '', relPick: null, wrongOpts: {}, cool: 0, sub: sub0, subTries: 0, revealed: false, done: false, relOrder: shuffle(inst.q.rel.cards.slice(), i + (+S.me)) };
  renderQ();
}
function shuffle(a, seed) { var x = seed * 9301 + 49297; for (var i = a.length - 1; i > 0; i--) { x = (x * 9301 + 49297) % 233280; var j = Math.floor(x / 233280 * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function coolLeft() { return Math.max(0, Math.ceil((L.cool - Date.now()) / 1000)); }
function wrongCool(ms) { L.cool = Date.now() + ms; coolTimer(); }
function slip() {
  if (L.zone === 0 || L.slipped || E.isAngel(rmap()[S.me])) return;
  L.slipped = true; act({ type: 'slip', seat: S.me, q: L.i }).then(function () { stuClock(); });
  toast('⬇️ 答錯了，退回一座鳥居！', 'bad'); sfx('slip');
}
function coolHtml() { var cd = coolLeft(); return cd ? '<div class="cool" id="q-cool">冷靜一下，' + cd + ' 秒後可以再選</div>' : ''; }
function sendStep(wrong, stage, note, opt) {
  act({ type: 'step', seat: S.me, q: L.i, step: L.stage, wrong: !!wrong, stage: stage, note: note, opt: opt, qid: L.inst.q.id }).catch(function () {});
}
function renderQ() {
  var inst = L.inst, q = inst.q, x = '';
  x += '<div class="meta"><b>第 ' + (L.i + 1) + ' 題</b><span class="pill">' + h(q.sec) + '</span><span>' + h(q.src) + (inst.loop ? '（加練・換數字）' : '') + '</span>' + (q.rate ? '<span class="pill">全國通過率 ' + h(q.rate) + '</span>' : '') + '</div>';
  x += '<div class="chips">' + STEPN.map(function (n, k) { return '<div class="chip ' + (k < L.stage ? 'done' : k === L.stage ? 'on' : '') + '">' + (k + 1) + ' ' + n + '</div>'; }).join('') + '</div>';
  x += '<div class="stem">' + inst.segs.map(function (s) {
    if (s.type === 'p') return h(s.t);
    var c = 'seg';
    if (L.stage === 0) { c += ' click'; if (L.sel[s.n]) c += ' sel'; }
    else if (L.stage === 1) { c += coolLeft() ? '' : ' click'; if (s.type === 'k') c += ' kk'; }
    else { if (s.type === 'k') c += ' kk'; else if (s.type === 'q') c += ' qq'; else c += ' dim'; }
    return '<span class="' + c + '" data-n="' + s.n + '">' + h(s.t) + '</span>';
  }).join('') + '</div>';
  if (q.fig) x += '<div>' + q.fig + '</div>';
  x += '<div class="panel">' + panel() + '</div>';
  if (L.stage > 0) {
    var ks = inst.segs.filter(function (s) { return s.type === 'k'; }).map(function (s) { return s.t; }), qs = inst.segs.filter(function (s) { return s.type === 'q'; })[0];
    x += '<div class="sum"><span class="k">已知：</span>' + ks.map(h).join('；') + (L.stage > 1 ? '<br><span class="q">求：</span>' + h(qs.t) : '') + (L.stage > 2 ? '<br><span class="r">關係：</span>' + h(U.cards[q.rel.ans]) : '') + '</div>';
  }
  if (L.fb) x += '<div class="fb ' + L.fbk + '">' + L.fb + '</div>';
  $('#qcard').innerHTML = x;
  bindQ();
}
function panel() {
  var q = L.inst.q;
  if (L.done) return '<div class="ins">' + (L.revealed ? '這題有關卡是系統公布的，這次不能爬。看懂了再挑戰下一題！' : '答對了！') + '</div><div class="fb tip">💡 ' + h(L.inst.explain) + '</div><div style="margin-top:10px"><button class="pri" id="q-next">下一題 →</button></div>';
  var rv = L.revealed ? '<div class="muted">（這題已有關卡是系統公布的，答對也不能爬）</div>' : '';
  if (L.stage === 0) return rv + '<div class="ins">① 點題目中「解題需要的已知條件」（可點多個），再按確認。</div><button class="pri" id="q-ok"' + (coolLeft() ? ' disabled' : '') + '>確認已知</button> <span class="muted">已選 ' + Object.keys(L.sel).length + ' 個</span>' + coolHtml();
  if (L.stage === 1) return rv + '<div class="ins">② 題目要你「求什麼」？點那一段字。</div>' + coolHtml();
  if (L.stage === 2) return rv + '<div class="ins">' + (L.zone === 2 ? '⛰️ 山頂區：直接判斷，' : '③ 已知和所求之間，') + '要用哪一個關係？' + (L.zone === 2 ? '（選錯會滑一格）' : '') + '</div><div class="rel">' + L.relOrder.map(function (c) { return '<button data-c="' + c + '"' + (L.relPick === c ? ' style="background:#fde8e6"' : '') + (coolLeft() ? ' disabled' : '') + '>' + h(U.cards[c]) + '</button>'; }).join('') + '</div>' + coolHtml();
  if (q.kind === 'concept') {
    var cd = coolLeft(), graphs = q.optText;
    return rv + '<div class="ins">④ 用「' + h(U.cards[q.rel.ans]) + '」來判斷，選出答案：</div><div class="opts' + (graphs ? ' graphs' : '') + '">' + q.opts.map(function (o, k) {
      var w = L.wrongOpts[k];
      return '<button data-o="' + k + '" class="' + (w ? 'wrong' : '') + '"' + (w || cd ? ' disabled' : '') + '><span class="lab">(' + 'ABCD'[k] + ')</span>' + (graphs ? o + '<div class="muted">' + h(graphs[k]) + '</div>' : h(o)) + '</button>';
    }).join('') + '</div>' + (cd ? '<div class="cool" id="q-cool">冷靜一下，' + cd + ' 秒後可以再選</div>' : '');
  }
  var x = rv + '<div class="ins">④ ' + (L.zone > 0 ? '直接算出答案' : '一步一步算出來') + '（只填數字）：</div>';
  L.inst.steps.forEach(function (st, k) {
    if (k > L.sub || k < L.sub0) return;
    var done = k < L.sub;
    x += '<div class="step' + (done ? ' done' : '') + '"><span>' + h(st.label) + '</span><input inputmode="decimal" id="sub' + k + '" ' + (done ? 'value="' + st.ans + '" disabled' : 'autocomplete="off"') + '><span>' + h(st.unit) + '</span>' + (done ? '✅' : '<button class="pri" id="sub-ok"' + (coolLeft() ? ' disabled' : '') + '>確認</button>') + '</div>';
  });
  return x + coolHtml();
}
function bindQ() {
  var inst = L.inst, q = inst.q;
  [].forEach.call(document.querySelectorAll('.seg.click'), function (el) {
    el.onclick = function () {
      var n = +el.getAttribute('data-n'), seg = inst.segs.filter(function (s) { return s.n === n; })[0];
      if (L.stage === 0) { if (L.sel[n]) delete L.sel[n]; else L.sel[n] = 1; L.fb = ''; renderQ(); }
      else if (L.stage === 1) {
        if (coolLeft()) return;
        if (seg.type === 'q') { L.stage = 2; L.fb = '找到了！接著想想要用什麼關係。'; L.fbk = 'ok'; sendStep(false); renderQ(); }
        else { L.w[1]++; sendStep(true, 'ask', '求什麼：點了「' + seg.t + '」');
          wrongCool(4000);
          if (L.w[1] >= 2) { L.revealed = true; L.stage = 2; L.fb = '題目要求的是：「' + h(inst.segs.filter(function (s) { return s.type === 'q'; })[0].t) + '」。通常在問句裡。'; L.fbk = 'tip'; }
          else { L.fb = seg.type === 'k' ? '這是「已知」條件喔！題目真正要你求的，通常在最後的問句。' : '這不是題目要你求的。找找問號前面那一段。'; L.fbk = 'bad'; }
          renderQ(); }
      }
    };
  });
  var ok = $('#q-ok'); if (ok) ok.onclick = function () {
    if (coolLeft()) return;
    var need = inst.segs.filter(function (s) { return s.type === 'k'; }).map(function (s) { return s.n; }), miss = need.filter(function (n) { return !L.sel[n]; }), extra = Object.keys(L.sel).map(Number).filter(function (n) { return need.indexOf(n) < 0; });
    if (!miss.length && !extra.length) { L.stage = 1; L.fb = '已知條件都找到了！'; L.fbk = 'ok'; sendStep(false); return renderQ(); }
    L.w[0]++; sendStep(true, 'known', '已知：少 ' + miss.length + '、多 ' + extra.length); wrongCool(5000);
    if (L.w[0] >= 3) { L.revealed = true; L.sel = {}; need.forEach(function (n) { L.sel[n] = 1; }); L.stage = 1; L.fb = '已知條件是藍色標起來的部分。灰色的字是用不到的資訊。'; L.fbk = 'tip'; return renderQ(); }
    var m = [];
    if (miss.length) m.push('還少了 ' + miss.length + ' 個已知條件');
    if (extra.length) m.push('有 ' + extra.length + ' 個是解題用不到的（或其實是題目要你求的）');
    L.fb = m.join('；') + '。' + (L.w[0] === 2 && L.zone === 0 ? '<br>提示：數字、單位、「相同／不同」這類條件通常是已知。' : ''); L.fbk = 'bad'; renderQ();
  };
  [].forEach.call(document.querySelectorAll('[data-c]'), function (b) {
    b.onclick = function () {
      var c = b.getAttribute('data-c');
      if (coolLeft()) return;
      if (c === q.rel.ans) { L.stage = 3; L.fb = ''; sendStep(false); return renderQ(); }
      L.w[2]++; L.relPick = c; sendStep(true, 'rel', '關係選了：' + U.cards[c]);
      if (c.charAt(0) === 'X') L.fb = '這是常見的「迷思」，不是正確的科學觀念！';
      else L.fb = '這個關係是對的，但這一題用不到。想想題目的已知和要求的東西。';
      L.fbk = 'bad'; wrongCool(5000);
      if (L.zone === 2) { L.fb = '✗ 關係選錯了。'; slip(); }
      if (L.w[2] >= 2) { L.revealed = true; L.stage = 3; L.fb = '這一題要用的關係是：「' + h(U.cards[q.rel.ans]) + '」'; L.fbk = 'tip'; }
      renderQ();
    };
  });
  [].forEach.call(document.querySelectorAll('[data-o]'), function (b) {
    b.onclick = function () {
      var k = +b.getAttribute('data-o');
      if (k === q.ans) return finish(L.revealed);
      L.wrongOpts[k] = 1; L.w[3]++;
      sendStep(true, 'ans', '選了 (' + 'ABCD'[k] + ')', k); slip();
      var n = L.w[3];
      if (n >= 3) { L.revealed = true; L.fb = '正確答案是 (' + 'ABCD'[q.ans] + ')。'; L.fbk = 'tip'; return finish(true); }
      var hint = q.hints && (L.zone === 0 || (L.zone === 1 && n === 1)) ? q.hints[n - 1] : '';
      L.fb = '✗ ' + (L.zone === 2 ? '這個選項不對。' : h((q.mis && q.mis[k]) || '這個選項不對。')) + (hint ? '<br>💡 ' + h(hint) : ''); L.fbk = 'bad';
      L.cool = Date.now() + 8000; renderQ(); coolTimer();
    };
  });
  var so = $('#sub-ok'), inp = $('#sub' + L.sub);
  if (inp && !inp.disabled) { inp.focus({ preventScroll: true }); inp.onkeydown = function (e) { if (e.key === 'Enter') so.click(); }; }
  if (so) so.onclick = function () {
    if (coolLeft()) return;
    var st = inst.steps[L.sub], v = parseFloat(String(inp.value).replace(/[，,\s]/g, '').replace('－', '-'));
    if (isNaN(v)) { L.fb = '請輸入數字。'; L.fbk = 'bad'; return renderQ(); }
    if (Math.abs(v - st.ans) < 1e-6 * Math.max(1, Math.abs(st.ans)) + 0.005) {
      L.sub++; L.subTries = 0; L.fb = '';
      if (L.sub >= inst.steps.length) return finish(L.revealed);
      return renderQ();
    }
    L.subTries++; L.w[3]++;
    sendStep(true, 'ans', '計算第 ' + (L.sub + 1) + ' 步填了 ' + v, null); slip(); wrongCool(3000);
    if (L.subTries >= 3) { L.revealed = true; L.fb = '這一步的答案是 ' + st.ans + ' ' + h(st.unit) + '。'; L.fbk = 'tip'; L.sub++; L.subTries = 0; if (L.sub >= inst.steps.length) return finish(true); return renderQ(); }
    L.fb = '✗ 再算算看。' + (st.hint && (L.zone === 0 || (L.zone === 1 && L.subTries === 1)) ? '<br>💡 ' + h(st.hint) : '') + (L.subTries === 2 ? '<br>（再錯一次就會公布這一步的答案，這題就不能爬了）' : ''); L.fbk = 'bad'; renderQ();
  };
  var nx = $('#q-next'); if (nx) nx.onclick = function () { var p = S.state.players[S.me] || { q: 0 }, ni = Math.max(p.q, L.i + 1); L = null; newQ(ni); L.ahead = ni > p.q; stuTick(); };
}
function coolTimer() { var myL = L; var t = setInterval(function () { if (!L || L !== myL) return clearInterval(t); var c = $('#q-cool'); if (Date.now() >= L.cool) { clearInterval(t); renderQ(); } else if (c) c.textContent = '冷靜一下，' + Math.ceil((L.cool - Date.now()) / 1000) + ' 秒後可以再選'; }, 300); }
function finish(revealed) {
  var q = L.inst.q, i = L.i;
  L.done = true; L.revealed = revealed;
  if (revealed) { act({ type: 'giveup', seat: S.me, q: i, qid: q.id }); L.fbk = 'tip'; renderQ(); return; }
  L.fb = '✅ 答對了！'; L.fbk = 'ok'; renderQ(); sfx('correct');
  var st = S.state, ph = E.phase(st.game, now()), mine = st.players[S.me] || {};
  var send = function (extra) { var a = { type: 'correct', seat: S.me, q: i, qid: q.id, target: null }; for (var k in extra) a[k] = extra[k]; return act(a).then(function (r) { if (r && r.warn) toast(r.warn); stuClock(); }); };
  if (ph !== 'running') { send({}); return; }
  if (E.isAngel(rmap()[S.me]) && !mine.side) { send({}); return; }
  if (mine.side === 'yokai') {
    choiceBox('👹 答對了！鬼怪要做什麼？', [
      { k: 'bite', t: '🦷 咬人', d: '系統從最接近鬼怪的 3 位同學隨機咬一位，讓他退一座鳥居（不會咬到自己小組）' },
      { k: 'attack', t: '👹 進攻神社', d: '追擊線往上推 ' + (st.game.devil || .1) + ' 座' }],
      function (k) { sfx(k === 'bite' ? 'bite' : 'attack'); send({ mode: k }); });
    return;
  }
  chooseTarget(function (tgt) {
    if (tgt === '__repel') { sfx('repel'); send({ mode: 'repel' }); return; }
    if (tgt === S.me) { S.selfMove = true; sfx('climb'); } else if (tgt) sfx('rescue');
    send({ target: tgt });
  });
}
function choiceBox(title, opts, cb) {
  var m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = '<div class="box"><h2>' + h(title) + '</h2><div class="tg">' + opts.map(function (o) { return '<button data-k="' + o.k + '"><span><b>' + h(o.t) + '</b></span><span class="bar">' + h(o.d) + '</span></button>'; }).join('') + '</div></div>';
  document.body.appendChild(m);
  [].forEach.call(m.querySelectorAll('[data-k]'), function (b) { b.onclick = function () { m.remove(); cb(b.getAttribute('data-k')); }; });
}
function chooseTarget(cb) {
  var st = S.state, me = S.me, r = rmap()[me], tg = E.targetsFor(st, S.roster, me), t = now(), w = E.water(st.game, E.elapsed(st.game, t)), om = E.isAngel(r);
  if (!tg.length && !om) { toast('大家都到神社了！'); return cb(null); }
  var m = document.createElement('div'); m.className = 'modal';
  var rows = tg.map(function (s) {
    var rr = rmap()[s], p = st.players[s] || { pos: 0 };
    return { s: s, r: rr, p: p, sub: w > p.pos, oxy: E.oxygen(p.pos, w), d: w - p.pos };
  }).sort(function (a, b) { return (a.s === me) - (b.s === me) || b.d - a.d; });
  var floor = (st.game.push || 0) - (st.game.devil || 0) < E.PUSH_FLOOR - 1e-9;
  m.innerHTML = '<div class="box"><h2>✅ 答對了！' + (om ? '陰陽師要做什麼？' : '要怎麼用這一步？') + '</h2><p class="muted">' + (om ? '可以救一位同學上一座鳥居，或擊退鬼怪。' : '可以自己通過一座鳥居，也可以把組員拉上一座。') + '</p><div class="tg">' +
    (om ? '<button data-t="__repel"' + (floor ? ' disabled' : '') + '><span><b>🛡️ 擊退鬼怪</b></span><span class="bar">' + (floor ? '鬼怪已被擊退到極限' : '追擊線往下退 ' + (st.game.devil || .1) + ' 座') + '</span></button>' : '') +
    rows.map(function (o) {
      var self = o.s === me;
      return '<button data-t="' + h(o.s) + '"' + (self ? ' class="pri"' : '') + '><span class="dot" style="background:' + gcol(o.r.group) + '"></span><span><b>' + (self ? '⛩️ 我自己通過鳥居' : '🪢 拉 ' + h(nm(o.r))) + '</b></span><span class="bar">第 ' + o.p.pos + ' 座' + (o.sub ? '・<b style="color:#a01c7a">被鬼怪追上・靈力 ' + Math.round(o.oxy * 100) + '%</b>' : o.d > -1 ? '・<b style="color:#b8650a">鬼怪快追上了</b>' : '') + '</span></button>';
    }).join('') + '</div></div>';
  document.body.appendChild(m);
  [].forEach.call(m.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { m.remove(); cb(b.getAttribute('data-t')); }; });
}

/* 老師密碼：全形數字（中文輸入法）轉半形、去掉空白 */
function normPin(v) { return String(v || '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/\s/g, ''); }

/* ================= 老師端 ================= */
function teacher() {
  var pin = store('climb_pin') || '';
  $('#app').innerHTML = '<div class="hdr"><b>🧑‍🏫 老師控制台・' + h(P.cls) + '</b><span class="pill" id="t-unit"></span><span class="pill" id="t-ph"></span><span class="pill" id="t-time"></span><span class="pill" id="t-water"></span><span class="pill" id="t-camp"></span><span class="sp"></span>' + (DEMO ? '' : '<input id="t-pin" type="text" inputmode="numeric" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="老師密碼" value="' + h(pin) + '" style="width:110px;padding:8px;border:1px solid var(--line);border-radius:8px;-webkit-text-security:disc">') + '</div>' +
    '<div class="wrap" style="max-width:1300px"><div class="card ctrl">' +
    '<button class="pri" data-a="start">▶ 開始（公布顧問陣營）</button><button data-a="pause">⏸ 暫停</button><button data-a="resume">▶ 繼續</button><button data-a="end">🏁 結束</button>' +
    '<span style="width:12px"></span><button data-a="slow">🐢 鬼怪變慢</button><button data-a="fast">👹 鬼怪變快</button><button data-a="ebb">🌤 鬼怪退後半座</button>' +
    '<span style="width:12px"></span><button data-a="reset">♻ 重設</button>' + (DEMO ? '' : '<button data-a="reloadRoster">↻ 重新讀名單</button>') +
    '<a style="margin-left:auto" href="' + (MODE_GAS ? '#' : '?mode=screen&cls=' + encodeURIComponent(P.cls) + (DEMO ? '&demo=1' : '') + (P.speed ? '&speed=' + P.speed : '')) + '" target="_blank" id="t-scr">📺 開戰況頁</a></div>' +
    '<details class="card" id="t-cfg"' + (UNITS.length > 1 ? ' open' : '') + '><summary><b>開始前設定</b>（目前：<span id="t-cfgnow"></span>）</summary><div class="ctrl" style="margin-top:10px">' +
    '<label>這一次玩的題庫 <select id="c-unit" style="font:inherit;padding:8px;border:1px solid var(--line);border-radius:10px">' + UNITS.map(function (u) { return '<option value="' + h(u.id) + '">' + h(u.title) + '（' + u.questions.length + ' 題）</option>'; }).join('') + '</select></label>' +
    '<label>遊戲分鐘 <input id="c-dur" type="number" min="5" max="45"></label><label>鳥居數 <input id="c-sum" type="number" min="4" max="30"></label><label>結束時鬼怪追到第 <input id="c-wend" type="number" step="0.5" min="1" max="25"> 座</label><label>前幾分鐘鬼怪不出現 <input id="c-delay" type="number" min="0" max="10"></label><label>每次進攻／擊退 <input id="c-dev" type="number" step="0.05" min="0" max="1"> 座</label><label>陰陽師獲勝門檻 <input id="c-win" type="number" min="10" max="100" step="5"> %</label><button data-a="config">套用</button></div>' +
    '<p class="muted" style="margin:8px 0 0">換題庫會清空學生的進度和錯題統計；只能在按「開始」之前換。顧問的陣營在按「開始」時自動對半分配並公布。</p></details>' +
    '<div class="muted" style="margin:0 2px 8px">燈號：🟢 正常　🟡 同一題錯 ' + E.LIGHT.yellowWrong + ' 次或超過 ' + E.LIGHT.yellowSec / 60 + ' 分鐘　🔴 錯 ' + E.LIGHT.redWrong + ' 次、超過 ' + E.LIGHT.redSec / 60 + ' 分鐘或舉手。點卡片看細節。</div>' +
    '<div class="tgrid" id="t-grid"></div><div class="card" id="t-miss"></div></div>';
  if (MODE_GAS) { $('#t-scr').href = CONFIG.execUrl + '?mode=screen&cls=' + encodeURIComponent(P.cls); }
  [].forEach.call(document.querySelectorAll('[data-a]'), function (b) {
    b.onclick = function () {
      var a = b.getAttribute('data-a'), pinv = normPin($('#t-pin') ? $('#t-pin').value : '');
      store('climb_pin', pinv);
      var o = { start: { type: 'start' }, pause: { type: 'pause' }, resume: { type: 'resume' }, end: { type: 'end' }, slow: { type: 'speed', f: .8 }, fast: { type: 'speed', f: 1.25 }, ebb: { type: 'ebb', d: .5 }, reloadRoster: { type: 'reloadRoster' } }[a];
      if (a === 'reset') { return confirmBox('確定要重設？所有人的位置、陣營與進度都會清空。', function () { act({ type: 'reset' }, pinv).then(tTick); }); }
      if (a === 'end') { return confirmBox('確定要結束這一局？', function () { act({ type: 'end' }, pinv).then(tTick); }); }
      if (a === 'config') {
        o = { type: 'config', unit: $('#c-unit').value, duration: Math.round(+$('#c-dur').value * 60), summit: +$('#c-sum').value, waterEnd: +$('#c-wend').value, delay: Math.round(+$('#c-delay').value * 60), devil: +$('#c-dev').value, win: (+$('#c-win').value) / 100 };
        var cur = (S.state && S.state.game.unit) || UNITS[0].id;
        if (o.unit !== cur) return confirmBox('換成「' + unitById(o.unit).title + '」？學生的進度和錯題統計會清空。', function () { act(o, pinv).then(function (r) { if (!r.err) toast('已換題庫'); tTick(); }); });
      }
      act(o, pinv).then(function (r) { if (!r.err) toast('已送出'); if (a === 'reloadRoster') load(true).then(tTick); tTick(); });
    };
  });
  tTick(); every(function () { load(false).then(tTick); }, 2000);
}
var T_OPEN = {};
function tTick() {
  var st = S.state; if (!st) return;
  var g = st.game, t = now(), e = E.elapsed(g, t), ph = E.phase(g, t), w = E.water(g, e), summit = g.summit, R = E.results(st, S.roster, t);
  $('#t-unit').textContent = '📚 ' + U.title;
  $('#t-ph').textContent = { idle: '尚未開始', running: '進行中', paused: '暫停中', ended: '已結束' }[ph];
  $('#t-time').textContent = '剩 ' + mmss(g.duration - e); $('#t-water').textContent = '👹 追擊線 ' + w.toFixed(1) + ' / ' + summit + ' 座';
  $('#t-camp').textContent = ph === 'idle' ? '陰陽師門檻 ' + Math.round((g.win || .6) * 100) + '%' : '存活率 ' + Math.round(R.camp.rate * 100) + '%（門檻 ' + Math.round(R.camp.need * 100) + '%）';
  $('#t-cfgnow').textContent = U.title + '・' + (g.duration / 60) + ' 分鐘・' + summit + ' 座鳥居・結束時鬼怪追到第 ' + g.waterEnd + ' 座・前 ' + (g.delay / 60) + ' 分鐘不出現・進攻／擊退每次 ' + (g.devil == null ? 0.1 : g.devil) + ' 座・陰陽師門檻 ' + Math.round((g.win == null ? .6 : g.win) * 100) + '%';
  if (document.activeElement && document.activeElement.closest && !document.activeElement.closest('#t-cfg')) { $('#c-unit').value = U.id; $('#c-dur').value = g.duration / 60; $('#c-sum').value = summit; $('#c-wend').value = g.waterEnd; $('#c-delay').value = g.delay / 60; $('#c-dev').value = g.devil == null ? 0.1 : g.devil; $('#c-win').value = Math.round((g.win == null ? .6 : g.win) * 100); }
  var gs = groupsOf(S.roster), x = '';
  var cols = gs.map(function (gg) { return { g: gg, list: S.roster.filter(function (r) { return String(r.group) === gg && r.role !== '自由顧問'; }) }; });
  var free = S.roster.filter(function (r) { return r.role === '自由顧問' || !r.group; }); if (free.length) cols.push({ g: '自由', list: free });
  cols.forEach(function (c) {
    x += '<div class="gcol"><h3><span class="dot" style="background:' + gcol(c.g) + '"></span>' + (c.g === '自由' ? '自由顧問' : '第 ' + c.g + ' 組') + '</h3>';
    c.list.forEach(function (r) {
      var p = st.players[r.seat], lt = ph === 'running' || ph === 'paused' ? E.light(p, t) : (p ? 'green' : 'off'), sec = p ? (t - p.qt) / 1000 : 0, angel = E.isAngel(r);
      var sub = p && !angel && w > p.pos;
      x += '<div class="tcard ' + (p ? lt : 'off') + '" data-s="' + h(r.seat) + '"><div class="nm">' + (p && p.help ? '🙋 ' : '') + h(nm(r)) + ' <span class="muted">' + (angel && p && p.side ? (p.side === 'yokai' ? '👹 鬼怪' : '🧙 陰陽師') : h(r.role)) + '</span></div>' +
        (p ? '<div>第 ' + (p.q + 1) + ' 題・' + (lt === 'yellow' || lt === 'red' ? '卡在' : '進行到') + '「' + STEPN[Math.min(3, p.step)] + '」' + '・錯 ' + p.wq + ' 次・' + mmss(sec) + '</div><div class="muted">' + (angel ? (p.side === 'yokai' ? '咬人 ' + (p.bt || 0) + '・進攻 ' + (p.dv || 0) : p.side === 'onmyoji' ? '救人 ' + p.res + '・擊退 ' + (p.rp || 0) : '開始後公布陣營') : '第 ' + p.pos + ' 座' + (p.slip ? '・退回 ' + p.slip + ' 次' : '') + (p.bitten ? '・被咬 ' + p.bitten + ' 次' : '') + (sub ? '・<b style="color:#a01c7a">被追上 靈力 ' + Math.round(E.oxygen(p.pos, w) * 100) + '%</b>' : '') + (p.res ? '・救人 ' + p.res : '')) + '・答對 ' + p.ok + '</div>' +
          (T_OPEN[r.seat] ? '<div style="margin-top:4px;border-top:1px dashed var(--line);padding-top:4px">' + qBrief(p.q, r.seat) + (p.last ? '<br>最近一次錯：' + h(p.last) : '') + '</div>' : '') : '<div class="muted">尚未登入</div>') + '</div>';
    });
    x += '</div>';
  });
  $('#t-grid').innerHTML = x;
  [].forEach.call(document.querySelectorAll('#t-grid .tcard'), function (el) { el.onclick = function () { var s = el.getAttribute('data-s'); T_OPEN[s] = !T_OPEN[s]; tTick(); }; });
  $('#t-miss').innerHTML = '<b>📊 錯題排行（同一題換數字、同一類概念的題目合併計算）</b>' + missHtml(st, false, 8);
}

function qBrief(i, seat) { try { var inst = Q.at(U, i, seat); var t = inst.segs.map(function (s) { return s.t; }).join(''); return '<span class="muted">' + h(inst.q.id) + '：' + h(t.length > 60 ? t.slice(0, 60) + '…' : t) + '</span>'; } catch (e) { return ''; } }
/* 錯題排行：
   1. 計算題每次換數字，但題目 id 一樣，所以本來就算同一題。
   2. 題庫裡設定相同 grp 的題目（概念相似），合併成同一類一起排名；類別名稱寫在 UNIT.groups。 */
function missRank(st) {
  var all = E.missed(st, 999), byKey = {}, list = [];
  all.forEach(function (m) {
    var q; try { q = Q.byId(U, m.id); } catch (e) { return; }
    var key = q.grp || q.id, G = byKey[key];
    if (!G) { G = byKey[key] = { key: key, name: q.grp && U.groups && U.groups[q.grp] || '', items: [], w: 0, g: 0, c: 0, score: 0 }; list.push(G); }
    G.items.push({ m: m, q: q }); G.w += m.w; G.g += m.g; G.c += m.c || 0; G.score += m.score;
  });
  list.forEach(function (G) { G.items.sort(function (a, b) { return b.m.score - a.m.score; }); });
  list.sort(function (a, b) { return b.score - a.score; });
  return list;
}
function missHtml(st, big, n) {
  var ms = missRank(st).slice(0, n || 3);
  if (!ms.length) return '<p class="muted">目前還沒有人答錯。</p>';
  return '<ol style="line-height:1.7;font-size:' + (big ? 19 : 15) + 'px">' + ms.map(function (G) {
    var it = G.items[0], q = it.q, m = it.m, top = null;
    Object.keys(m.o || {}).forEach(function (k) { if (!top || m.o[k] > m.o[top]) top = k; });
    var stem = q.stem.map(function (s) { return typeof s === 'string' ? s : (s.k || s.q || s.x); }).join('').replace(/\{=?[^}]+\}/g, '□');
    var head = G.items.length > 1 ? '<b>' + h(G.name || '同類題') + '</b>（' + G.items.map(function (x) { return h(x.q.id); }).join('、') + '）' : '<b>' + h(q.id) + '（' + h(q.src) + '）</b>';
    var gb = '<span class="gbtns">' + G.items.map(function (x) { return '<button class="gbtn" data-guide="' + h(x.q.id) + '" data-group="' + h(G.items.map(function (y) { return y.q.id; }).join(',')) + '">🔍 放大講解 ' + h(x.q.id) + '</button>'; }).join('') + '</span>';
    return '<li>' + head + gb + '　答錯 ' + G.w + ' 次' + (G.g ? '、放棄 ' + G.g + ' 次' : '') + (G.c ? '、答對 ' + G.c + ' 次' : '') + (q.kind === 'calc' ? '　<span class="muted">（計算題：換數字也算同一題）</span>' : '') + '<br><span class="muted">' + (G.items.length > 1 ? '錯最多的是 ' + h(q.id) + '：' : '') + h(stem.length > 70 ? stem.slice(0, 70) + '…' : stem) + '</span>' +
      (top != null && q.opts ? '<br>最多人誤選：(' + 'ABCD'[top] + ') ' + (q.optText ? h(q.optText[top]) : h(q.opts[top])) + (q.mis && q.mis[top] ? '<br><span style="color:#8f2418">→ ' + h(q.mis[top]) + '</span>' : '') : '') + '</li>';
  }).join('') + '</ol>';
}

/* ================= 導學：放大題目，按鈕逐步圈出已知、求什麼、關係、答案 ================= */
function openGuide(qid, group) {
  var old = document.querySelector('.guide'), keep = old ? old.className : '';
  if (old) old.remove();
  var q; try { q = Q.byId(U, qid); } catch (e) { toast('找不到題目 ' + qid, 'bad'); return; }
  var idx = U.questions.indexOf(q), inst = Q.at(U, idx, '1'), st = S.state, qs = st && st.qs[qid] || { w: 0, c: 0, g: 0, o: {} };
  var tot = 0; Object.keys(qs.o || {}).forEach(function (k) { tot += qs.o[k]; });
  var m = document.createElement('div'); m.className = 'guide';
  var x = '<div class="gtop"><b>' + h(q.id) + '</b><span>' + h(q.sec) + '・' + h(q.src) + (q.rate ? '・全國通過率 ' + h(q.rate) : '') + '</span><span class="gst">全班：答錯 ' + qs.w + '・放棄 ' + qs.g + '・答對 ' + qs.c + '</span><span style="flex:1"></span>' +
    (group && group.length > 1 ? group.map(function (id) { return '<button class="gsw' + (id === qid ? ' on' : '') + '" data-guide="' + h(id) + '" data-group="' + h(group.join(',')) + '">' + h(id) + '</button>'; }).join('') : '') +
    '<button class="gx" data-close>✕ 關閉</button></div>';
  x += '<div class="gctl"><button data-t="show-k">① 圈出已知</button><button data-t="show-q">② 圈出求什麼</button><button data-t="show-r">③ 關係（公式）</button><button data-t="show-a">④ 答案與解說</button><button data-all>全部顯示</button><button data-none>全部隱藏</button></div>';
  x += '<div class="gstem">' + inst.segs.map(function (sg) { return sg.type === 'p' ? h(sg.t) : '<span class="g-' + sg.type + '">' + h(sg.t) + '</span>'; }).join('') + '</div>';
  if (q.fig) x += '<div class="gfig">' + q.fig + '</div>';
  x += '<div class="grel"><span>關係</span>' + h(U.cards[q.rel.ans]) + '</div>';
  if (q.kind === 'concept') x += '<div class="gopts' + (q.optText ? ' graphs' : '') + '">' + q.opts.map(function (o, k) {
    var n = (qs.o || {})[k] || 0;
    return '<div class="gopt' + (k === q.ans ? ' right' : '') + '"><b>(' + 'ABCD'[k] + ')</b> ' + (q.optText ? o + '<div>' + h(q.optText[k]) + '</div>' : h(o)) + (n ? '<em>' + n + ' 人次誤選</em>' : '') + (k !== q.ans && q.mis && q.mis[k] ? '<div class="gmis">→ ' + h(q.mis[k]) + '</div>' : '') + '</div>';
  }).join('') + '</div>';
  else x += '<div class="gans gsteps">' + inst.steps.map(function (s2) { return '<div>' + h(s2.label) + ' <b>' + s2.ans + '</b> ' + h(s2.unit) + '</div>'; }).join('') + '<div class="muted">（計算題每位學生的數字不同，這裡用其中一組數字講解）</div></div>';
  x += '<div class="gans gexp">💡 ' + h(inst.explain) + '</div>';
  m.innerHTML = x;
  if (keep) m.className = keep;
  document.body.appendChild(m);
  var sync = function () { [].forEach.call(m.querySelectorAll('[data-t]'), function (b) { b.classList.toggle('on', m.classList.contains(b.getAttribute('data-t'))); }); };
  [].forEach.call(m.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { m.classList.toggle(b.getAttribute('data-t')); sync(); }; });
  m.querySelector('[data-all]').onclick = function () { ['show-k', 'show-q', 'show-r', 'show-a'].forEach(function (c) { m.classList.add(c); }); sync(); };
  m.querySelector('[data-none]').onclick = function () { ['show-k', 'show-q', 'show-r', 'show-a'].forEach(function (c) { m.classList.remove(c); }); sync(); };
  m.querySelector('[data-close]').onclick = function () { m.remove(); };
  if (!keep) m.className = 'guide';
  sync();
}

/* ================= 戰況頁（16:9 全圖） ================= */
var LASTEV = 0;
var EV_SFX = { bite: 'bite', devil: 'attack', repel: 'repel', angel: 'rescue', rescue: 'rescue', summit: 'shrine', role: 'role' };
function screen() {
  document.body.className = 'screen';
  $('#app').innerHTML = '<div class="scr"><div class="top"><h1>⛩️ 表參道・' + h(P.cls) + '</h1><span class="muted" style="color:#9fb3cf" id="s-unit">' + h(U.title) + '</span><span style="flex:1"></span>' +
    '<button id="s-music" class="pill" style="cursor:pointer">' + (AUD.on ? '🔊 播放音樂' : '🔇 音樂關閉') + '</button><span id="s-ph" class="pill"></span><span class="timer" id="s-time">--:--</span></div>' +
    '<svg class="map" id="s-map" preserveAspectRatio="xMidYMid meet"></svg><div class="side" id="s-side"><div id="s-camp"></div><div id="s-groups"></div><div class="feed" id="s-feed"></div></div></div><div id="s-res"></div>';
  var mb = $('#s-music');
  mb.onclick = function () { if (!AUD.bgm) { AUD.on = true; store('climb_snd', '1'); bgmStart(); mb.textContent = '🔊 音樂播放中（點一下關閉）'; return; } AUD.on = !AUD.on; store('climb_snd', AUD.on ? '1' : '0'); mb.textContent = AUD.on ? '🔊 音樂播放中（點一下關閉）' : '🔇 音樂關閉'; };
  LASTEV = 0; S.firstEv = true; sTick(); every(function () { load(false).then(sTick); }, 2000);
  var myGen = S.gen; (function loop() { if (S.gen !== myGen) return; if (S.state && $('#s-map')) { drawMap($('#s-map'), { big: 1 }); sClock(); } requestAnimationFrame(loop); })();
}
function sClock() {
  var g = S.state.game, t = now(), e = E.elapsed(g, t), ph = E.phase(g, t);
  $('#s-time').textContent = mmss(g.duration - e);
  $('#s-ph').textContent = { idle: '等待開始', running: '👹 追擊線 第 ' + E.water(g, e).toFixed(1) + ' 座', paused: '⏸ 暫停中', ended: '🏁 結束' }[ph];
}
function campBox(st, R, ph) {
  var c = { yokai: [], onmyoji: [] };
  S.roster.forEach(function (r) { var p = st.players[r.seat]; if (E.isAngel(r) && p && p.side) c[p.side].push({ r: r, p: p }); });
  if (ph === 'idle') return '<div class="camp"><b>顧問陣營</b><div class="muted" style="color:#9fb3cf">按開始後公布：陰陽師 vs 鬼怪</div></div>';
  var sum = function (arr, k) { return arr.reduce(function (s, o) { return s + (o.p[k] || 0); }, 0); };
  var pct = Math.round(R.camp.rate * 100), need = Math.round(R.camp.need * 100);
  return '<div class="camp"><div class="vs"><div><b>🧙 陰陽師 ' + c.onmyoji.length + ' 人</b><small>' + c.onmyoji.map(function (o) { return h(lab(o.r)); }).join('、') + '</small><small>救人 ' + sum(c.onmyoji, 'res') + '・擊退 ' + sum(c.onmyoji, 'rp') + '</small></div>' +
    '<div><b>👹 鬼怪 ' + c.yokai.length + ' 人</b><small>' + c.yokai.map(function (o) { return h(lab(o.r)); }).join('、') + '</small><small>咬人 ' + sum(c.yokai, 'bt') + '・進攻 ' + sum(c.yokai, 'dv') + '</small></div></div>' +
    '<div class="meter"><i style="width:' + pct + '%"></i><em style="left:' + need + '%"></em></div><div class="muted" style="color:#cfd8ea;font-size:13px">全班存活率 <b>' + pct + '%</b>（' + R.camp.alive + '/' + R.camp.total + '）・陰陽師要守住 ' + need + '%</div></div>';
}
function sTick() {
  var st = S.state; if (!st) return;
  var t = now(), ph = E.phase(st.game, t), R = E.results(st, S.roster, t);
  if ($('#s-unit')) $('#s-unit').textContent = U.title;
  $('#s-camp').innerHTML = campBox(st, R, ph);
  $('#s-groups').innerHTML = R.groups.map(function (G) {
    return '<div class="gbox" style="border-left:8px solid ' + gcol(G.group) + '"><div><b>第 ' + G.group + ' 組</b><div style="font-size:13px;color:#9fb3cf">⛩️ 抵達 ' + G.top + '・🪢 救援 ' + G.res + '</div></div><div class="big">' + G.alive + '<span style="font-size:15px;color:#9fb3cf">/' + G.total + ' 存活</span></div></div>';
  }).join('');
  var f = $('#s-feed'), add = st.ev.filter(function (e) { return e.id > LASTEV; });
  if (st.ev.length && st.ev[st.ev.length - 1].id < LASTEV) { f.innerHTML = ''; LASTEV = 0; add = st.ev; }
  add.forEach(function (e) { var d = document.createElement('div'); d.textContent = e.msg; f.insertBefore(d, f.firstChild); LASTEV = Math.max(LASTEV, e.id); if (!S.firstEv && AUD.bgm && EV_SFX[e.k]) sfx(EV_SFX[e.k]); });
  S.firstEv = false;
  while (f.children.length > 30) f.removeChild(f.lastChild);
  var res = $('#s-res');
  if (ph === 'ended' && !res.innerHTML) {
    var win = R.camp.winner === 'onmyoji';
    if (AUD.bgm) sfx(win ? 'shrine' : 'attack');
    res.innerHTML = '<div class="res"><div class="box"><h1 style="margin:0 0 6px">🏁 結算</h1>' +
      '<div class="winner ' + R.camp.winner + '">' + (win ? '🧙 陰陽師陣營獲勝！' : '👹 鬼怪陣營獲勝！') + '<small>全班存活率 ' + Math.round(R.camp.rate * 100) + '%（' + R.camp.alive + '/' + R.camp.total + '），門檻 ' + Math.round(R.camp.need * 100) + '%</small></div>' +
      '<table><tr><th>名次</th><th>組別</th><th>存活</th><th>存活率</th><th>抵達神社</th><th>救援次數</th></tr>' +
      R.groups.map(function (G, k) { return '<tr><td>' + (['🥇', '🥈', '🥉'][k] || (k + 1)) + '</td><td><span class="dot" style="background:' + gcol(G.group) + '"></span> 第 ' + G.group + ' 組</td><td><b>' + G.alive + '</b> / ' + G.total + '</td><td>' + Math.round(G.rate * 100) + '%</td><td>' + G.top + '</td><td>' + G.res + '</td></tr>'; }).join('') +
      '</table><h2 style="margin:22px 0 4px">📌 錯題排行（導學用）</h2><p class="muted" style="margin:0 0 4px">同一題換數字、同一類概念的題目合併計算，由錯最多的開始。</p>' + missHtml(st, true, 8) + '<p><button class="gbtn" id="res-close">🗺️ 回到地圖</button> <span class="muted">（或按 Esc）</span></p></div></div>';
    $('#res-close').onclick = function () { res.innerHTML = '<span></span>'; };
  }
  if (ph !== 'ended') res.innerHTML = '';
}

/* ---- 試玩工具列 ---- */
var BOTT = null;
function demoBar() {
  var d = document.getElementById('demobar');
  if (!d) { d = document.createElement('div'); d.id = 'demobar'; document.body.appendChild(d); }
  var sp = demoClk().sp;
  d.innerHTML = '<span>試玩</span>' + [['play', '🧗 學生'], ['teacher', '🧑‍🏫 老師'], ['screen', '📺 戰況']].map(function (x) { return '<button data-v="' + x[0] + '"' + (P.mode === x[0] ? ' class="on"' : '') + '>' + x[1] + '</button>'; }).join('') +
    '<button data-b' + (P.bots ? ' class="on"' : '') + '>🤖 機器人' + (P.bots ? '開' : '關') + '</button>' + [1, 5, 20].map(function (v) { return '<button data-sp="' + v + '"' + (sp === v ? ' class="on"' : '') + '>' + v + '×</button>'; }).join('');
  [].forEach.call(d.querySelectorAll('[data-v]'), function (b) { b.onclick = function () { P.mode = b.getAttribute('data-v'); start(); }; });
  d.querySelector('[data-b]').onclick = function () { P.bots = P.bots ? '' : '1'; runBots(); demoBar(); };
  [].forEach.call(d.querySelectorAll('[data-sp]'), function (b) { b.onclick = function () { demoSpeed(+b.getAttribute('data-sp')); demoBar(); }; });
  runBots();
}
function runBots() { if (P.bots && !BOTT) BOTT = setInterval(function () { S.state = demoApi({ op: 'get' }).state; syncUnit(); botTick(); }, 1000); if (!P.bots && BOTT) { clearInterval(BOTT); BOTT = null; } }

/* ================= 啟動 ================= */
function start() {
  TIMERS.forEach(clearInterval); TIMERS = []; S.gen = (S.gen || 0) + 1; document.body.className = ''; L = null;
  var m = P.mode;
  if (DEMO) demoBar();
  if (!S.state && S.err) { $('#app').innerHTML = '<div class="wrap"><div class="err">' + h(S.err) + '</div></div>'; return; }
  if (m === 'play') return student();
  if (m === 'teacher') return teacher();
  if (m === 'screen') return screen();
  landing();
}
function boot(params) {
  P = params || {};
  ['play', 'teacher', 'screen'].forEach(function (m) { if (P[m] === '') P.mode = m; });
  if (P.bots === '') P.bots = '1'; P.cls = P.cls || CONFIG.cls || '802'; DEMO = !MODE_GAS && (!CONFIG.api || P.demo === '1');
  if (DEMO) window.__t = { get L() { return L; }, get U() { return U; }, S: S, E: E, store: store, demoApi: demoApi, roster: DEMO_ROSTER, missRank: function () { return missRank(S.state); } }; /* 試玩模式的測試用 */
  var errs = [], ids = {};
  UNITS.forEach(function (u) {
    if (!u || !u.id) { errs.push('有一個題庫檔沒有 id'); return; }
    if (ids[u.id]) errs.push('題庫 id 重複：' + u.id); ids[u.id] = 1;
    Q.validate(u).forEach(function (x) { errs.push('［' + u.title + '］' + x); });
  });
  if (errs.length) { $('#app').innerHTML = '<div class="wrap"><div class="err"><b>題庫格式有問題：</b><br>' + errs.map(h).join('<br>') + '</div></div>'; return; }
  load(true).then(start);
}
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { var gd = document.querySelector('.guide'); if (gd) { gd.remove(); return; } var r = document.querySelector('#s-res'); if (r && r.innerHTML) r.innerHTML = '<span></span>'; } });
document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-guide]'); if (!b) return; e.preventDefault(); e.stopPropagation(); openGuide(b.getAttribute('data-guide'), (b.getAttribute('data-group') || '').split(',').filter(Boolean)); }, true);
if (MODE_GAS) google.script.url.getLocation(function (loc) { var p = {}; Object.keys(loc.parameter || {}).forEach(function (k) { p[k] = loc.parameter[k]; }); boot(p); });
else { var p = {}; (location.search.replace(/^\?/, '') + '&' + location.hash.replace(/^#/, '').replace(/-/g, '&')).split('&').forEach(function (kv) { if (!kv) return; var a = kv.split('='); p[decodeURIComponent(a[0])] = decodeURIComponent((a[1] || '').replace(/\+/g, ' ')); }); boot(p); }
})();
