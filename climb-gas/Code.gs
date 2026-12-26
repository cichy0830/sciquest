/* ===== 表參道：鬼怪追擊（原名：爬山淹水）Google Apps Script 後端 =====
 * 上方的 ENGINE 是遊戲規則（與網頁共用），請不要手動修改。
 * 要改設定，改下面「設定」區就好。
 */
/* 爬山淹水（表參道版）遊戲規則引擎：前端試玩與 Google Apps Script 後端共用
   鳥居 = 格子；鬼怪追擊線 = 原本的水位；顧問開始時對半分成「陰陽師」與「鬼怪」 */
var ENGINE = (function () {
  var LIGHT = { yellowWrong: 2, redWrong: 3, yellowSec: 120, redSec: 180 };
  var OXY_DEPTH = 1.5;   // 被追上後，鬼怪超過幾座鳥居時靈力歸零（被附身）
  var BITE_PROTECT = 20000; // 被咬後的保護時間（毫秒）
  var PUSH_FLOOR = -2;   // 陰陽師最多把鬼怪擊退到「依時間該到的位置」往下 2 座

  function newState(cfg) {
    cfg = cfg || {};
    var duration = cfg.duration || 900, delay = cfg.delay == null ? 90 : cfg.delay;
    var summit = cfg.summit || 20, waterEnd = cfg.waterEnd == null ? 12 : cfg.waterEnd;
    var devil = cfg.devil == null ? 0.1 : cfg.devil, win = cfg.win == null ? 0.6 : cfg.win;
    return {
      v: 3,
      game: { status: 'idle', startAt: 0, pausedAt: 0, pausedTotal: 0, endedAt: 0, unit: cfg.unit || '',
        duration: duration, delay: delay, summit: summit, waterEnd: waterEnd, devil: devil, win: win, push: 0,
        wBase: 0, tBase: delay, rate: waterEnd / Math.max(1, duration - delay) },
      players: {}, qs: {}, ev: [], seq: 0
    };
  }

  function elapsed(g, now) {
    if (g.status === 'idle') return 0;
    var end = g.status === 'paused' ? g.pausedAt : (g.status === 'ended' ? g.endedAt : now);
    return Math.max(0, Math.min(g.duration * 1000, end - g.startAt - g.pausedTotal)) / 1000;
  }
  function phase(g, now) {
    if (g.status === 'running' && elapsed(g, now) >= g.duration) return 'ended';
    return g.status;
  }
  /* 鬼怪追擊線：依時間前進，再加上鬼怪進攻（+）與陰陽師擊退（−） */
  function water(g, e) { return Math.max(0, g.wBase + g.rate * (e - g.tBase) + (g.push || 0)); }
  function oxygen(pos, w) {
    var depth = w - pos;
    if (depth <= 0) return 1;
    return Math.max(0, 1 - depth / OXY_DEPTH);
  }
  /* 引導分區：0 山腳（完整引導、答錯不退）、1 山腰（提示減少、答錯退一座）、2 山頂區（只選關係就作答） */
  function zone(g, pos) { var s = g.summit || 20; return pos < Math.round(s * 0.35) ? 0 : pos < Math.round(s * 0.7) ? 1 : 2; }
  function side(st, seat) { var p = st.players[String(seat)]; return p && p.side || ''; }
  function isAngel(r) { return r && String(r.role).indexOf('顧問') >= 0; }
  function rosterMap(roster) { var m = {}; (roster || []).forEach(function (r) { m[String(r.seat)] = r; }); return m; }
  var SIDE_NAME = { onmyoji: '陰陽師', yokai: '鬼怪' };

  function player(st, seat, now) {
    var p = st.players[seat];
    if (!p) { p = st.players[seat] = { pos: 0, q: 0, step: 0, wq: 0, qt: now, help: 0, last: '', res: 0, ok: 0 }; }
    return p;
  }

  function canTarget(st, rm, actorSeat, targetSeat) {
    var a = rm[actorSeat], t = rm[targetSeat];
    if (!a || !t || isAngel(t)) return false;
    var tp = st.players[targetSeat];
    if (!tp || !tp.in) return false; /* 沒登入（缺席）的人不能被救 */
    if (tp.pos >= st.game.summit) return false;
    if (isAngel(a)) { if (side(st, actorSeat) !== 'onmyoji') return false; return a.role === '自由顧問' || !a.group ? true : String(t.group) === String(a.group); }
    return String(t.group) === String(a.group);
  }
  function targetsFor(st, roster, actorSeat) {
    var rm = rosterMap(roster);
    return (roster || []).filter(function (r) { return canTarget(st, rm, actorSeat, String(r.seat)); })
      .map(function (r) { return String(r.seat); });
  }
  /* 鬼怪可以咬的人：不是鬼怪自己小組、已登入、還沒到神社、不在保護期、不在起點 */
  function biteCandidates(st, roster, biterSeat, now) {
    var rm = rosterMap(roster), b = rm[biterSeat] || {};
    return (roster || []).filter(function (r) {
      if (isAngel(r)) return false;
      if (b.group && String(r.group) === String(b.group)) return false;
      var p = st.players[String(r.seat)];
      return p && p.in && p.pos > 0 && p.pos < st.game.summit && !(p.prot > now);
    }).map(function (r) { return String(r.seat); })
      .sort(function (x, y) { return st.players[x].pos - st.players[y].pos || (Math.random() - 0.5); });
  }

  /* 開始時：已登入的顧問洗牌，對半分成鬼怪與陰陽師（單數時陰陽師多一人） */
  function assignRoles(st, roster) {
    var adv = (roster || []).filter(function (r) { var p = st.players[String(r.seat)]; return isAngel(r) && p && p.in; })
      .map(function (r) { return String(r.seat); });
    for (var i = adv.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = adv[i]; adv[i] = adv[j]; adv[j] = t; }
    var ny = Math.floor(adv.length / 2);
    adv.forEach(function (s, k) { st.players[s].side = k < ny ? 'yokai' : 'onmyoji'; });
  }
  /* 晚到的顧問：分到人數比較少的一邊（一樣多時當陰陽師） */
  function lateRole(st, roster) {
    var c = { yokai: 0, onmyoji: 0 };
    Object.keys(st.players).forEach(function (s) { var sd = st.players[s].side; if (sd) c[sd]++; });
    return c.yokai < c.onmyoji ? 'yokai' : 'onmyoji';
  }

  function pushEv(st, now, msg, kind, seat) {
    st.seq = (st.seq || 0) + 1;
    st.ev.push({ id: st.seq, t: now, msg: msg, k: kind || '', s: seat || '' });
    if (st.ev.length > 14) st.ev.splice(0, st.ev.length - 14);
  }
  function qstat(st, qid) { return st.qs[qid] || (st.qs[qid] = { w: 0, c: 0, g: 0, o: {} }); }
  /* 畫面上只顯示座號或學生自填的暱稱，不顯示真實姓名 */
  function label(st, seat) { var p = st.players[String(seat)]; return p && p.nick ? p.nick : String(seat) + '號'; }
  function cleanNick(s) { return String(s || '').replace(/[<>&"'`\s]/g, '').slice(0, 6); }

  function attack(st, now, seat) {
    var g = st.game, p = st.players[seat];
    g.push = (g.push || 0) + (g.devil || 0); p.dv = (p.dv || 0) + 1;
    pushEv(st, now, '👹 ' + label(st, seat) + ' 進攻神社，鬼怪逼近了！', 'devil', seat);
  }

  /* 套用一個動作；回傳 {ok, err}。state 會被直接修改。 */
  function apply(st, roster, act, now) {
    var g = st.game, rm = rosterMap(roster), seat = act.seat != null ? String(act.seat) : '';
    var ph = phase(g, now);
    switch (act.type) {
      case 'join': {
        if (!rm[seat]) return { ok: false, err: '名單中找不到這個座號' };
        var pj = player(st, seat, now); pj.in = 1; if (act.nick != null) pj.nick = cleanNick(act.nick); if (act.av != null) pj.av = String(act.av).replace(/[^\w-]/g, '').slice(0, 12);
        if (isAngel(rm[seat]) && !pj.side && g.status !== 'idle') {
          pj.side = lateRole(st, roster);
          pushEv(st, now, (pj.side === 'yokai' ? '👹 ' : '🧙 ') + label(st, seat) + ' 加入' + SIDE_NAME[pj.side] + '陣營', 'role', seat);
        }
        return { ok: true };
      }
      case 'slip': {
        var pz = player(st, seat, now); pz.in = 1;
        if (ph !== 'running' || act.q !== pz.q || pz.sq === act.q || isAngel(rm[seat])) return { ok: true };
        if (zone(g, pz.pos) === 0 || pz.pos <= 0) return { ok: true };
        pz.sq = act.q; pz.pos -= 1; pz.slip = (pz.slip || 0) + 1;
        pushEv(st, now, '⬇️ ' + label(st, seat) + ' 答錯，退回一座鳥居', 'slip', seat); return { ok: true };
      }
      case 'step': {
        var p = player(st, seat, now); p.in = 1;
        if (act.q !== p.q) return { ok: true };
        p.step = act.step;
        if (act.wrong) {
          p.wq++; p.last = act.note || '';
          if (act.stage === 'ans' && act.qid) { var s = qstat(st, act.qid); s.w++; if (act.opt != null) s.o[act.opt] = (s.o[act.opt] || 0) + 1; }
        }
        return { ok: true };
      }
      case 'correct': case 'giveup': {
        var p2 = player(st, seat, now); p2.in = 1;
        if (act.q !== p2.q) return { ok: false, err: '題號不一致' };
        p2.q++; p2.step = 0; p2.wq = 0; p2.qt = now; p2.help = 0; p2.last = '';
        if (act.qid) { var s2 = qstat(st, act.qid); if (act.type === 'correct') s2.c++; else s2.g++; }
        if (act.type === 'giveup') return { ok: true };
        p2.ok++;
        if (ph !== 'running') return { ok: true };
        /* ---- 鬼怪：咬人（系統隨機）或進攻神社 ---- */
        if (isAngel(rm[seat]) && p2.side === 'yokai') {
          if (act.mode === 'bite') {
            var cand = biteCandidates(st, roster, seat, now).slice(0, 3);
            if (!cand.length) { attack(st, now, seat); return { ok: true, err: '附近沒有人可以咬，改成進攻神社' }; }
            var vic = cand[Math.floor(Math.random() * cand.length)], vp = st.players[vic];
            vp.pos = Math.max(0, vp.pos - 1); vp.prot = now + BITE_PROTECT; vp.bitten = (vp.bitten || 0) + 1; p2.bt = (p2.bt || 0) + 1;
            pushEv(st, now, '🦷 ' + label(st, seat) + ' 咬了 ' + label(st, vic) + '，退回一座鳥居！', 'bite', vic);
            return { ok: true, victim: vic };
          }
          attack(st, now, seat); return { ok: true };
        }
        /* ---- 陰陽師：擊退鬼怪 ---- */
        if (isAngel(rm[seat]) && p2.side === 'onmyoji' && act.mode === 'repel') {
          var np = (g.push || 0) - (g.devil || 0);
          if (np < PUSH_FLOOR - 1e-9) { pushEv(st, now, '🧙 ' + label(st, seat) + ' 的結界已經撐到極限', 'repel', seat); return { ok: true, err: '鬼怪已經被擊退到極限了' }; }
          g.push = np; p2.rp = (p2.rp || 0) + 1;
          pushEv(st, now, '🧙 ' + label(st, seat) + ' 擊退鬼怪，追擊線後退了！', 'repel', seat); return { ok: true };
        }
        if (!act.target) return { ok: true };
        var tgt = String(act.target);
        if (!canTarget(st, rm, seat, tgt)) return { ok: true, err: '這個人目前不能被拉上來' };
        var tp = player(st, tgt, now); tp.pos = Math.min(g.summit, tp.pos + 1);
        var a = rm[seat];
        if (tgt === seat) pushEv(st, now, label(st, seat) + ' 通過一座鳥居', 'climb', tgt);
        else { p2.res++; pushEv(st, now, (isAngel(a) ? '🧙 ' : '🪢 ') + label(st, seat) + ' 把 ' + label(st, tgt) + ' 拉上一座鳥居', isAngel(a) ? 'angel' : 'rescue', tgt); }
        if (tp.pos >= g.summit) pushEv(st, now, '⛩️ ' + label(st, tgt) + ' 抵達神社！', 'summit', tgt);
        return { ok: true };
      }
      case 'help': { var p3 = player(st, seat, now); p3.in = 1; p3.help = act.on ? 1 : 0; return { ok: true }; }
      /* ---- 老師端 ---- */
      case 'start':
        if (g.status !== 'idle') return { ok: false, err: '已經開始過了，要重來請先按重設' };
        g.status = 'running'; g.startAt = now; g.pausedTotal = 0;
        for (var k in st.players) st.players[k].qt = now;
        assignRoles(st, roster);
        pushEv(st, now, '⛩️ 開始！顧問的陣營已經公布，鬼怪在山腳蠢蠢欲動……', 'sys'); return { ok: true };
      case 'pause':
        if (ph !== 'running') return { ok: false, err: '目前不是進行中' };
        g.status = 'paused'; g.pausedAt = now; pushEv(st, now, '⏸ 暫停', 'sys'); return { ok: true };
      case 'resume':
        if (g.status !== 'paused') return { ok: false, err: '目前不是暫停中' };
        g.pausedTotal += now - g.pausedAt; g.status = 'running';
        for (var k2 in st.players) { st.players[k2].qt += now - g.pausedAt; if (st.players[k2].prot) st.players[k2].prot += now - g.pausedAt; }
        pushEv(st, now, '▶ 繼續', 'sys'); return { ok: true };
      case 'end':
        if (g.status === 'idle') return { ok: false, err: '還沒開始' };
        if (g.status === 'paused') { g.pausedTotal += now - g.pausedAt; }
        if (g.status !== 'ended') { g.status = 'ended'; g.endedAt = Math.min(now, g.startAt + g.pausedTotal + g.duration * 1000); }
        pushEv(st, now, '🏁 結束！', 'sys'); return { ok: true };
      case 'speed': {
        var e = elapsed(g, now), wNow = g.wBase + g.rate * (e - g.tBase);
        g.wBase = wNow; g.tBase = e; g.rate *= (act.f || 1);
        pushEv(st, now, act.f > 1 ? '⚠️ 鬼怪加快腳步了！' : '鬼怪的腳步變慢了', 'sys'); return { ok: true };
      }
      case 'ebb':
        g.wBase -= (act.d || 0.5); pushEv(st, now, '🌤 晨光照下，鬼怪退後了一點', 'sys'); return { ok: true };
      case 'config': {
        if (g.status !== 'idle') return { ok: false, err: '只能在開始前調整' };
        var unit = act.unit == null ? (g.unit || '') : String(act.unit);
        var ns = newState({ duration: act.duration || g.duration, delay: act.delay == null ? g.delay : act.delay, unit: unit,
          summit: act.summit || g.summit, waterEnd: act.waterEnd == null ? g.waterEnd : act.waterEnd,
          devil: act.devil == null ? g.devil : act.devil, win: act.win == null ? g.win : act.win });
        /* 換題庫時，大家的進度和錯題統計一起清空（題號對不上） */
        if (unit !== (g.unit || '')) { st.players = {}; st.qs = {}; st.ev = []; pushEv(st, now, '📚 換成新的題庫', 'sys'); }
        st.game = ns.game; return { ok: true };
      }
      case 'reset': {
        var keep = { duration: g.duration, delay: g.delay, summit: g.summit, waterEnd: g.waterEnd, devil: g.devil, win: g.win, unit: g.unit };
        var fresh = newState(keep);
        st.game = fresh.game; st.players = {}; st.qs = {}; st.ev = []; return { ok: true };
      }
    }
    return { ok: false, err: '未知的動作：' + act.type };
  }

  function light(p, now) {
    if (!p) return 'off';
    var sec = (now - p.qt) / 1000;
    if (p.help || p.wq >= LIGHT.redWrong || sec >= LIGHT.redSec) return 'red';
    if (p.wq >= LIGHT.yellowWrong || sec >= LIGHT.yellowSec) return 'yellow';
    return 'green';
  }

  function results(st, roster, now) {
    var g = st.game, w = water(g, elapsed(g, now)), groups = {}, all = 0, alive = 0;
    (roster || []).forEach(function (r) {
      if (isAngel(r)) return;
      var gid = String(r.group), p = st.players[String(r.seat)];
      if (!p || !p.in) return; /* 缺席不列入存活率 */
      var G = groups[gid] || (groups[gid] = { group: gid, total: 0, alive: 0, top: 0, res: 0 });
      G.total++; all++; if (p.pos >= w) { G.alive++; alive++; } if (p.pos >= g.summit) G.top++;
    });
    (roster || []).forEach(function (r) { var p = st.players[String(r.seat)]; if (p && groups[String(r.group)]) groups[String(r.group)].res += p.res || 0; });
    var list = Object.keys(groups).map(function (k) { var G = groups[k]; G.rate = G.total ? G.alive / G.total : 0; return G; });
    list.sort(function (a, b) { return b.rate - a.rate || b.top - a.top || b.res - a.res; });
    var rate = all ? alive / all : 0, need = g.win == null ? 0.6 : g.win;
    return { water: w, groups: list, camp: { rate: rate, alive: alive, total: all, need: need, winner: rate >= need - 1e-9 ? 'onmyoji' : 'yokai' } };
  }

  /* 每一題的錯誤統計（同一個題目 id 換數字重出，算同一題） */
  function missed(st, n) {
    return Object.keys(st.qs).map(function (id) { var s = st.qs[id]; return { id: id, w: s.w, g: s.g, c: s.c, o: s.o, score: s.w + s.g * 2 }; })
      .filter(function (x) { return x.score > 0; })
      .sort(function (a, b) { return b.score - a.score; }).slice(0, n || 3);
  }

  return { newState: newState, apply: apply, elapsed: elapsed, phase: phase, water: water, oxygen: oxygen,
    isAngel: isAngel, zone: zone, side: side, label: label, cleanNick: cleanNick, targetsFor: targetsFor, biteCandidates: biteCandidates,
    light: light, results: results, missed: missed, rosterMap: rosterMap, LIGHT: LIGHT, SIDE_NAME: SIDE_NAME, PUSH_FLOOR: PUSH_FLOOR };
})();
if (typeof module !== 'undefined') module.exports = ENGINE;

/* ---------- 設定 ---------- */
var DEFAULT_CFG = { duration: 900, delay: 90, summit: 20, waterEnd: 12, devil: 0.1, win: 0.6 }; // 15 分鐘、前 1.5 分鐘鬼怪不出現、20 座鳥居、結束時鬼怪追到第 12 座、每次進攻／擊退 0.1 座、陰陽師門檻 60%
/* 題庫檔：每個單元一個 HTML 檔。新增單元時，在 Apps Script 新增 HTML 檔，再把檔名加進這裡；老師在控制台選這一次要玩哪一個。 */
var UNIT_FILES = ['unit', 'unit_5_3', 'unit_5_4', 'unit_5_5'];
var ROSTER_SHEET = '名單';      // 欄位：班級｜組別｜角色｜座號（角色：顧問、自由顧問、組長、組員）。不放真實姓名，畫面只顯示座號或學生自填的暱稱
var LOG_SHEET = '答題紀錄';
var TEACHER_ACTS = { start: 1, pause: 1, resume: 1, end: 1, speed: 1, ebb: 1, config: 1, reset: 1, reloadRoster: 1 };

/* 預設名單（只有座號，沒有姓名）。setup 時若「名單」工作表是空的就會寫入 */
var SEED_ROSTER = [
  ['802','1','顧問','20'],['802','1','組長','17'],['802','1','組員','10'],['802','1','組員','19'],['802','1','組員','21'],
  ['802','2','顧問','13'],['802','2','組長','1'],['802','2','組員','2'],['802','2','組員','12'],['802','2','組員','27'],
  ['802','3','顧問','23'],['802','3','組長','11'],['802','3','組員','18'],['802','3','組員','4'],['802','3','組員','26'],
  ['802','4','顧問','22'],['802','4','組長','25'],['802','4','組員','3'],['802','4','組員','6'],['802','4','組員','24'],
  ['802','5','顧問','16'],['802','5','組長','9'],['802','5','組員','8'],['802','5','組員','7'],['802','5','組員','14'],
  ['802','','自由顧問','5'],['802','','自由顧問','15']
];
function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var a = SpreadsheetApp.getActive(); if (a) return a;
  throw new Error('還沒有試算表，請先執行 setup');
}

/* 第一次使用：在編輯器上方選 setup 後按「執行」，會建立試算表、名單、答題紀錄並設定老師密碼 */
function setup() {
  var props = PropertiesService.getScriptProperties(), ss = null;
  try { ss = ss_(); } catch (e) { }
  if (!ss) { ss = SpreadsheetApp.create('表參道：鬼怪追擊・名單與答題紀錄'); props.setProperty('SHEET_ID', ss.getId()); }
  var sh = ss.getSheetByName(ROSTER_SHEET) || ss.insertSheet(ROSTER_SHEET);
  if (sh.getLastRow() < 2) { sh.clear(); sh.getRange(1, 1, 1, 4).setValues([['班級', '組別', '角色', '座號']]); sh.getRange(2, 1, SEED_ROSTER.length, 4).setNumberFormat('@').setValues(SEED_ROSTER); }
  var s1 = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1'); if (s1 && ss.getSheets().length > 1 && s1.getLastRow() === 0) ss.deleteSheet(s1);
  if (!ss.getSheetByName(LOG_SHEET)) { var lg = ss.insertSheet(LOG_SHEET); lg.appendRow(['時間', '班級', '座號', '暱稱', '組別', '動作', '題序', '題目', '階段', '對錯', '說明', '救誰（座號）', '題庫']); }
  if (!props.getProperty('TEACHER_PIN')) props.setProperty('TEACHER_PIN', '0830');
  Logger.log('完成。試算表：' + ss.getUrl() + '｜老師密碼：' + props.getProperty('TEACHER_PIN') + '（可在「專案設定 → 指令碼屬性」修改 TEACHER_PIN）');
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.q) return ContentService.createTextOutput(handle_(p.q)).setMimeType(ContentService.MimeType.JSON);
  return HtmlService.createTemplateFromFile('index').evaluate().setTitle('表參道：鬼怪追擊・自然科')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function api(reqJson) { return handle_(reqJson); }
function include_(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }
function execUrl_() { return ScriptApp.getService().getUrl(); }

function handle_(reqJson) {
  var now = Date.now(), out = { now: now };
  try {
    var req = JSON.parse(reqJson), cls = String(req.cls || '802');
    var roster = getRoster_(cls, false);
    if (req.op === 'act') {
      var a = req.act || {};
      if (TEACHER_ACTS[a.type] && String(req.pin || '') !== String(PropertiesService.getScriptProperties().getProperty('TEACHER_PIN') || '0830')) throw new Error('老師密碼錯誤');
      if (a.type === 'reloadRoster') { roster = getRoster_(cls, true); out.state = load_(cls); out.roster = roster; return JSON.stringify(out); }
      var lock = LockService.getScriptLock(); lock.waitLock(10000);
      try {
        var st = load_(cls), r = ENGINE.apply(st, roster, a, now);
        if (!r.ok) out.err = r.err; else { save_(cls, st); if (r.err) out.warn = r.err; }
        out.state = st;
      } finally { lock.releaseLock(); }
      if (a.type !== 'join') log_(cls, roster, a, now, out.state);
    } else out.state = load_(cls);
    if (req.roster) out.roster = roster;
  } catch (err) { out.err = String(err && err.message || err); }
  return JSON.stringify(out);
}

function getRoster_(cls, fresh) {
  var cache = CacheService.getScriptCache(), key = 'R_' + cls;
  if (!fresh) { var c = cache.get(key); if (c) return JSON.parse(c); }
  var sh = ss_().getSheetByName(ROSTER_SHEET);
  if (!sh) throw new Error('找不到「' + ROSTER_SHEET + '」工作表，請先執行 setup');
  var v = sh.getDataRange().getDisplayValues(), list = [];
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][0]).trim() !== cls || !String(v[i][3]).trim()) continue;
    list.push({ group: String(v[i][1]).trim(), role: String(v[i][2]).trim() || '組員', seat: String(v[i][3]).trim() });
  }
  cache.put(key, JSON.stringify(list), 600);
  return list;
}
function load_(cls) {
  var key = 'S_' + cls, c = CacheService.getScriptCache().get(key);
  if (!c) c = PropertiesService.getScriptProperties().getProperty(key);
  var st = c ? JSON.parse(c) : null;
  return st && st.v >= 3 ? st : ENGINE.newState(DEFAULT_CFG); /* 舊版規則的資料自動換成新版 */
}
function save_(cls, st) {
  var key = 'S_' + cls, json = JSON.stringify(st);
  CacheService.getScriptCache().put(key, json, 21600);
  if (Utilities.newBlob(json).getBytes().length < 8800) PropertiesService.getScriptProperties().setProperty(key, json);
}
function log_(cls, roster, a, now, st) {
  try {
    var r = ENGINE.rosterMap(roster)[String(a.seat)] || {}, t = a.target || '';
    var nick = st && a.seat && st.players[String(a.seat)] ? st.players[String(a.seat)].nick || '' : '';
    var ok = a.type === 'correct' ? '對' : (a.wrong ? '錯' : (a.type === 'giveup' ? '揭曉' : ''));
    ss_().getSheetByName(LOG_SHEET).appendRow([new Date(now), cls, a.seat || '老師', nick, r.group || '', a.type, a.q != null ? a.q + 1 : '', a.qid || '', a.stage || '', ok, a.note || a.mode || '', t, st && st.game ? st.game.unit || '' : '']);
  } catch (e) { }
}

